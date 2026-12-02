import assert from "node:assert/strict";
import test from "node:test";
import { buildEvidenceIndex, getGallery, getSuggestedPrice, resolveEvidence } from "../src/product-detail.js";

const id = "e5647855-62a9-4abe-b380-f74de9a0206d";
const otherId = "69f1adde-bdc0-43b5-a023-3ae7738b08c0";
const videoUrl = `/api/v1/analyses/${id}/media/${otherId}/content`;
const originalUrl = "https://store.example/airpods.jpg";
const baseOffer = { listingType: "same_product", variantMatchStatus: "match", stockStatus: "in_stock", currency: "TRY" };

test("seller price uses the median of exact in-stock offers in the market currency", () => {
  const listings = [
    { ...baseOffer, ref: "L1", price: 110 },
    { ...baseOffer, ref: "L2", price: 150 },
    { ...baseOffer, ref: "L3", price: 1, stockStatus: "out_of_stock" },
    { ...baseOffer, ref: "L4", price: 2, variantMatchStatus: "uncertain" },
    { ...baseOffer, ref: "L5", price: 3, currency: "EUR" },
  ];
  const result = getSuggestedPrice({ marketAnalysis: { currency: "TRY" }, listings });
  assert.deepEqual(result, { price: 130, currency: "TRY", evidence: ["L1", "L2"] });
  assert.equal(getSuggestedPrice({ marketAnalysis: { currency: "TRY" }, listings: listings.slice(2) }), null);
});

test("source resolution supports known references and leaves missing review links visible", () => {
  const snapshot = {
    sources: [{ ref: "S1", name: "Mağaza", url: "https://store.example/p" }],
    listings: [{ ref: "L1", sourceRef: "S1" }],
    evidenceSources: { R4: "S1", Q2: "S404" },
  };
  const result = resolveEvidence(["S1", "L1", "R4", "Q2", "R5", "STAT:min_price"], buildEvidenceIndex(snapshot));
  assert.deepEqual(result, {
    sources: [{ label: "Mağaza", url: "https://store.example/p" }],
    unresolved: ["Q2", "R5"],
  });
});

test("gallery keeps the real photo while new media is pending and uses a safe video poster", () => {
  const gallery = getGallery({
    product: { imageUrl: originalUrl },
    media: [
      { mediaType: "image", status: "in_progress", mediaUrl: "https://store.example/pending.jpg" },
      { mediaType: "video", status: "completed", mediaUrl: videoUrl, thumbnailUrl: "javascript:alert(1)", durationSeconds: 5 },
    ],
  });
  assert.deepEqual(gallery.map(({ id, url, poster }) => [id, url, poster]), [
    ["original", originalUrl, undefined],
    ["video", videoUrl, originalUrl],
  ]);
});
