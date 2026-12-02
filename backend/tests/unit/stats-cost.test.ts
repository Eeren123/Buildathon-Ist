import { describe, expect, it } from "vitest";
import { percentDiff, priceStats, pricePosition } from "../../src/utils/stats";
import { llmCostPerMillion, llmCostPerToken, scrapeCost, sumCosts } from "../../src/utils/cost-calculator";

describe("priceStats", () => {
  const pts = [
    { ref: "L1", price: 1000, currency: "TRY" },
    { ref: "L2", price: 1200, currency: "TRY" },
    { ref: "L3", price: 1100, currency: "TRY" },
    { ref: "L4", price: 1000, currency: "TRY" },
  ];
  it("computes min/max/avg/median/spread deterministically", () => {
    const s = priceStats(pts)!;
    expect(s).toMatchObject({ min: 1000, max: 1200, average: 1075, median: 1050, spreadPercent: 20, count: 4 });
    expect(s.minRefs).toEqual(["L1", "L4"]);
    expect(s.maxRefs).toEqual(["L2"]);
  });
  it("refuses mixed currencies", () => {
    expect(() => priceStats([...pts, { ref: "L5", price: 30, currency: "USD" }])).toThrow();
  });
  it("returns null for no data", () => {
    expect(priceStats([])).toBeNull();
  });
  it("positions prices", () => {
    const s = priceStats(pts)!;
    expect(pricePosition(1000, s).label).toBe("lowest");
    expect(pricePosition(1200, s).label).toBe("highest");
    expect(pricePosition(1075, s).label).toBe("around_average");
    expect(pricePosition(1150, s)).toEqual({ percentile: 0.75, label: "above_average" });
    expect(percentDiff(1100, 1000)).toBe(10);
  });
});

describe("cost calculator", () => {
  it("applies the per-million formula", () => {
    // 10k in @ $2.5/M + 2k out @ $15/M = 0.025 + 0.03
    expect(llmCostPerMillion(10_000, 2_000, 2.5, 15)).toBeCloseTo(0.055, 6);
  });
  it("accepts per-token catalog prices (Wiro pricing.prompt/completion)", () => {
    expect(llmCostPerToken(10_000, 2_000, 0.0000025, 0.000015)).toBeCloseTo(0.055, 6);
  });
  it("never invents a scrape USD price without a configured rate", () => {
    expect(scrapeCost(5, undefined)).toEqual({ usd: null, source: "unknown" });
    expect(scrapeCost(5, 0.0002)).toEqual({ usd: 0.001, source: "estimated" });
  });
  it("sums by provider and keeps estimate flags", () => {
    const b = sumCosts({
      llm: [{ usd: 0.01, source: "reported" }, { usd: 0.02, source: "reported" }],
      scrape: [{ usd: null, source: "unknown", credits: 10 }, { usd: null, source: "unknown", credits: 1 }],
      media: [{ usd: 0.35, source: "estimated" }],
      infrastructureUsd: 0.001,
    });
    expect(b).toMatchObject({ wiroUsd: 0.03, scrapeUsd: 0, falUsd: 0.35, totalUsd: 0.381, scrapeCredits: 11, hasEstimates: true, hasUnknown: true });
  });
});
