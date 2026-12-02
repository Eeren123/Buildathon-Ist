import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { products, filterProducts } from "../src/catalog.js";
import { classifyQuery } from "../src/search.js";

test("the catalog contains every official product URL exactly once", () => {
  const requirements = readFileSync(new URL("../../docs/yarisma-gereksinimleri.md", import.meta.url), "utf8");
  const officialRows = requirements.split("### Resmî test linkleri")[1].split("## 7.")[0];
  const officialUrls = [...officialRows.matchAll(/\]\((https:\/\/[^)]+)\)/g)].map((match) => match[1]);

  assert.equal(officialUrls.length, 15);
  assert.deepEqual(products.map((product) => product.url).sort(), officialUrls.sort());
  assert.equal(new Set(products.map((product) => product.id)).size, 15);
});

test("product name and category filters select the exact AirPods variant", () => {
  const results = filterProducts("AirPods usb c", "electronics");
  assert.deepEqual(results.map(({ id, variant }) => [id, variant]), [["airpods-pro-2", "2. nesil · USB-C"]]);
  assert.deepEqual(filterProducts("AirPods", "home"), []);
});

test("product search handles variant codes and Turkish casing", () => {
  assert.deepEqual(filterProducts("PHILIPS HD9650").map((product) => product.id), ["philips-airfryer"]);
  assert.deepEqual(filterProducts("atomik aliskanliklar").map((product) => product.id), ["atomik-aliskanliklar"]);
});

test("the search field distinguishes URLs from names and invalid links", () => {
  assert.deepEqual(classifyQuery("  https://shop.example/product  "), {
    kind: "url",
    value: "https://shop.example/product",
  });
  assert.deepEqual(classifyQuery(" AirPods Pro "), { kind: "name", value: "AirPods Pro" });
  assert.equal(classifyQuery("  ").kind, "empty");
  assert.equal(classifyQuery("https://").kind, "invalid-url");
  assert.equal(classifyQuery("https://user@shop.example/product").kind, "invalid-url");
  assert.equal(classifyQuery("javascript:alert(1)").kind, "invalid-url");
});
