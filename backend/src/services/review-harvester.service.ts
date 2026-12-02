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
};

export const hepsiburadaAdapter: StoreReviewAdapter = {
  id: "hepsiburada",
  matches: (host) => host === "hepsiburada.com" || host.endsWith(".hepsiburada.com"),
  reviewUrl(productUrl) {
    const u = stripQuery(productUrl);
    u.pathname = u.pathname.replace(/\/+$/, "").replace(/-yorumlari$/, "") + "-yorumlari";
    return u.toString();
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
        const close = esc ? html.indexOf('\\",', from) : findStringEnd(html, from);
        if (close < 0) return;
        const raw = html.slice(from, close);
        const once = decodeJsonString(raw);
        const text = esc && once ? (decodeJsonString(once) ?? once) : once;
        // The star field sits in the same review object, before the content (≈2 KB window, never past the previous review).
        const windowStart = Math.max(i > 0 ? starts[i - 1]! : 0, from - 6_000);
        const stars = [...html.slice(windowStart, from).matchAll(new RegExp(`${q}star${q}\\s*:\\s*(\\d)`, "g"))];
        const star = stars.at(-1);
        if (text) out.push(makeReview(text, star ? Number(star[1]) : null));
      });
      const found = dedupe(out);
      if (found.length) return found;
      out.length = 0;
    }
    return [];
  },
};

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

/**
 * Fetch each store's review page and add the reviews to that store's page.
 * Failures never fail the analysis: the store simply keeps the reviews already on its product page.
 */
export async function harvestReviews(ctx: AgentContext, targets: HarvestTarget[]): Promise<{ sourceRef: string; store: string; added: number; status: string }[]> {
  const eligible = targets.filter((t) => t.page && t.source.status === "fetched" && t.source.type !== "competitor" && adapterFor(t.source.resolvedUrl ?? t.source.url));
  return mapWithConcurrency(eligible, env.SCRAPE_CONCURRENCY, async (t) => {
    const productUrl = t.source.resolvedUrl ?? t.source.url;
    const adapter = adapterFor(productUrl)!;
    const store = domainOf(productUrl);
    try {
      const url = adapter.reviewUrl(productUrl);
      await assertSafePublicUrl(url, { denylist: parseList(env.URL_DENYLIST) });
      const res = await scrapeWithUsage(ctx, url, t.source.ref, { needsContent: (html) => html.length > 2_000 });
      let found = adapter.extract(res.html);
      // Structured data on the review page (if any) is a second deterministic path.
      if (!found.length) found = extractPage(res.html, 2_000).reviews;
      const added = mergeReviews(t.page!, found);
      return { sourceRef: t.source.ref, store, added, status: found.length ? "ok" : "no_reviews" };
    } catch {
      return { sourceRef: t.source.ref, store, added: 0, status: "failed" };
    }
  });
}
