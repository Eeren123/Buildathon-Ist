import { describe, expect, it } from "vitest";
import { aggregate, evaluateProduct, exactMatch, macroF1, multiLabelF1, priceCorrect, prf, type GroundTruthProduct, type SystemOutput } from "../../src/services/evaluation.service";

describe("metric primitives", () => {
  it("computes precision/recall/F1", () => {
    expect(prf(8, 2, 2)).toEqual({ precision: 0.8, recall: 0.8, f1: 0.8, support: 10 });
    expect(prf(0, 0, 0)).toEqual({ precision: 0, recall: 0, f1: 0, support: 0 });
  });

  it("macro-F1 punishes ignoring the minority class (accuracy would not)", () => {
    const gold = [...Array(9).fill("positive"), "negative"];
    const allPositive = Array(10).fill("positive");
    const r = macroF1(gold, allPositive);
    expect(r.accuracy).toBe(0.9);
    expect(r.macroF1).toBeCloseTo((0.947 + 0) / 2, 2);
  });

  it("computes multi-label aspect F1", () => {
    const r = multiLabelF1([["battery_power", "design"], ["performance"]], [["battery_power"], ["performance", "design"]]);
    expect(r.perLabel.battery_power).toMatchObject({ precision: 1, recall: 1 });
    expect(r.perLabel.design).toMatchObject({ precision: 0, recall: 0 });
    expect(r.microF1).toBe(0.667);
  });

  it("normalizes exact matches and price tolerance", () => {
    expect(exactMatch("iPhone 15 Pro", "iphone15pro")).toBe(true);
    expect(exactMatch(null, "")).toBe(false);
    expect(priceCorrect({ price: 1000, currency: "TRY" }, { price: 1005, currency: "TRY" })).toBe(true);
    expect(priceCorrect({ price: 1000, currency: "USD" }, { price: 1000, currency: "TRY" })).toBe(false);
    expect(priceCorrect({ price: null, currency: null }, { price: null, currency: null })).toBe(true);
  });
});

describe("evaluateProduct + aggregate", () => {
  const gold: GroundTruthProduct = {
    id: "p1",
    role: "seller",
    productUrl: "https://a.example.com/x",
    product: { brand: "Acme", model: "X12", variant: "128 GB Siyah" },
    listings: [
      { url: "https://a.example.com/x", sameProduct: true, price: 100, currency: "TRY", stockStatus: "in_stock" },
      { url: "https://b.example.com/x/", sameProduct: true, price: 90, currency: "TRY", stockStatus: "in_stock" },
      { url: "https://c.example.com/x256", sameProduct: false, price: 120, currency: "TRY", stockStatus: "out_of_stock" },
      { url: "https://d.example.com/missing", sameProduct: true, price: 95, currency: "TRY", stockStatus: "in_stock" },
    ],
    reviews: [
      { text: "Pil çok iyi", sentiment: "positive", aspects: ["battery_power"] },
      { text: "Kamera kötü", sentiment: "negative", aspects: ["performance"] },
    ],
  };
  const out: SystemOutput = {
    product: { brand: "acme", model: "X12", variant: "128 GB Siyah" },
    listings: [
      { url: "https://www.a.example.com/x", price: 100, currency: "TRY", stockStatus: "in_stock", variantMatchStatus: "match", listingType: "same_product" },
      { url: "https://b.example.com/x", price: 90, currency: "TRY", stockStatus: "unknown", variantMatchStatus: "match", listingType: "same_product" },
      { url: "https://c.example.com/x256", price: 120, currency: "TRY", stockStatus: "out_of_stock", variantMatchStatus: "mismatch", listingType: "same_product" },
    ],
    reviews: [
      { text: "pil  çok iyi", sentiment: "positive", aspects: ["battery_power"] },
      { text: "Kamera kötü", sentiment: "mixed", aspects: ["performance"] },
    ],
    groundedRatio: 0.9,
    schemaValid: { attempted: 6, valid: 6 },
  };

  it("scores a product against ground truth", () => {
    const e = evaluateProduct(gold, out);
    expect(e.productExact).toEqual({ brand: true, model: true, variant: true });
    expect(e.matching).toEqual({ tp: 2, fp: 0, fn: 1, tn: 1 });
    expect(e.variantDecisions).toEqual({ correct: 3, total: 3 });
    expect(e.price).toEqual({ correct: 3, total: 3 });
    expect(e.stock).toEqual({ correct: 2, total: 3 });
    expect(e.sentiment).toEqual({ gold: ["positive", "negative"], pred: ["positive", "mixed"] });
    expect(e.unmatchedGoldListings).toBe(1);
  });

  it("aggregates and compares with targets", () => {
    const a = aggregate([evaluateProduct(gold, out)]);
    expect(a.metrics).toMatchObject({ productMatchingPrecision: 1, productMatchingRecall: 0.667, priceExtractionAccuracy: 1, stockClassificationAccuracy: 0.667, evidenceGroundingRatio: 0.9, validJsonSchemaRate: 1 });
    expect(a.targets.productMatchingPrecision).toMatchObject({ target: 0.95, met: true });
    expect(a.targets.stockClassificationAccuracy).toMatchObject({ target: 0.9, met: false });
    expect(a.targets.evidenceGroundingRatio).toMatchObject({ met: false });
  });
});
