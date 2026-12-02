import type { ExtractedPage } from "./extraction.service";
import type { StockStatus } from "../utils/currency";

/**
 * Data Normalizer + deterministic variant matcher.
 * Unknown values stay unknown (null / "unknown"); nothing is guessed.
 */

export interface ProductIdentity {
  brand: string | null;
  model: string | null;
  variant: string | null;
  category: string | null;
  title: string | null;
  gtin: string | null;
  mpn: string | null;
  sku: string | null;
}

export interface VariantSignature {
  storage: string[];
  memory: string[];
  sizes: string[];
  colors: string[];
  modelCodes: string[];
}

const COLORS: Record<string, string> = {
  siyah: "black", black: "black", beyaz: "white", white: "white", gri: "gray", gray: "gray", grey: "gray",
  gümüş: "silver", gumus: "silver", silver: "silver", altın: "gold", altin: "gold", gold: "gold",
  mavi: "blue", blue: "blue", lacivert: "navy", navy: "navy", kırmızı: "red", kirmizi: "red", red: "red",
  yeşil: "green", yesil: "green", green: "green", mor: "purple", purple: "purple", pembe: "pink", pink: "pink",
  sarı: "yellow", sari: "yellow", yellow: "yellow", turuncu: "orange", orange: "orange", bej: "beige", beige: "beige",
  kahverengi: "brown", brown: "brown", titanyum: "titanium", titanium: "titanium", grafit: "graphite", graphite: "graphite",
};

function norm(s: string): string {
  return s.toLocaleLowerCase("tr-TR").normalize("NFKD").replace(/[̀-ͯ]/g, "");
}

export function variantSignature(text: string | null | undefined): VariantSignature {
  const t = ` ${(text ?? "").toLocaleLowerCase("tr-TR")} `;
  const sig: VariantSignature = { storage: [], memory: [], sizes: [], colors: [], modelCodes: [] };
  for (const m of t.matchAll(/(\d{1,4})\s?(gb|tb)\b(?!\s*(ram|bellek))/g)) {
    const value = m[2] === "tb" ? `${Number(m[1]) * 1024}gb` : `${Number(m[1])}gb`;
    sig.storage.push(value);
  }
  for (const m of t.matchAll(/(\d{1,2})\s?gb\s*(ram|bellek)/g)) sig.memory.push(`${Number(m[1])}gb`);
  for (const m of t.matchAll(/(\d+(?:[.,]\d+)?)\s?(inç|inch|"|cm|mm|ml|lt|l|kg|g|w|mah)(?=[^\p{L}\d]|$)/gu)) {
    sig.sizes.push(`${m[1]!.replace(",", ".")}${m[2] === '"' || m[2] === "inç" ? "inch" : m[2]}`);
  }
  for (const word of t.split(/[^\p{L}]+/u)) {
    const c = COLORS[word];
    if (c && !sig.colors.includes(c)) sig.colors.push(c);
  }
  for (const m of (text ?? "").matchAll(/\b(?=[A-Za-z0-9-]*\d)(?=[A-Za-z0-9-]*[A-Za-z])[A-Za-z0-9-]{4,}\b/g)) {
    const code = norm(m[0]).replace(/-/g, "");
    if (!/^\d+(gb|tb|mah|ml|w|cm|mm|kg)$/.test(code) && !sig.modelCodes.includes(code)) sig.modelCodes.push(code);
  }
  sig.storage = [...new Set(sig.storage)];
  sig.memory = [...new Set(sig.memory)];
  sig.sizes = [...new Set(sig.sizes)];
  return sig;
}

export type VariantMatch = "match" | "mismatch" | "uncertain";

/**
 * Decide whether a listing is the same product+variant as the reference.
 * Hard identifiers (GTIN/MPN) win; conflicting attributes mean mismatch;
 * otherwise require brand + model evidence for a match.
 */
export function matchVariant(
  ref: ProductIdentity,
  candidate: { title: string | null; brand: string | null; gtin: string | null; mpn: string | null },
): { status: VariantMatch; reason: string } {
  if (ref.gtin && candidate.gtin) {
    return ref.gtin.replace(/^0+/, "") === candidate.gtin.replace(/^0+/, "")
      ? { status: "match", reason: "GTIN identical" }
      : { status: "mismatch", reason: "GTIN differs" };
  }
  if (ref.mpn && candidate.mpn && norm(ref.mpn) === norm(candidate.mpn)) return { status: "match", reason: "MPN identical" };

  // A manufacturer part number (e.g. 910-006559) identifies one exact variant: if the reference's code
  // appears verbatim in the candidate title, it is the same product and variant.
  const partCodes = [ref.mpn, ref.sku, ref.model].filter((c): c is string => Boolean(c && /\d/.test(c) && /^[A-Za-z0-9-]{6,}$/.test(c.trim()) && /[-\d]{6,}/.test(c)));
  const candCompact = norm(candidate.title ?? "").replace(/\s+/g, "");
  const codeHit = partCodes.find((c) => candCompact.includes(norm(c).replace(/\s+/g, "")));
  if (codeHit) return { status: "match", reason: `Manufacturer part number ${codeHit} in listing title` };

  const refText = [ref.title, ref.model, ref.variant].filter(Boolean).join(" ");
  const a = variantSignature(refText);
  const b = variantSignature(candidate.title);
  const conflicts: string[] = [];
  const conflict = (name: string, x: string[], y: string[]) => {
    if (x.length && y.length && !x.some((v) => y.includes(v))) conflicts.push(`${name} ${x.join("/")} vs ${y.join("/")}`);
  };
  conflict("storage", a.storage, b.storage);
  conflict("memory", a.memory, b.memory);
  conflict("color", a.colors, b.colors);
  conflict("size", a.sizes, b.sizes);
  if (conflicts.length) return { status: "mismatch", reason: `Conflicting attributes: ${conflicts.join("; ")}` };

  const candTitle = norm(candidate.title ?? "");
  const brandOk = ref.brand ? candTitle.includes(norm(ref.brand)) || (candidate.brand ? norm(candidate.brand) === norm(ref.brand) : false) : false;
  const compact = candTitle.replace(/[\s-]/g, "");
  const modelTokens = ref.model ? norm(ref.model).split(/\s+/).filter((t) => t.length > 1) : [];
  const modelOk = modelTokens.length > 0 && modelTokens.every((t) => candTitle.includes(t) || compact.includes(t.replace(/-/g, "")));
  const codeOk = a.modelCodes.some((c) => compact.includes(c));

  if (brandOk && (modelOk || codeOk)) {
    const variantSpecified = a.storage.length + a.colors.length + a.sizes.length + a.memory.length > 0;
    const variantConfirmed = !variantSpecified ||
      [...a.storage, ...a.colors, ...a.sizes, ...a.memory].every((v) => [...b.storage, ...b.colors, ...b.sizes, ...b.memory].includes(v));
    return variantConfirmed
      ? { status: "match", reason: "Brand and model match; variant attributes consistent" }
      : { status: "uncertain", reason: "Brand and model match but variant attributes are not stated on this listing" };
  }
  return { status: "uncertain", reason: brandOk ? "Brand matches but model could not be confirmed" : "Brand/model could not be confirmed from listing title" };
}

export interface NormalizedListing {
  ref: string;
  sourceRef: string;
  sourceUrl: string;
  sourceName: string;
  listingType: "same_product" | "competitor";
  title: string | null;
  price: number | null;
  currency: string | null;
  stockStatus: StockStatus;
  variantMatchStatus: VariantMatch | "not_applicable";
  variantMatchReason: string;
  extraction: "json_ld" | "microdata" | "meta" | "llm_grounded";
  rating: number | null;
  ratingCount: number | null;
  capturedAt: string;
  missingFields: string[];
}

export function normalizeListing(args: {
  ref: string;
  sourceRef: string;
  sourceUrl: string;
  sourceName: string;
  listingType: "same_product" | "competitor";
  page: ExtractedPage;
  identity: ProductIdentity;
  capturedAt: Date;
}): NormalizedListing {
  const { page } = args;
  const match =
    args.listingType === "competitor"
      ? { status: "not_applicable" as const, reason: "Competitor product" }
      : matchVariant(args.identity, { title: page.title, brand: page.brand, gtin: page.gtin, mpn: page.mpn });
  const missing: string[] = [];
  if (page.price === null) missing.push("price");
  if (!page.currency) missing.push("currency");
  if (page.stockStatus === "unknown") missing.push("stock");
  if (!page.title) missing.push("title");
  return {
    ref: args.ref,
    sourceRef: args.sourceRef,
    sourceUrl: args.sourceUrl,
    sourceName: args.sourceName,
    listingType: args.listingType,
    title: page.title,
    price: page.price,
    currency: page.currency, // never inferred; listings without a currency are excluded from price math
    stockStatus: page.stockStatus,
    variantMatchStatus: match.status,
    variantMatchReason: match.reason,
    extraction: page.extraction === "none" ? "meta" : page.extraction,
    rating: page.rating,
    ratingCount: page.ratingCount,
    capturedAt: args.capturedAt.toISOString(),
    missingFields: missing,
  };
}

export function productFingerprint(id: ProductIdentity): string {
  const parts = [id.brand, id.model, id.variant].map((p) => (p ? norm(p).replace(/\s+/g, " ").trim() : "?"));
  return parts.join("|");
}
