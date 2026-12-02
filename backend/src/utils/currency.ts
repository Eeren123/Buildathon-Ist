/**
 * Deterministic price & currency parsing. The LLM never does this math.
 * Handles Turkish/European ("1.299,90 TL") and US ("$1,299.90") formats.
 */

const SYMBOL_TO_ISO: Record<string, string> = {
  "₺": "TRY",
  tl: "TRY",
  try: "TRY",
  ytl: "TRY",
  "$": "USD",
  usd: "USD",
  "us$": "USD",
  "€": "EUR",
  eur: "EUR",
  "£": "GBP",
  gbp: "GBP",
  "¥": "JPY",
  jpy: "JPY",
  "₹": "INR",
  inr: "INR",
  chf: "CHF",
  cad: "CAD",
  aud: "AUD",
  sek: "SEK",
  pln: "PLN",
  rub: "RUB",
  "₽": "RUB",
};

const ISO = new Set(["TRY", "USD", "EUR", "GBP", "JPY", "INR", "CHF", "CAD", "AUD", "SEK", "PLN", "RUB", "AED", "SAR"]);

export function normalizeCurrency(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  const upper = s.toUpperCase();
  if (ISO.has(upper)) return upper;
  const mapped = SYMBOL_TO_ISO[s.toLowerCase()];
  if (mapped) return mapped;
  for (const [sym, iso] of Object.entries(SYMBOL_TO_ISO)) {
    if (sym.length === 1 && s.includes(sym)) return iso;
  }
  const word = s.toLowerCase().match(/\b(tl|try|usd|eur|gbp|chf|cad|aud|sek|pln|jpy|inr|rub)\b/);
  if (word?.[1]) return SYMBOL_TO_ISO[word[1]] ?? null;
  return null;
}

/**
 * Parse a price amount from text. Returns null when the value is ambiguous
 * or not a positive finite number. Decides the decimal separator by position:
 * the right-most of "," or "." followed by exactly 1–2 digits is the decimal mark.
 */
export function parsePriceAmount(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") return Number.isFinite(raw) && raw > 0 ? round2(raw) : null;
  const m = raw.replace(/ /g, " ").match(/\d[\d.,\s']*/);
  if (!m) return null;
  let s = m[0].replace(/[\s']/g, "");
  s = s.replace(/[.,]+$/, "");
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  const lastSep = Math.max(lastComma, lastDot);
  let normalized: string;
  if (lastSep === -1) {
    normalized = s;
  } else {
    const decimals = s.length - lastSep - 1;
    const sepChar = s[lastSep];
    const otherChar = sepChar === "," ? "." : ",";
    const sepCount = s.split(sepChar as string).length - 1;
    const isDecimal = decimals > 0 && decimals <= 2 && !(sepCount > 1) ;
    if (isDecimal) {
      normalized = s.slice(0, lastSep).split(otherChar).join("").split(sepChar as string).join("") + "." + s.slice(lastSep + 1);
    } else {
      // separator is a thousands separator (e.g. "1.299" or "12,345,678")
      normalized = s.split(",").join("").split(".").join("");
    }
  }
  const n = Number(normalized);
  return Number.isFinite(n) && n > 0 ? round2(n) : null;
}

export function parsePrice(raw: string | null | undefined, currencyHint?: string | null): { amount: number | null; currency: string | null } {
  if (!raw) return { amount: null, currency: normalizeCurrency(currencyHint ?? null) };
  return {
    amount: parsePriceAmount(raw),
    currency: normalizeCurrency(currencyHint ?? null) ?? normalizeCurrency(raw),
  };
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export type StockStatus = "in_stock" | "out_of_stock" | "limited" | "preorder" | "unknown";

/** Map schema.org availability values and common TR/EN phrases to a fixed vocabulary. */
export function normalizeStock(raw: string | null | undefined): StockStatus {
  if (!raw) return "unknown";
  const s = raw.toLowerCase();
  if (/(outofstock|soldout|discontinued|out of stock|sold out|tükendi|stokta yok|stok yok|temin edilemiyor)/.test(s)) return "out_of_stock";
  if (/(limitedavailability|limited|son \d+ ürün|sınırlı stok|tükenmek üzere|only \d+ left)/.test(s)) return "limited";
  if (/(preorder|presale|backorder|ön sipariş)/.test(s)) return "preorder";
  if (/(instock|in stock|onlineonly|instoreonly|stokta|sepete ekle|add to cart|available)/.test(s)) return "in_stock";
  return "unknown";
}
