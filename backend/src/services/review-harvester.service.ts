import * as cheerio from "cheerio";
import { env } from "../config/env";
import type { AgentContext, SourceRecord } from "../orchestrator/types";
import { mapWithConcurrency } from "../utils/retry";
import { assertSafePublicUrl, domainOf, parseList } from "../utils/url-guard";
import { anonymize, cleanText, extractPage, hashText, type ExtractedPage, type ExtractedReview } from "./extraction.service";
import { scrapeWithUsage } from "./source-planner.service";

/**
 * Multi-store review harvesting.
 * Product pages rarely carry more than a handful of reviews in their HTML; most Turkish marketplaces
 * serve the review list on a dedicated page (Trendyol "/yorumlar", Hepsiburada "-yorumlari").
 * For every fetched page of THIS product (origin + same-product stores) we fetch that store's review
 * page live and parse it with a store-specific adapter. Only review text and star rating are read:
 * reviewer names, avatars and profile data are never parsed or stored (KVKK).
 */

export interface StoreReviewAdapter {
  id: string;
  matches(host: string): boolean;
  /** Public review page for a product URL, or null when the product page itself holds the reviews. */
  reviewUrl(productUrl: string): string;
  extract(html: string): ExtractedReview[];
  /** URL of review page n (2, 3, …) when the store paginates its review list. */
  pageUrl?(reviewUrl: string, page: number): string;
  /** Store-wide rating summary (covers ALL reviews of the product, not only the ones whose text we read). */
  summary?(html: string): StoreReviewSummary | null;
}

export interface StoreReviewSummary {
  totalRatings: number | null;
  averageRating: number | null;
  /** Star → count over all ratings on the store, when the store publishes it. */
  starCounts: Record<"1" | "2" | "3" | "4" | "5", number> | null;
}

const MAX_REVIEWS_PER_SOURCE = 60;

function stripQuery(u: string): URL {
  const url = new URL(u);
  url.search = "";
  url.hash = "";
  return url;
}

function makeReview(raw: string, rating: number | null): ExtractedReview | null {
  const text = anonymize(cleanText(raw)).slice(0, 2_000);
  if (text.length < 3) return null;
  const r = rating !== null && rating >= 1 && rating <= 5 ? rating : null;
  return { text, rating: r, hash: hashText(text) };
}

function dedupe(list: (ExtractedReview | null)[]): ExtractedReview[] {
  const seen = new Set<string>();
  const out: ExtractedReview[] = [];
  for (const r of list) {
    if (!r || seen.has(r.hash)) continue;
    seen.add(r.hash);
    out.push(r);
  }
  return out.slice(0, MAX_REVIEWS_PER_SOURCE);
}

/** Decode a JSON string literal body (the part between quotes) safely. */
function decodeJsonString(s: string): string | null {
  try {
    return JSON.parse(`"${s}"`) as string;
  } catch {
    return null;
  }
}

export const trendyolAdapter: StoreReviewAdapter = {
  id: "trendyol",
  matches: (host) => host === "trendyol.com" || host.endsWith(".trendyol.com"),
  reviewUrl(productUrl) {
    const u = stripQuery(productUrl);
    u.pathname = u.pathname.replace(/\/+$/, "").replace(/\/yorumlar$/, "") + "/yorumlar";
    return u.toString();
  },
  extract(html) {
    // Review objects are embedded as JSON: {..."rate":5,"comment":"..."}. Name fields are skipped.
    const out: (ExtractedReview | null)[] = [];
    const re = /"rate"\s*:\s*(\d(?:\.\d+)?)\s*,\s*"comment"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
    for (const m of html.matchAll(re)) {
      const text = decodeJsonString(m[2]!);
      if (text) out.push(makeReview(text, Number(m[1])));
    }
    return dedupe(out);
  },
  summary(html) {
    const m = /"ratingScore"\s*:\s*\{\s*"averageRating"\s*:\s*([\d.]+)\s*,\s*"commentCount"\s*:\s*(\d+)\s*,\s*"totalCount"\s*:\s*(\d+)/.exec(html);
    if (!m) return null;
    return { totalRatings: Number(m[3]), averageRating: Math.round(Number(m[1]) * 100) / 100, starCounts: null };
  },
};

export const hepsiburadaAdapter: StoreReviewAdapter = {
  id: "hepsiburada",
  matches: (host) => host === "hepsiburada.com" || host.endsWith(".hepsiburada.com"),
  reviewUrl(productUrl) {
    const u = stripQuery(productUrl);
    u.pathname = u.pathname.replace(/\/+$/, "").replace(/-yorumlari$/, "") + "-yorumlari";
    return u.toString();
  },
  // No pageUrl: "?sayfa=N" returns the same server-rendered reviews (paging happens client-side),
  // so extra pages would only cost credits. The store-wide star counts still cover every rating.
  summary(html) {
    const plain = html.replace(/\\"/g, '"');
    const counts = /"starCounts"\s*:\s*\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/.exec(plain);
    let starCounts: StoreReviewSummary["starCounts"] = null;
    if (counts) {
      const c = { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0 };
      for (const m of counts[1]!.matchAll(/"star"\s*:\s*([1-5])\s*,\s*"starCount"\s*:\s*(\d+)/g)) c[m[1] as keyof typeof c] = Number(m[2]);
      if (Object.values(c).some((n) => n > 0)) starCounts = c;
    }
    const total = /"review_count"\s*:\s*"(\d+)"/.exec(plain);
    const rate = /"review_rate"\s*:\s*"([\d,.]+)"/.exec(plain);
    const totalRatings = starCounts ? Object.values(starCounts).reduce((a, b) => a + b, 0) : total ? Number(total[1]) : null;
    let averageRating = rate ? Number(rate[1]!.replace(",", ".")) : null;
    if (starCounts && totalRatings) averageRating = Math.round((Object.entries(starCounts).reduce((a, [k, v]) => a + Number(k) * v, 0) / totalRatings) * 100) / 100;
    if (totalRatings === null && averageRating === null) return null;
    return { totalRatings, averageRating, starCounts };
  },
  extract(html) {
    const out: (ExtractedReview | null)[] = [];
    // Embedded state JSON (plain or string-escaped inside another JSON document):
    //   "review":{"content":"..."} ... "star":5   — the star field follows the review content.
    for (const esc of [false, true]) {
      const q = esc ? '\\\\"' : '"';
      const open = new RegExp(`${q}review${q}\\s*:\\s*\\{${q}content${q}\\s*:\\s*${q}`, "g");
      const starts = [...html.matchAll(open)].map((m) => m.index! + m[0].length);
      starts.forEach((from, i) => {
        const close = esc ? findEscapedStringEnd(html, from) : findStringEnd(html, from);
        if (close < 0) return;
        const raw = html.slice(from, close);
        const once = decodeJsonString(raw);
        const text = esc && once ? (decodeJsonString(once) ?? once.replace(/\\n/g, " ").replace(/\\"/g, '"')) : once;
        // The review's own star follows its content: "review":{"content":"…","star":5,…}
        // (featureStars elsewhere in the object are per-feature scores and are ignored).
        const star = new RegExp(`^${q}\\s*\\}?\\s*,\\s*${q}star${q}\\s*:\\s*(\\d)`).exec(html.slice(close, close + 40));
        if (text) out.push(makeReview(text, star ? Number(star[1]) : null));
      });
      const found = dedupe(out);
      if (found.length) return found;
      out.length = 0;
    }
    return [];
  },
};

/**
 * End of a string inside a string-escaped JSON document: the closing quote appears as \" (one backslash);
 * quotes inside the text appear as \\\" (three). Returns the index of that backslash.
 */
function findEscapedStringEnd(s: string, from: number): number {
  for (let i = from; i < s.length; i++) {
    if (s[i] !== '"') continue;
    let n = 0;
    for (let j = i - 1; j >= from && s[j] === "\\"; j--) n++;
    if (n === 1) return i - 1;
  }
  return -1;
}

/** Index of the closing quote of a JSON string that starts at `from`. */
function findStringEnd(s: string, from: number): number {
  for (let i = from; i < s.length; i++) {
    if (s[i] === "\\") i++;
    else if (s[i] === '"') return i;
  }
  return -1;
}

export const amazonAdapter: StoreReviewAdapter = {
  id: "amazon",
  matches: (host) => /(^|\.)amazon\.[a-z.]+$/.test(host),
  reviewUrl: (productUrl) => stripQuery(productUrl).toString(), // product page shows the top reviews
  extract(html) {
    const $ = cheerio.load(html);
    const out: (ExtractedReview | null)[] = [];
    $('[data-hook="review"]').each((_, el) => {
      const node = $(el);
      const body = node.find('[data-hook="review-body"], [data-hook="reviewRichContentContainer"]').first().text();
      const star = /a-star-(\d)/.exec(node.find('[data-hook="review-star-rating"], [data-hook="cmps-review-star-rating"]').attr("class") ?? "");
      if (body) out.push(makeReview(body, star ? Number(star[1]) : null));
    });
    return dedupe(out);
  },
};

export const ADAPTERS: StoreReviewAdapter[] = [trendyolAdapter, hepsiburadaAdapter, amazonAdapter];

export function adapterFor(url: string): StoreReviewAdapter | null {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
    return ADAPTERS.find((a) => a.matches(host)) ?? null;
  } catch {
    return null;
  }
}

/** Merge new reviews into a page, keeping the better (rated) copy of duplicates. */
export function mergeReviews(page: ExtractedPage, extra: ExtractedReview[]): number {
  let added = 0;
  for (const r of extra) {
    const existing = page.reviews.find((x) => x.hash === r.hash);
    if (existing) {
      if (existing.rating === null && r.rating !== null) existing.rating = r.rating;
      continue;
    }
    page.reviews.push(r);
    added += 1;
  }
  return added;
}

export interface HarvestTarget {
  source: SourceRecord;
  page: ExtractedPage | null;
}

export interface HarvestResult {
  sourceRef: string;
  store: string;
  added: number;
  pages: number;
  status: "ok" | "no_reviews" | "failed";
  summary: StoreReviewSummary | null;
}

/**
 * Fetch each store's review page(s) and add the reviews to that store's page.
 * Paginated stores are read up to REVIEW_MAX_PAGES pages; the store-wide rating summary
 * (all reviews, e.g. 3,840 ratings) is captured from the first page.
 * Failures never fail the analysis: the store simply keeps the reviews already on its product page.
 */
export async function harvestReviews(ctx: AgentContext, targets: HarvestTarget[]): Promise<HarvestResult[]> {
  const eligible = targets.filter((t) => t.page && t.source.status === "fetched" && t.source.type !== "competitor" && adapterFor(t.source.resolvedUrl ?? t.source.url));
  return mapWithConcurrency(eligible, env.SCRAPE_CONCURRENCY, async (t): Promise<HarvestResult> => {
    const productUrl = t.source.resolvedUrl ?? t.source.url;
    const adapter = adapterFor(productUrl)!;
    const store = domainOf(productUrl);
    const result: HarvestResult = { sourceRef: t.source.ref, store, added: 0, pages: 0, status: "failed", summary: null };
    const first = adapter.reviewUrl(productUrl);
    const maxPages = adapter.pageUrl ? env.REVIEW_MAX_PAGES : 1;
    const fetchPage = async (url: string) => {
      await assertSafePublicUrl(url, { denylist: parseList(env.URL_DENYLIST) });
      return scrapeWithUsage(ctx, url, t.source.ref, { needsContent: (html) => html.length > 2_000 });
    };
    // Page 1 first (store summary + tells us whether reviews exist), then the remaining pages in parallel.
    let firstHtml: string;
    try {
      firstHtml = (await fetchPage(first)).html;
    } catch {
      return result; // store keeps its product-page reviews
    }
    result.summary = adapter.summary?.(firstHtml) ?? null;
    let found = adapter.extract(firstHtml);
    if (!found.length) found = extractPage(firstHtml, 2_000).reviews; // structured data fallback
    const pages: ExtractedReview[][] = [found];
    if (found.length && maxPages > 1) {
      const rest = await Promise.all(
        Array.from({ length: maxPages - 1 }, (_, i) =>
          fetchPage(adapter.pageUrl!(first, i + 2))
            .then((r) => adapter.extract(r.html))
            .catch(() => [] as ExtractedReview[]),
        ),
      );
      pages.push(...rest);
    }
    for (const list of pages) {
      const room = env.REVIEW_MAX_PER_SOURCE - t.page!.reviews.length;
      if (room <= 0) break;
      const added = mergeReviews(t.page!, list.slice(0, room));
      if (list.length) result.pages += 1;
      result.added += added;
    }
    result.status = pages.some((l) => l.length) ? "ok" : "no_reviews";
    return result;
  });
}
