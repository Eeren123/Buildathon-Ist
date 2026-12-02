import { env } from "../config/env";
import { classifyPrompt, listingPrompt, plannerPrompt } from "../prompts/product.prompt";
import { listingExtraction, researchPlan, sourceClassification } from "../schemas/product.schema";
import type { AgentContext, QuestionRecord, ResolvedProduct, ReviewRecord, SourceRecord } from "../orchestrator/types";
import { normalizeStock, parsePrice } from "../utils/currency";
import { AppError } from "../utils/errors";
import { mapWithConcurrency } from "../utils/retry";
import { assertSafePublicUrl, domainOf, parseList } from "../utils/url-guard";
import { anonymize, cleanText, contentHash, extractPage, hashText, looksLikeProductPage, type ExtractedPage } from "./extraction.service";
import { normalizeListing, type NormalizedListing } from "./normalizer.service";
import type { ScrapeResult } from "./scrape.service";
import { isVerbatim } from "./validation.service";

/** Scrape and record every attempt (successful or not) in scrape_usage. */
export async function scrapeWithUsage(ctx: AgentContext, url: string, sourceRef: string, opts?: Parameters<AgentContext["scraper"]["scrape"]>[1]): Promise<ScrapeResult> {
  try {
    const res = await ctx.scraper.scrape(url, opts);
    for (const a of res.attempts) await ctx.usage.scrape({ ...a, sourceRef });
    return res;
  } catch (err) {
    const attempts = (err as AppError)?.options?.details as { attempts?: ScrapeResult["attempts"] } | undefined;
    for (const a of attempts?.attempts ?? []) await ctx.usage.scrape({ ...a, sourceRef });
    throw err;
  }
}

// ------------------------------------------------------------------ discovery

export interface DiscoveredSource {
  url: string;
  type: "same_product" | "competitor";
  title: string;
  reason: string;
}

export interface DiscoveryResult {
  queries: string[];
  sources: DiscoveredSource[];
  notes: string[];
}

function identityJson(p: ResolvedProduct): string {
  return JSON.stringify({ brand: p.brand, model: p.model, variant: p.variant, category: p.category, title: p.title, gtin: p.gtin, mpn: p.mpn }, null, 2);
}

function fallbackQueries(p: ResolvedProduct): string[] {
  const base = [p.brand, p.model, p.variant].filter(Boolean).join(" ").trim() || p.title || "";
  return base ? [base] : [];
}

/**
 * Wiro plans the research (queries), the backend executes the searches through
 * Scrape.do's Google Search API, and Wiro classifies the returned candidates.
 * Only URLs that came back from the live search can ever become sources.
 */
export async function discoverSources(ctx: AgentContext, product: ResolvedProduct): Promise<DiscoveryResult> {
  const notes: string[] = [];
  let queries: string[] = [];
  let competitorQueries: string[] = [];
  try {
    const prompt = plannerPrompt(identityJson(product), ctx.language);
    const { data } = await ctx.llm.generateJson({
      agentName: "source_planner",
      model: env.WIRO_MODEL_PLANNER,
      system: prompt.system,
      user: prompt.user,
      schema: researchPlan,
      schemaName: "research_plan",
      maxOutputTokens: 1_000,
      onUsage: (u) => ctx.usage.llm(u),
    });
    queries = data.searchQueries.map((q) => q.trim()).filter(Boolean).slice(0, 3);
    competitorQueries = data.competitorQueries.map((q) => q.trim()).filter(Boolean).slice(0, 2);
  } catch {
    notes.push("Research planner unavailable; used deterministic brand/model query.");
  }
  if (queries.length === 0) queries = fallbackQueries(product);
  if (queries.length === 0) return { queries, sources: [], notes: [...notes, "No search query could be formed."] };

  const allQueries = [...queries, ...(env.MAX_COMPETITOR_SOURCES > 0 ? competitorQueries : [])];
  const originDomain = domainOf(product.productUrl);
  const candidates = new Map<string, { title: string; snippet: string; url: string }>();
  // All searches run in parallel (each takes 10–30 s); results are merged in query order so ranking stays stable.
  const searched = await Promise.all(
    allQueries.map(async (q) => {
      try {
        const res = await ctx.scraper.search(q);
        await ctx.usage.scrape({ ...res.attempt });
        return res.results;
      } catch (err) {
        if (err instanceof AppError && err.code === "SERVICE_NOT_CONFIGURED") throw err;
        notes.push(`Search failed for one query (${err instanceof AppError ? err.code : "error"}).`);
        return [];
      }
    }),
  );
  for (const results of searched) {
    for (const r of results) {
      const url = r.link.split("#")[0]!;
      if (!candidates.has(url) && url !== product.productUrl) candidates.set(url, { title: r.title, snippet: r.snippet, url });
    }
  }

  // Safety filter before anything reaches the LLM or the scraper.
  const deny = parseList(env.URL_DENYLIST);
  const safe: { id: string; url: string; title: string; snippet: string; domain: string }[] = [];
  for (const c of candidates.values()) {
    try {
      await assertSafePublicUrl(c.url, { denylist: deny, resolveDns: false });
      safe.push({ id: `C${safe.length + 1}`, url: c.url, title: c.title.slice(0, 200), snippet: c.snippet.slice(0, 300), domain: domainOf(c.url) });
    } catch {
      /* drop unsafe candidate */
    }
    if (safe.length >= 40) break;
  }
  if (safe.length === 0) return { queries: allQueries, sources: [], notes: [...notes, "Live search returned no usable candidate pages."] };

  const prompt = classifyPrompt(
    identityJson(product),
    JSON.stringify(safe.map(({ id, domain, title, snippet }) => ({ candidateId: id, domain, title, snippet }))),
    ctx.language,
  );
  const { data } = await ctx.llm.generateJson({
    agentName: "source_planner",
    model: env.WIRO_MODEL_PLANNER,
    system: prompt.system,
    user: prompt.user,
    schema: sourceClassification,
    schemaName: "source_classification",
    maxOutputTokens: 4_000,
    onUsage: (u) => ctx.usage.llm(u),
  });

  const byId = new Map(safe.map((s) => [s.id, s]));
  const usedDomains = new Set([originDomain]);
  const same: DiscoveredSource[] = [];
  const competitors: DiscoveredSource[] = [];
  for (const c of data.candidates) {
    const cand = byId.get(c.candidateId); // ids not in the list are ignored → no invented URLs
    if (!cand) continue;
    if (c.classification === "same_product_listing" && same.length < env.MAX_SAME_PRODUCT_SOURCES && !usedDomains.has(cand.domain)) {
      usedDomains.add(cand.domain);
      same.push({ url: cand.url, type: "same_product", title: cand.title, reason: c.reason });
    } else if (c.classification === "competitor_listing" && competitors.length < env.MAX_COMPETITOR_SOURCES) {
      competitors.push({ url: cand.url, type: "competitor", title: cand.title, reason: c.reason });
    }
  }
  if (same.length === 0) notes.push("No other store selling the same product was found in live search results.");
  return { queries: allQueries, sources: [...same, ...competitors], notes };
}

// ------------------------------------------------------------------ collection

export interface CollectedPage {
  source: SourceRecord;
  page: ExtractedPage | null;
}

/** Fetch discovered sources live via Scrape.do and enrich pages lacking structured data via Wiro (verbatim-grounded). */
export async function collectSources(ctx: AgentContext, discovered: DiscoveredSource[], firstRef: number): Promise<CollectedPage[]> {
  return mapWithConcurrency(discovered, env.SCRAPE_CONCURRENCY, async (d, i): Promise<CollectedPage> => {
    const ref = `S${firstRef + i}`;
    const base: SourceRecord = {
      ref,
      url: d.url,
      resolvedUrl: null,
      name: domainOf(d.url),
      type: d.type,
      status: "failed",
      capturedAt: null,
      contentHash: null,
      failureReason: null,
      scrapeMethod: null,
    };
    try {
      await assertSafePublicUrl(d.url, { denylist: parseList(env.URL_DENYLIST) });
      const res = await scrapeWithUsage(ctx, d.url, ref, { needsContent: looksLikeProductPage });
      const page = extractPage(res.html, env.MAX_PAGE_TEXT_CHARS);
      await enrichWithLlm(ctx, d.url, page);
      const isProduct = page.title !== null && (page.price !== null || page.extraction !== "none");
      return {
        source: {
          ...base,
          resolvedUrl: res.resolvedUrl,
          status: isProduct ? "fetched" : "rejected",
          capturedAt: res.capturedAt.toISOString(),
          contentHash: contentHash(res.html),
          failureReason: isProduct ? null : "Page is not a product detail page",
          scrapeMethod: res.method,
        },
        page: isProduct ? page : null,
      };
    } catch (err) {
      return { source: { ...base, failureReason: err instanceof AppError ? `${err.code}: ${err.message}` : "Unexpected error" }, page: null };
    }
  });
}

/** For pages without structured price/reviews, ask Wiro for verbatim quotes and keep only what is verifiably on the page. */
export async function enrichWithLlm(ctx: AgentContext, url: string, page: ExtractedPage): Promise<void> {
  const needsPrice = page.price === null;
  const needsStock = page.stockStatus === "unknown";
  const needsReviews = page.reviews.length === 0 && page.text.length > 1_500;
  if (!needsPrice && !needsReviews && !needsStock) return;
  try {
    const prompt = listingPrompt(url, page.text, ctx.language);
    const { data } = await ctx.llm.generateJson({
      agentName: "listing_extractor",
      model: env.WIRO_MODEL_PRODUCT,
      system: prompt.system,
      user: prompt.user,
      schema: listingExtraction,
      schemaName: "listing_extraction",
      maxOutputTokens: 4_000,
      onUsage: (u) => ctx.usage.llm(u),
    });
    if (!data.isProductPage) return;
    if (!page.title && data.title && isVerbatim(data.title, page.text)) page.title = data.title;
    if (needsPrice && data.priceText && isVerbatim(data.priceText, page.text)) {
      const p = parsePrice(data.priceText);
      if (p.amount !== null && p.currency) {
        page.price = p.amount;
        page.currency = p.currency;
        page.fieldSources.price = "llm_grounded";
        if (page.extraction === "none") page.extraction = "meta";
        page.fieldSources.extraction = "llm_grounded";
      }
    }
    if (page.stockStatus === "unknown" && data.stockText && isVerbatim(data.stockText, page.text)) {
      page.stockStatus = normalizeStock(data.stockText);
    }
    for (const r of data.reviews) {
      if (!isVerbatim(r, page.text)) continue; // drop anything not literally on the page
      const text = anonymize(cleanText(r)).slice(0, 2_000);
      const hash = hashText(text);
      if (text.length >= 3 && !page.reviews.some((x) => x.hash === hash)) page.reviews.push({ text, rating: null, hash });
    }
    for (const q of data.questions) {
      if (!isVerbatim(q.question, page.text)) continue;
      const question = anonymize(cleanText(q.question)).slice(0, 1_000);
      const hash = hashText(question);
      const answer = q.answer && isVerbatim(q.answer, page.text) ? anonymize(cleanText(q.answer)).slice(0, 2_000) : null;
      if (!page.questions.some((x) => x.hash === hash)) page.questions.push({ question, answer, hash });
    }
  } catch {
    ctx.warn("LLM_LISTING_EXTRACTION_FAILED", `Wiro could not enrich ${domainOf(url)}; only structured data was used.`);
  }
}

// ------------------------------------------------------------------ assembly

export function buildDataset(args: {
  product: ResolvedProduct;
  pages: CollectedPage[]; // first must be the origin
}): { sources: SourceRecord[]; listings: NormalizedListing[]; reviews: ReviewRecord[]; questions: QuestionRecord[] } {
  const sources: SourceRecord[] = [];
  const listings: NormalizedListing[] = [];
  const reviews: ReviewRecord[] = [];
  const questions: QuestionRecord[] = [];
  const seenReviews = new Set<string>();
  const seenQuestions = new Set<string>();

  for (const { source, page } of args.pages) {
    sources.push(source);
    if (!page) continue;
    const listing = normalizeListing({
      ref: `L${listings.length + 1}`,
      sourceRef: source.ref,
      sourceUrl: source.resolvedUrl ?? source.url,
      sourceName: source.name,
      listingType: source.type === "competitor" ? "competitor" : "same_product",
      page,
      identity: args.product,
      capturedAt: source.capturedAt ? new Date(source.capturedAt) : new Date(),
    });
    if (source.type === "origin") {
      listing.variantMatchStatus = "match";
      listing.variantMatchReason = "Reference listing provided by the user";
    }
    if (page.fieldSources.price === "llm_grounded") listing.extraction = "llm_grounded";
    listings.push(listing);
    if (source.type === "competitor") continue; // competitor reviews are not mixed into this product's voice
    for (const r of page.reviews) {
      if (seenReviews.has(r.hash)) continue; // cross-source duplicate
      seenReviews.add(r.hash);
      reviews.push({ ref: `R${reviews.length + 1}`, sourceRef: source.ref, text: r.text, rating: r.rating, hash: r.hash });
    }
    for (const q of page.questions) {
      if (seenQuestions.has(q.hash)) continue;
      seenQuestions.add(q.hash);
      questions.push({ ref: `Q${questions.length + 1}`, sourceRef: source.ref, question: q.question, answer: q.answer, hash: q.hash });
    }
  }
  return { sources, listings, reviews, questions };
}
