import { env } from "../config/env";
import { marketPrompt } from "../prompts/market.prompt";
import { fence } from "../prompts/shared.prompt";
import { marketCommentary, type MarketCommentary } from "../schemas/market.schema";
import type { AgentContext } from "../orchestrator/types";
import type { NormalizedListing } from "../services/normalizer.service";
import { groupBy, percentDiff, pricePosition, priceStats, type PriceStats } from "../utils/stats";

/**
 * Market Intelligence. All numbers are computed here; Wiro only interprets them.
 * Only same-product listings with a confirmed variant match and an explicit currency
 * enter the price statistics. Uncertain/mismatched variants are reported, not averaged.
 */

export interface MarketStats {
  currency: string | null;
  referenceListingRef: string | null;
  referencePrice: number | null;
  stats: PriceStats | null;
  referencePosition: { percentile: number; label: string } | null;
  referenceVsAveragePercent: number | null;
  referenceVsMinPercent: number | null;
  bestPriceListingRefs: string[];
  comparedListingRefs: string[];
  excludedListings: { ref: string; reason: string }[];
  otherCurrencies: Record<string, PriceStats>;
  stock: { inStock: number; outOfStock: number; limited: number; preorder: number; unknown: number };
  competitorPrices: { ref: string; title: string | null; price: number | null; currency: string | null; stockStatus: string; source: string }[];
  statRefs: Record<string, number | string | null>;
}

export function computeMarketStats(listings: NormalizedListing[], preferredCurrency?: string | null): MarketStats {
  const reference = listings[0] ?? null; // L1 is always the origin listing when available
  const excluded: { ref: string; reason: string }[] = [];
  const eligible: NormalizedListing[] = [];
  for (const l of listings.filter((x) => x.listingType === "same_product")) {
    if (l.price === null) excluded.push({ ref: l.ref, reason: "No price on page" });
    else if (!l.currency) excluded.push({ ref: l.ref, reason: "Currency not stated" });
    else if (l.variantMatchStatus !== "match") excluded.push({ ref: l.ref, reason: `Variant ${l.variantMatchStatus}: ${l.variantMatchReason}` });
    else eligible.push(l);
  }
  const byCurrency = groupBy(eligible, (l) => l.currency as string);
  const currency = preferredCurrency && byCurrency[preferredCurrency] ? preferredCurrency : reference?.currency && byCurrency[reference.currency] ? reference.currency : Object.keys(byCurrency)[0] ?? null;
  const main = currency ? byCurrency[currency] ?? [] : [];
  const stats = priceStats(main.map((l) => ({ ref: l.ref, price: l.price as number, currency: l.currency as string })));
  const otherCurrencies: Record<string, PriceStats> = {};
  for (const [cur, ls] of Object.entries(byCurrency)) {
    if (cur === currency) continue;
    for (const l of ls) excluded.push({ ref: l.ref, reason: `Different currency (${cur}); not converted` });
    const s = priceStats(ls.map((l) => ({ ref: l.ref, price: l.price as number, currency: cur })));
    if (s) otherCurrencies[cur] = s;
  }

  const refEligible = reference && main.some((l) => l.ref === reference.ref) ? reference : null;
  const position = refEligible && stats ? pricePosition(refEligible.price as number, stats) : null;
  const same = listings.filter((l) => l.listingType === "same_product");
  const stock = { inStock: 0, outOfStock: 0, limited: 0, preorder: 0, unknown: 0 };
  for (const l of same) {
    const key = ({ in_stock: "inStock", out_of_stock: "outOfStock", limited: "limited", preorder: "preorder", unknown: "unknown" } as const)[l.stockStatus];
    stock[key] += 1;
  }

  const result: MarketStats = {
    currency,
    referenceListingRef: reference?.ref ?? null,
    referencePrice: reference?.price ?? null,
    stats,
    referencePosition: position,
    referenceVsAveragePercent: refEligible && stats ? percentDiff(refEligible.price as number, stats.average) : null,
    referenceVsMinPercent: refEligible && stats ? percentDiff(refEligible.price as number, stats.min) : null,
    bestPriceListingRefs: stats?.minRefs ?? [],
    comparedListingRefs: main.map((l) => l.ref),
    excludedListings: excluded,
    otherCurrencies,
    stock,
    competitorPrices: listings
      .filter((l) => l.listingType === "competitor")
      .map((l) => ({ ref: l.ref, title: l.title, price: l.price, currency: l.currency, stockStatus: l.stockStatus, source: l.sourceName })),
    statRefs: {},
  };
  result.statRefs = {
    "STAT:min_price": stats?.min ?? null,
    "STAT:max_price": stats?.max ?? null,
    "STAT:average_price": stats?.average ?? null,
    "STAT:median_price": stats?.median ?? null,
    "STAT:price_spread_percent": stats?.spreadPercent ?? null,
    "STAT:compared_listing_count": stats?.count ?? 0,
    "STAT:reference_price": result.referencePrice,
    "STAT:reference_position": position?.label ?? null,
    "STAT:reference_vs_average_percent": result.referenceVsAveragePercent,
    "STAT:reference_vs_min_percent": result.referenceVsMinPercent,
    "STAT:in_stock_count": stock.inStock,
    "STAT:out_of_stock_count": stock.outOfStock,
    "STAT:currency": currency,
  };
  return result;
}

export interface MarketAnalysis {
  stats: MarketStats;
  commentary: MarketCommentary | null;
  notes: string[];
}

export async function runMarketAgent(ctx: AgentContext, listings: NormalizedListing[], preferredCurrency?: string | null): Promise<MarketAnalysis> {
  const stats = computeMarketStats(listings, preferredCurrency);
  const notes: string[] = [];
  if (!stats.stats) notes.push("No variant-compatible listing with a stated price and currency was found; price statistics are unavailable.");
  else if (stats.stats.count < 2) notes.push("Only one compatible priced listing was found; cross-store comparison is limited.");
  if (listings.length === 0) return { stats, commentary: null, notes };

  const payload = {
    stats: stats.statRefs,
    referenceListing: stats.referenceListingRef,
    comparedListings: stats.comparedListingRefs,
    excludedListings: stats.excludedListings,
    listings: listings.map((l) => ({
      ref: l.ref,
      type: l.listingType,
      store: l.sourceName,
      title: l.title,
      price: l.price,
      currency: l.currency,
      stock: l.stockStatus,
      variantMatch: l.variantMatchStatus,
      rating: l.rating,
      ratingCount: l.ratingCount,
    })),
  };
  const prompt = marketPrompt(fence("market_data", JSON.stringify(payload, null, 1)), ctx.language);
  const { data } = await ctx.llm.generateJson({
    agentName: "market_intelligence",
    model: env.WIRO_MODEL_MARKET,
    system: prompt.system,
    user: prompt.user,
    schema: marketCommentary,
    schemaName: "market_commentary",
    onUsage: (u) => ctx.usage.llm(u),
  });
  return { stats, commentary: data, notes };
}
