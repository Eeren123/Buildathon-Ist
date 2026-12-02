import { describe, expect, it } from "vitest";
import { normalizeCurrency, normalizeStock, parsePrice, parsePriceAmount } from "../../src/utils/currency";

describe("parsePriceAmount", () => {
  it.each([
    ["1.299,90 TL", 1299.9],
    ["₺12.499", 12499],
    ["12.499,00", 12499],
    ["$1,299.99", 1299.99],
    ["1 299,50 €", 1299.5],
    ["  799 TL", 799],
    ["24.999,9", 24999.9],
    ["1,234,567", 1234567],
    [1499.555, 1499.56],
  ])("%s -> %s", (raw, expected) => {
    expect(parsePriceAmount(raw)).toBe(expected);
  });

  it.each([["", null], ["Fiyat yok", null], ["0", null], ["-", null]])("rejects %s", (raw, expected) => {
    expect(parsePriceAmount(raw)).toBe(expected);
  });
});

describe("normalizeCurrency", () => {
  it.each([
    ["TL", "TRY"],
    ["₺", "TRY"],
    ["try", "TRY"],
    ["$", "USD"],
    ["EUR", "EUR"],
    ["1.299,90 TL", "TRY"],
    ["", null],
    ["coins", null],
  ])("%s -> %s", (raw, expected) => {
    expect(normalizeCurrency(raw)).toBe(expected);
  });

  it("prefers the explicit currency hint", () => {
    expect(parsePrice("1.299,90", "TRY")).toEqual({ amount: 1299.9, currency: "TRY" });
  });
});

describe("normalizeStock", () => {
  it.each([
    ["https://schema.org/InStock", "in_stock"],
    ["http://schema.org/OutOfStock", "out_of_stock"],
    ["LimitedAvailability", "limited"],
    ["PreOrder", "preorder"],
    ["Tükendi", "out_of_stock"],
    ["Stokta yok", "out_of_stock"],
    ["Sepete Ekle", "in_stock"],
    [null, "unknown"],
    ["", "unknown"],
    ["call us", "unknown"],
  ])("%s -> %s", (raw, expected) => {
    expect(normalizeStock(raw)).toBe(expected);
  });
});
