import { describe, expect, it } from "vitest";
import { aggregateLabels } from "../../src/agents/customer.agent";
import { computeMarketStats } from "../../src/agents/market.agent";
import type { NormalizedListing } from "../../src/services/normalizer.service";

const L = (ref: string, o: Partial<NormalizedListing>): NormalizedListing => ({
  ref, sourceRef: "S1", sourceUrl: "https://x", sourceName: "x", listingType: "same_product", title: null, price: null, currency: null,
  stockStatus: "unknown", variantMatchStatus: "match", variantMatchReason: "", extraction: "json_ld", rating: null, ratingCount: null,
  capturedAt: new Date().toISOString(), missingFields: [], ...o,
});

describe("computeMarketStats", () => {
  it("only averages variant-matched listings in one currency", () => {
    const s = computeMarketStats([
      L("L1", { price: 100, currency: "TRY", stockStatus: "in_stock" }),
      L("L2", { price: 80, currency: "TRY", stockStatus: "out_of_stock" }),
      L("L3", { price: 50, currency: "TRY", variantMatchStatus: "mismatch" }),
      L("L4", { price: 70, currency: "TRY", variantMatchStatus: "uncertain" }),
      L("L5", { price: 3, currency: "USD" }),
      L("L6", { price: null, currency: null }),
      L("L7", { price: 60, currency: "TRY", listingType: "competitor", variantMatchStatus: "not_applicable" }),
    ]);
    expect(s.stats).toMatchObject({ currency: "TRY", count: 2, min: 80, max: 100, average: 90 });
    expect(s.referencePosition?.label).toBe("highest");
    expect(s.referenceVsMinPercent).toBe(25);
    expect(s.excludedListings.map((e) => e.ref).sort()).toEqual(["L3", "L4", "L5", "L6"]);
    expect(s.otherCurrencies.USD).toMatchObject({ count: 1 });
    expect(s.competitorPrices).toEqual([expect.objectContaining({ ref: "L7", price: 60 })]);
    expect(s.statRefs["STAT:min_price"]).toBe(80);
    expect(s.stock).toMatchObject({ inStock: 1, outOfStock: 1, unknown: 4 });
  });
  it("returns null statistics rather than inventing them", () => {
    const s = computeMarketStats([L("L1", { price: null })]);
    expect(s.stats).toBeNull();
    expect(s.statRefs["STAT:min_price"]).toBeNull();
  });
});

describe("aggregateLabels", () => {
  it("counts distinct reviews per feature and ranks deterministically", () => {
    const a = aggregateLabels(
      [
        { ref: "R1", sentiment: "positive", aspects: [{ category: "battery_power", polarity: "positive", feature: "Batarya ömrü" }, { category: "battery_power", polarity: "positive", feature: "batarya ömrü!" }] },
        { ref: "R2", sentiment: "negative", aspects: [{ category: "performance", polarity: "negative", feature: "ısınma" }] },
        { ref: "R3", sentiment: "mixed", aspects: [{ category: "battery_power", polarity: "positive", feature: "batarya ömrü" }, { category: "performance", polarity: "negative", feature: "Isınma" }] },
        { ref: "R4", sentiment: "neutral", aspects: [{ category: "design", polarity: "neutral", feature: "renk" }] },
      ],
      4,
      1,
    );
    expect(a.sentimentDistribution).toEqual({ positive: 1, negative: 1, neutral: 1, mixed: 1 });
    expect(a.topLiked[0]).toMatchObject({ mentions: 2, evidence: ["R1", "R3"] });
    expect(a.topComplaints[0]).toMatchObject({ mentions: 2, evidence: ["R2", "R3"] });
    expect(a.recurringProblems).toHaveLength(1);
    expect(a.categoryCounts.design).toEqual({ positive: 0, negative: 0, neutral: 1 });
  });
});
