import { test } from "node:test";
import assert from "node:assert/strict";
import { aspectRows, pricePoints, ratingRows, sentimentSegments } from "../src/chart-data.js";

test("sentiment folds mixed and neutral into the gray midpoint", () => {
  const r = sentimentSegments({ positive: 6, mixed: 1, neutral: 1, negative: 2 });
  assert.equal(r.total, 10);
  assert.deepEqual(r.segments.map((s) => [s.key, s.count, s.percent]), [["positive", 6, 60], ["neutral", 2, 20], ["negative", 2, 20]]);
  assert.deepEqual(sentimentSegments({}), { total: 0, segments: [] });
});

test("aspect rows share one scale and skip neutral-only categories", () => {
  const { rows, max } = aspectRows([
    { category: "performance", positive: 3, negative: 5, neutral: 0 },
    { category: "design", positive: 2, negative: 0, neutral: 1 },
    { category: "other", positive: 0, negative: 0, neutral: 4 },
  ]);
  assert.equal(max, 5);
  assert.deepEqual(rows.map((r) => r.label), ["Performans", "Tasarım"]);
});

test("rating rows run 5 to 1", () => {
  const r = ratingRows({ 1: 1, 2: 0, 3: 0, 4: 2, 5: 7 });
  assert.deepEqual(r.rows.map((x) => x.star), [5, 4, 3, 2, 1]);
  assert.equal(r.total, 10);
  assert.equal(r.max, 7);
});

test("price points only use compared listings and mark the reference", () => {
  const snapshot = {
    marketAnalysis: { referenceListingRef: "L1", comparedListingRefs: ["L1", "L2"], priceStatistics: { currency: "TRY", min: 100, max: 200, average: 150, count: 2, spreadPercent: 100 } },
    listings: [
      { ref: "L1", store: "a", price: 200, currency: "TRY", stockStatus: "in_stock" },
      { ref: "L2", store: "b", price: 100, currency: "TRY", stockStatus: "in_stock" },
      { ref: "L3", store: "c", price: 50, currency: "TRY", stockStatus: "in_stock" },
    ],
  };
  const p = pricePoints(snapshot);
  assert.deepEqual(p.points.map((x) => [x.ref, x.isReference]), [["L1", true], ["L2", false]]);
  assert.ok(p.points[1].x > 0 && p.points[0].x < 100, "dots stay inside the padded axis");
  assert.ok(Math.abs(p.averageX - 50) < 0.001);
  assert.equal(pricePoints({}), null);
});
