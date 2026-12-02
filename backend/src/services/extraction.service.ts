import * as cheerio from "cheerio";
import { createHash } from "node:crypto";
import { normalizeCurrency, normalizeStock, parsePriceAmount, type StockStatus } from "../utils/currency";

/**
 * Deterministic extraction from raw HTML.
 * Priority: JSON-LD Product schema → microdata → OpenGraph/product meta → HTML title/h1.
 * Reviewer names / profile data are never read or stored.
 */

export interface ExtractedReview {
  text: string;
  rating: number | null;
  hash: string;
}

export interface ExtractedQuestion {
  question: string;
  answer: string | null;
  hash: string;
}

export interface ExtractedPage {
  title: string | null;
  brand: string | null;
  model: string | null;
  sku: string | null;
  gtin: string | null;
  mpn: string | null;
  category: string | null;
  description: string | null;
  imageUrl: string | null;
  price: number | null;
  currency: string | null;
  stockStatus: StockStatus;
  rating: number | null;
  ratingCount: number | null;
  specifications: Record<string, string>;
  reviews: ExtractedReview[];
  questions: ExtractedQuestion[];
  extraction: "json_ld" | "microdata" | "meta" | "none";
  fieldSources: Record<string, string>;
  text: string;
}

type Json = Record<string, unknown>;

const asArray = <T>(v: T | T[] | undefined | null): T[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

function str(v: unknown): string | null {
  if (typeof v === "string") return v.trim() || null;
  if (typeof v === "number") return String(v);
  if (v && typeof v === "object" && "name" in v) return str((v as Json).name);
  return null;
}

function typeIs(node: Json, t: string): boolean {
  return asArray(node["@type"] as string | string[]).some((x) => typeof x === "string" && x.toLowerCase() === t.toLowerCase());
}

export function hashText(text: string): string {
  return createHash("sha256").update(text.toLowerCase().replace(/\s+/g, " ").trim()).digest("hex").slice(0, 32);
}

export function contentHash(html: string): string {
  return createHash("sha256").update(html.slice(0, 500_000)).digest("hex");
}

export function cleanText(s: string): string {
  return s
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Remove e-mails / phone numbers / @handles that may appear inside review bodies. */
export function anonymize(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .replace(/(\+?\d[\d\s-]{8,}\d)/g, "[phone]")
    .replace(/(^|\s)@[\w.]{2,}/g, "$1[user]");
}

function collectJsonLd($: cheerio.CheerioAPI): Json[] {
  const nodes: Json[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).contents().text();
    try {
      const parsed = JSON.parse(raw.trim());
      const stack: unknown[] = asArray(parsed);
      while (stack.length) {
        const n = stack.pop();
        if (!n || typeof n !== "object") continue;
        const o = n as Json;
        nodes.push(o);
        if (Array.isArray(o["@graph"])) stack.push(...(o["@graph"] as unknown[]));
        if (Array.isArray(o.hasVariant)) stack.push(...(o.hasVariant as unknown[]));
      }
    } catch {
      /* malformed JSON-LD is common; ignore */
    }
  });
  return nodes;
}

function pickOffer(product: Json): { price: number | null; currency: string | null; availability: string | null } {
  const offers = asArray(product.offers as Json | Json[]);
  for (const o of offers) {
    if (!o || typeof o !== "object") continue;
    const priceRaw = o.price ?? o.lowPrice ?? (o.priceSpecification as Json | undefined)?.price;
    const price = parsePriceAmount(typeof priceRaw === "number" ? priceRaw : str(priceRaw));
    const currency = normalizeCurrency(str(o.priceCurrency) ?? str((o.priceSpecification as Json | undefined)?.priceCurrency));
    if (price !== null) return { price, currency, availability: str(o.availability) };
  }
  return { price: null, currency: null, availability: offers[0] ? str((offers[0] as Json).availability) : null };
}

export function extractPage(html: string, maxTextChars = 24_000): ExtractedPage {
  const $ = cheerio.load(html);
  const fieldSources: Record<string, string> = {};
  const out: ExtractedPage = {
    title: null,
    brand: null,
    model: null,
    sku: null,
    gtin: null,
    mpn: null,
    category: null,
    description: null,
    imageUrl: null,
    price: null,
    currency: null,
    stockStatus: "unknown",
    rating: null,
    ratingCount: null,
    specifications: {},
    reviews: [],
    questions: [],
    extraction: "none",
    fieldSources,
    text: "",
  };
  const set = <K extends keyof ExtractedPage>(k: K, v: ExtractedPage[K] | null | undefined, src: string) => {
    if (v === null || v === undefined || v === "") return;
    const current = out[k];
    if (current !== null && current !== "unknown") return; // first (highest-priority) source wins
    (out[k] as ExtractedPage[K]) = v;
    fieldSources[k as string] = src;
  };

  // 1) JSON-LD
  const nodes = collectJsonLd($);
  const product = nodes.find((n) => typeIs(n, "Product")) ?? nodes.find((n) => typeIs(n, "ProductGroup"));
  if (product) {
    out.extraction = "json_ld";
    set("title", str(product.name), "json_ld");
    set("brand", str(product.brand), "json_ld");
    set("model", str(product.model), "json_ld");
    set("sku", str(product.sku), "json_ld");
    set("gtin", str(product.gtin13 ?? product.gtin ?? product.gtin12 ?? product.gtin8 ?? product.gtin14), "json_ld");
    set("mpn", str(product.mpn), "json_ld");
    set("category", str(product.category), "json_ld");
    set("description", str(product.description) ? cleanText(str(product.description)!) : null, "json_ld");
    const img = asArray(product.image as unknown)[0];
    set("imageUrl", typeof img === "string" ? img : str((img as Json | undefined)?.url), "json_ld");
    const offer = pickOffer(product);
    set("price", offer.price, "json_ld");
    set("currency", offer.currency, "json_ld");
    if (offer.availability) set("stockStatus", normalizeStock(offer.availability), "json_ld");
    const agg = product.aggregateRating as Json | undefined;
    if (agg) {
      set("rating", parseFloatOrNull(agg.ratingValue), "json_ld");
      set("ratingCount", parseIntOrNull(agg.reviewCount ?? agg.ratingCount), "json_ld");
    }
    for (const p of asArray(product.additionalProperty as Json[])) {
      const name = str(p?.name);
      const value = str(p?.value);
      if (name && value) out.specifications[name] = value;
    }
    for (const r of asArray(product.review as Json[])) addReview(out, r);
  }
  for (const n of nodes.filter((n) => typeIs(n, "Review"))) addReview(out, n);
  for (const n of nodes.filter((n) => typeIs(n, "Question"))) addQuestion(out, n);
  for (const n of nodes.filter((n) => typeIs(n, "FAQPage") || typeIs(n, "QAPage"))) {
    for (const q of asArray(n.mainEntity as Json[])) addQuestion(out, q);
  }

  // 2) microdata
  const md = (prop: string) => {
    const el = $(`[itemprop="${prop}"]`).first();
    if (!el.length) return null;
    return (el.attr("content") ?? el.attr("href") ?? el.attr("src") ?? el.text()).trim() || null;
  };
  if ($('[itemtype*="schema.org/Product"]').length) {
    if (out.extraction === "none") out.extraction = "microdata";
    set("title", md("name"), "microdata");
    set("brand", md("brand"), "microdata");
    set("model", md("model"), "microdata");
    set("sku", md("sku"), "microdata");
    set("price", parsePriceAmount(md("price")), "microdata");
    set("currency", normalizeCurrency(md("priceCurrency")), "microdata");
    const av = md("availability");
    if (av && out.stockStatus === "unknown") set("stockStatus", normalizeStock(av), "microdata");
    set("imageUrl", md("image"), "microdata");
  }

  // 3) OpenGraph / product meta
  const meta = (name: string) => $(`meta[property="${name}"]`).attr("content") ?? $(`meta[name="${name}"]`).attr("content") ?? null;
  const metaPrice = parsePriceAmount(meta("product:price:amount") ?? meta("og:price:amount"));
  if (out.extraction === "none" && (meta("og:title") || metaPrice)) out.extraction = "meta";
  set("title", meta("og:title"), "meta");
  set("imageUrl", meta("og:image"), "meta");
  set("description", meta("og:description") ?? meta("description"), "meta");
  set("price", metaPrice, "meta");
  set("currency", normalizeCurrency(meta("product:price:currency") ?? meta("og:price:currency")), "meta");
  set("brand", meta("product:brand") ?? meta("og:brand"), "meta");
  const metaAvail = meta("product:availability") ?? meta("og:availability");
  if (metaAvail && out.stockStatus === "unknown") set("stockStatus", normalizeStock(metaAvail), "meta");

  // 4) HTML fallbacks
  set("title", $("h1").first().text().trim() || $("title").first().text().trim() || null, "html");

  // Visible text for LLM-grounded fallback extraction (untrusted content).
  const $text = cheerio.load(html);
  $text("script, style, noscript, svg, iframe, template, nav, footer, header, form, link, meta").remove();
  out.text = cleanText($text("body").text() || $text.root().text()).slice(0, maxTextChars);

  if (out.imageUrl) out.imageUrl = absolutize(out.imageUrl, $);
  return out;
}

function addReview(out: ExtractedPage, r: Json | undefined): void {
  if (!r || typeof r !== "object") return;
  const body = str(r.reviewBody) ?? str(r.description) ?? str(r.text);
  if (!body) return;
  const text = anonymize(cleanText(body)).slice(0, 2_000);
  if (text.length < 3) return;
  const hash = hashText(text);
  if (out.reviews.some((x) => x.hash === hash)) return; // de-duplicate
  const rating = parseFloatOrNull((r.reviewRating as Json | undefined)?.ratingValue);
  out.reviews.push({ text, rating, hash }); // author intentionally not read
}

function addQuestion(out: ExtractedPage, q: Json | undefined): void {
  if (!q || typeof q !== "object") return;
  const question = str(q.name) ?? str(q.text);
  if (!question) return;
  const ans = (q.acceptedAnswer ?? asArray(q.suggestedAnswer as Json[])[0]) as Json | undefined;
  const answer = ans ? str(ans.text) : null;
  const qText = anonymize(cleanText(question)).slice(0, 1_000);
  const hash = hashText(qText);
  if (out.questions.some((x) => x.hash === hash)) return;
  out.questions.push({ question: qText, answer: answer ? anonymize(cleanText(answer)).slice(0, 2_000) : null, hash });
}

function parseFloatOrNull(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(",", "."));
  return Number.isFinite(n) && v !== null && v !== undefined && String(v).trim() !== "" ? n : null;
}

function parseIntOrNull(v: unknown): number | null {
  const n = parseFloatOrNull(v);
  return n === null ? null : Math.round(n);
}

function absolutize(src: string, $: cheerio.CheerioAPI): string {
  try {
    const base = $('link[rel="canonical"]').attr("href") ?? $('meta[property="og:url"]').attr("content");
    return new URL(src, base ?? undefined).toString();
  } catch {
    return src;
  }
}

/** Heuristic: does this HTML look like a product page we can work with? Used to decide escalation. */
export function looksLikeProductPage(html: string): boolean {
  if (html.length < 500) return false;
  const p = extractPage(html, 2_000);
  return Boolean(p.title && (p.price !== null || p.extraction === "json_ld" || p.extraction === "microdata" || p.text.length > 800));
}
