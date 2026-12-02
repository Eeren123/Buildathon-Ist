import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { anonymize, extractPage, looksLikeProductPage } from "../../src/services/extraction.service";

const html = readFileSync(join(__dirname, "../fixtures/product-jsonld.html"), "utf8");

describe("extractPage (JSON-LD first)", () => {
  const p = extractPage(html);
  it("reads product identity from JSON-LD", () => {
    expect(p).toMatchObject({
      extraction: "json_ld",
      title: "Acme Phone X12 128 GB Siyah",
      brand: "Acme",
      model: "X12",
      sku: "ACX12-128-BK",
      gtin: "8690000000012",
      imageUrl: "https://cdn.example.com/x12.jpg",
      price: 24999.9,
      currency: "TRY",
      stockStatus: "in_stock",
      rating: 4.4,
      ratingCount: 312,
    });
    expect(p.fieldSources.price).toBe("json_ld");
    expect(p.specifications).toEqual({ Ekran: "6.1 inç" });
    expect(p.description).toBe("6.1 inç ekran, 4000 mAh batarya");
  });
  it("collects reviews without author data, anonymized and de-duplicated", () => {
    expect(p.reviews).toHaveLength(2);
    expect(JSON.stringify(p.reviews)).not.toMatch(/Ayşe|Mehmet|ayse@example\.com/);
    expect(p.reviews[0]!.text).toContain("[email]");
    expect(p.reviews.map((r) => r.rating)).toEqual([5, 2]);
  });
  it("collects Q&A from FAQPage", () => {
    expect(p.questions).toEqual([{ question: "Şarj aleti kutudan çıkıyor mu?", answer: "Hayır, sadece kablo var.", hash: expect.any(String) }]);
  });
  it("produces visible text without scripts or navigation", () => {
    expect(p.text).toContain("Acme Phone X12");
    expect(p.text).not.toContain("var x=1");
    expect(p.text).not.toContain("Menu");
  });
  it("recognises product pages", () => {
    expect(looksLikeProductPage(html)).toBe(true);
    expect(looksLikeProductPage("<html><body>Access denied</body></html>")).toBe(false);
  });
});

describe("meta fallback", () => {
  it("uses OpenGraph product meta when JSON-LD is absent", () => {
    const p = extractPage(`<html><head><meta property="og:title" content="Kettle K1"><meta property="product:price:amount" content="1.299,00"><meta property="product:price:currency" content="TRY"><meta property="og:image" content="https://x.com/k.jpg"></head><body></body></html>`);
    expect(p).toMatchObject({ extraction: "meta", title: "Kettle K1", price: 1299, currency: "TRY", stockStatus: "unknown", imageUrl: "https://x.com/k.jpg" });
  });
  it("leaves unknown fields null instead of guessing", () => {
    const p = extractPage("<html><head><title>Something</title></head><body><h1>Thing</h1></body></html>");
    expect(p).toMatchObject({ price: null, currency: null, brand: null, stockStatus: "unknown", extraction: "none" });
  });
});

describe("anonymize", () => {
  it("removes contact details and handles", () => {
    expect(anonymize("yaz bana test@x.com ya da 0532 111 22 33 @ahmet")).toBe("yaz bana [email] ya da [phone] [user]");
  });
});
