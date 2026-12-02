import assert from "node:assert/strict";
import test from "node:test";
import { readRecentSearches, rememberSearch, updateSearchFromReport } from "../src/recent-searches.js";

const firstId = "5f6a231f-98f9-40c9-8b9d-a2fe665bb921";
const secondId = "93c1ea81-cfac-4d89-8c9d-9a1ea0f61f11";
const productUrl = "https://shop.example/products/airfryer";

function memoryStorage(initial = null) {
  let value = initial;
  return {
    getItem: () => value,
    setItem: (_key, next) => { value = next; },
  };
}

test("recent searches show the newest accepted analysis first and avoid duplicate rows", () => {
  const storage = memoryStorage();
  rememberSearch({ analysisId: firstId, productUrl, product: { name: "Philips Airfryer", variant: "XXL" } }, storage);
  rememberSearch({ analysisId: secondId, productUrl: "https://another.example/item" }, storage);
  rememberSearch({ analysisId: firstId, productUrl }, storage);
  assert.deepEqual(readRecentSearches(storage).map(({ analysisId, title }) => [analysisId, title]), [
    [secondId, "another.example"],
    [firstId, "Philips Airfryer"],
  ]);
});

test("report updates add the real photo and three comparable prices to an existing row", () => {
  const storage = memoryStorage();
  rememberSearch({ analysisId: firstId, productUrl }, storage);
  const offer = { listingType: "same_product", variantMatchStatus: "match", currency: "TRY", store: "Mağaza", stockStatus: "in_stock" };
  updateSearchFromReport(firstId, {
    analysisId: firstId,
    status: "completed",
    product: { title: "Philips Airfryer XXL", imageUrl: "https://shop.example/airfryer.jpg" },
    marketAnalysis: { currency: "TRY" },
    listings: [
      { ...offer, price: 159, ref: "L1" }, { ...offer, price: 145, ref: "L2" },
      { ...offer, price: 135, ref: "L3", stockStatus: "limited" }, { ...offer, price: 130, ref: "L4" },
      { ...offer, price: 3, ref: "L5", variantMatchStatus: "mismatch" },
      { ...offer, price: 10, ref: "L6", currency: "EUR" },
      { ...offer, price: 15, ref: "L7", stockStatus: "out_of_stock" },
    ],
  }, storage);
  const [item] = readRecentSearches(storage);
  assert.equal(item.title, "Philips Airfryer XXL");
  assert.equal(item.imageUrl, "https://shop.example/airfryer.jpg");
  assert.equal(item.offerCount, 4);
  assert.deepEqual(item.offers.map(({ price }) => price), [130, 135, 145]);
  assert.equal(item.offers[1].stockStatus, "limited");
});

test("viewing an unrelated report or an invalid cache does not create search entries", () => {
  const storage = memoryStorage("broken");
  updateSearchFromReport(firstId, { analysisId: firstId, product: { title: "Ortak rapor" } }, storage);
  assert.deepEqual(readRecentSearches(storage), []);
});

test("recent searches retain the reported review count when a later snapshot omits it", () => {
  const storage = memoryStorage();
  rememberSearch({ analysisId: firstId, productUrl }, storage);
  updateSearchFromReport(firstId, { customerInsights: { reviewCount: 1240 } }, storage);
  updateSearchFromReport(firstId, { status: "completed" }, storage);
  assert.equal(readRecentSearches(storage)[0].reviewCount, 1240);

  rememberSearch({ analysisId: secondId, productUrl }, storage);
  updateSearchFromReport(secondId, { customerInsights: { reviewCount: 0 } }, storage);
  assert.equal(readRecentSearches(storage)[0].reviewCount, 0);
});
