import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Static HTML fixtures used by mock adapters (tests only — never used at runtime). */
export const ORIGIN_URL = "https://shop-a.example.com/acme-x12";
export const STORE_B_URL = "https://store-b.example.net/urun/acme-phone-x12-128gb";
export const STORE_C_URL = "https://store-c.example.org/p/acme-x12-256";
export const COMPETITOR_URL = "https://store-b.example.net/urun/beta-phone-b7";
export const BLOG_URL = "https://blog.example.com/acme-x12-inceleme";

const productLd = (o: Record<string, unknown>) => `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "Product", ...o })}</script>`;

export const PAGES: Record<string, string> = {
  [ORIGIN_URL]: readFileSync(join(__dirname, "product-jsonld.html"), "utf8"),
  [STORE_B_URL]: `<html><head><title>Acme Phone X12 128GB Siyah</title>${productLd({
    name: "Acme Phone X12 128GB Siyah",
    brand: { "@type": "Brand", name: "Acme" },
    offers: { "@type": "Offer", price: 23499, priceCurrency: "TRY", availability: "https://schema.org/InStock" },
    review: [
      { "@type": "Review", author: "Zeynep", reviewBody: "Batarya ömrü çok iyi, kamera gece biraz zayıf.", reviewRating: { ratingValue: 4 } },
      { "@type": "Review", author: "Can", reviewBody: "Kargo hızlıydı ama kutu ezik geldi.", reviewRating: { ratingValue: 3 } },
    ],
  })}</head><body><h1>Acme Phone X12 128GB Siyah</h1>${"Ürün açıklaması. ".repeat(80)}</body></html>`,
  [STORE_C_URL]: `<html><head>${productLd({
    name: "Acme Phone X12 256GB Siyah",
    brand: "Acme",
    offers: { "@type": "Offer", price: "27.999,00", priceCurrency: "TRY", availability: "https://schema.org/OutOfStock" },
  })}</head><body><h1>Acme Phone X12 256GB</h1>${"Detay. ".repeat(200)}</body></html>`,
  [COMPETITOR_URL]: `<html><head>${productLd({
    name: "Beta Phone B7 128GB",
    brand: "Beta",
    offers: { "@type": "Offer", price: 21999, priceCurrency: "TRY", availability: "https://schema.org/InStock" },
  })}</head><body><h1>Beta Phone B7</h1>${"Detay. ".repeat(200)}</body></html>`,
};

export const SEARCH_RESULTS = [
  { title: "Acme Phone X12 128GB Siyah - Store B", link: STORE_B_URL, snippet: "Acme Phone X12 128GB en uygun fiyat", source: "store-b", position: 1 },
  { title: "Acme Phone X12 256GB", link: STORE_C_URL, snippet: "256GB", source: "store-c", position: 2 },
  { title: "Acme X12 inceleme", link: BLOG_URL, snippet: "blog review", source: "blog", position: 3 },
  { title: "Beta Phone B7 128GB", link: COMPETITOR_URL, snippet: "rakip", source: "store-b", position: 4 },
];
