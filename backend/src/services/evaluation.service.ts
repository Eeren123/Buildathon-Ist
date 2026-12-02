import { z } from "zod";
import { ASPECT_CATEGORIES } from "../schemas/common.schema";
import { hashText } from "./extraction.service";

/**
 * AI evaluation against a manually verified ground-truth set.
 * The model's own confidence is never used as accuracy; every metric below is
 * computed by comparing system output with human-labelled data.
 */

// ------------------------------------------------------------------ ground truth format

export const groundTruthProduct = z.object({
  id: z.string(),
  role: z.enum(["buyer", "seller"]).default("buyer"),
  productUrl: z.string().url(),
  product: z.object({ brand: z.string(), model: z.string(), variant: z.string().nullable() }),
  listings: z
    .array(
      z.object({
        url: z.string().url(),
        sameProduct: z.boolean().describe("Same product AND same variant as productUrl"),
        price: z.number().positive().nullable(),
        currency: z.string().length(3).nullable(),
        stockStatus: z.enum(["in_stock", "out_of_stock", "limited", "preorder", "unknown"]),
      }),
    )
    .default([]),
  reviews: z
    .array(
      z.object({
        text: z.string(),
        sentiment: z.enum(["positive", "negative", "neutral", "mixed"]),
        aspects: z.array(z.enum(ASPECT_CATEGORIES)),
      }),
    )
    .default([]),
  verifiedBy: z.string().optional(),
  verifiedAt: z.string().optional(),
});
export type GroundTruthProduct = z.infer<typeof groundTruthProduct>;
export const groundTruthFile = z.object({ version: z.literal(1), products: z.array(groundTruthProduct) });

// ------------------------------------------------------------------ metric primitives

export interface PRF {
  precision: number;
  recall: number;
  f1: number;
  support: number;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function prf(tp: number, fp: number, fn: number): PRF {
  const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { precision: r3(precision), recall: r3(recall), f1: r3(f1), support: tp + fn };
}

/** Macro-averaged F1 over classes that appear in gold or predictions (robust to class imbalance). */
export function macroF1<L extends string>(gold: L[], pred: L[]): { macroF1: number; perClass: Record<string, PRF>; accuracy: number } {
  if (gold.length !== pred.length) throw new Error("gold/pred length mismatch");
  const classes = [...new Set([...gold, ...pred])];
  const perClass: Record<string, PRF> = {};
  for (const c of classes) {
    let tp = 0,
      fp = 0,
      fn = 0;
    gold.forEach((g, i) => {
      const p = pred[i];
      if (p === c && g === c) tp++;
      else if (p === c) fp++;
      else if (g === c) fn++;
    });
    perClass[c] = prf(tp, fp, fn);
  }
  const f1s = Object.values(perClass).map((x) => x.f1);
  const correct = gold.filter((g, i) => g === pred[i]).length;
  return { macroF1: f1s.length ? r3(f1s.reduce((a, b) => a + b, 0) / f1s.length) : 0, perClass, accuracy: gold.length ? r3(correct / gold.length) : 0 };
}

/** Multi-label F1 (micro and macro over labels) for aspect classification. */
export function multiLabelF1(gold: string[][], pred: string[][]): { microF1: number; macroF1: number; perLabel: Record<string, PRF> } {
  const labels = [...new Set([...gold.flat(), ...pred.flat()])];
  const perLabel: Record<string, PRF> = {};
  let TP = 0,
    FP = 0,
    FN = 0;
  for (const l of labels) {
    let tp = 0,
      fp = 0,
      fn = 0;
    gold.forEach((g, i) => {
      const p = pred[i] ?? [];
      if (g.includes(l) && p.includes(l)) tp++;
      else if (p.includes(l)) fp++;
      else if (g.includes(l)) fn++;
    });
    perLabel[l] = prf(tp, fp, fn);
    TP += tp;
    FP += fp;
    FN += fn;
  }
  const f1s = Object.values(perLabel).map((x) => x.f1);
  return { microF1: prf(TP, FP, FN).f1, macroF1: f1s.length ? r3(f1s.reduce((a, b) => a + b, 0) / f1s.length) : 0, perLabel };
}

export function exactMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const n = (s: string | null | undefined) => (s ?? "").toLocaleLowerCase("tr-TR").replace(/[\s\-_]+/g, "").trim();
  return n(a) === n(b) && n(a) !== "";
}

export const normalizeUrlKey = (u: string) => {
  try {
    const x = new URL(u);
    return `${x.hostname.replace(/^www\./, "")}${x.pathname.replace(/\/$/, "")}`.toLowerCase();
  } catch {
    return u;
  }
};

/** Price is correct when within 1 % (or 0.01) of the verified value and currency matches. */
export function priceCorrect(pred: { price: number | null; currency: string | null }, gold: { price: number | null; currency: string | null }): boolean {
  if (gold.price === null) return pred.price === null;
  if (pred.price === null || pred.currency !== gold.currency) return false;
  return Math.abs(pred.price - gold.price) <= Math.max(0.01, gold.price * 0.01);
}

// ------------------------------------------------------------------ per-product evaluation

export interface SystemOutput {
  product: { brand: string | null; model: string | null; variant: string | null } | null;
  listings: { url: string; price: number | null; currency: string | null; stockStatus: string; variantMatchStatus: string; listingType: string }[];
  reviews: { text: string; sentiment: string | null; aspects: string[] }[];
  groundedRatio: number | null;
  schemaValid: { attempted: number; valid: number };
}

export interface ProductEvaluation {
  id: string;
  productExact: { brand: boolean; model: boolean; variant: boolean | null };
  matching: { tp: number; fp: number; fn: number; tn: number };
  variantDecisions: { correct: number; total: number };
  price: { correct: number; total: number };
  stock: { correct: number; total: number };
  sentiment: { gold: string[]; pred: string[] };
  aspects: { gold: string[][]; pred: string[][] };
  groundedRatio: number | null;
  schemaValid: { attempted: number; valid: number };
  unmatchedGoldListings: number;
  unmatchedGoldReviews: number;
}

export function evaluateProduct(gold: GroundTruthProduct, out: SystemOutput): ProductEvaluation {
  const predByUrl = new Map(out.listings.map((l) => [normalizeUrlKey(l.url), l]));
  const ev: ProductEvaluation = {
    id: gold.id,
    productExact: {
      brand: exactMatch(out.product?.brand, gold.product.brand),
      model: exactMatch(out.product?.model, gold.product.model) || Boolean(out.product?.model && gold.product.model && out.product.model.toLowerCase().includes(gold.product.model.toLowerCase())),
      variant: gold.product.variant === null ? null : exactMatch(out.product?.variant, gold.product.variant),
    },
    matching: { tp: 0, fp: 0, fn: 0, tn: 0 },
    variantDecisions: { correct: 0, total: 0 },
    price: { correct: 0, total: 0 },
    stock: { correct: 0, total: 0 },
    sentiment: { gold: [], pred: [] },
    aspects: { gold: [], pred: [] },
    groundedRatio: out.groundedRatio,
    schemaValid: out.schemaValid,
    unmatchedGoldListings: 0,
    unmatchedGoldReviews: 0,
  };

  for (const g of gold.listings) {
    const p = predByUrl.get(normalizeUrlKey(g.url));
    if (!p) {
      ev.unmatchedGoldListings++;
      if (g.sameProduct) ev.matching.fn++;
      continue;
    }
    // Product Matching: system says "same product+variant" only when variantMatchStatus = match
    const predSame = p.listingType === "same_product" && p.variantMatchStatus === "match";
    if (predSame && g.sameProduct) ev.matching.tp++;
    else if (predSame && !g.sameProduct) ev.matching.fp++;
    else if (!predSame && g.sameProduct) ev.matching.fn++;
    else ev.matching.tn++;
    if (p.listingType === "same_product") {
      ev.variantDecisions.total++;
      if (predSame === g.sameProduct) ev.variantDecisions.correct++;
    }
    ev.price.total++;
    if (priceCorrect(p, g)) ev.price.correct++;
    ev.stock.total++;
    if (p.stockStatus === g.stockStatus) ev.stock.correct++;
  }

  const predReviews = new Map(out.reviews.map((r) => [hashText(r.text), r]));
  for (const g of gold.reviews) {
    const p = predReviews.get(hashText(g.text));
    if (!p || !p.sentiment) {
      ev.unmatchedGoldReviews++;
      continue;
    }
    ev.sentiment.gold.push(g.sentiment);
    ev.sentiment.pred.push(p.sentiment);
    ev.aspects.gold.push([...new Set(g.aspects)]);
    ev.aspects.pred.push([...new Set(p.aspects)]);
  }
  return ev;
}

export const TARGETS = {
  productMatchingPrecision: 0.95,
  variantAccuracy: 0.95,
  priceExtractionAccuracy: 0.95,
  stockClassificationAccuracy: 0.9,
  sentimentMacroF1: 0.8,
  aspectF1: 0.8,
  evidenceGroundingRatio: 0.95,
  validJsonSchemaRate: 1,
} as const;

export function aggregate(evals: ProductEvaluation[]) {
  const sum = <K extends keyof ProductEvaluation["matching"]>(k: K) => evals.reduce((a, e) => a + e.matching[k], 0);
  const matching = prf(sum("tp"), sum("fp"), sum("fn"));
  const ratio = (c: number, t: number) => (t === 0 ? null : r3(c / t));
  const sentiment = macroF1(evals.flatMap((e) => e.sentiment.gold), evals.flatMap((e) => e.sentiment.pred));
  const aspects = multiLabelF1(evals.flatMap((e) => e.aspects.gold), evals.flatMap((e) => e.aspects.pred));
  const grounded = evals.map((e) => e.groundedRatio).filter((x): x is number => x !== null);
  const schemaAttempted = evals.reduce((a, e) => a + e.schemaValid.attempted, 0);
  const schemaValid = evals.reduce((a, e) => a + e.schemaValid.valid, 0);
  const metrics = {
    productMatchingPrecision: matching.precision,
    productMatchingRecall: matching.recall,
    productMatchingF1: matching.f1,
    variantAccuracy: ratio(evals.reduce((a, e) => a + e.variantDecisions.correct, 0), evals.reduce((a, e) => a + e.variantDecisions.total, 0)),
    brandExactMatch: ratio(evals.filter((e) => e.productExact.brand).length, evals.length),
    modelExactMatch: ratio(evals.filter((e) => e.productExact.model).length, evals.length),
    variantExactMatch: ratio(evals.filter((e) => e.productExact.variant === true).length, evals.filter((e) => e.productExact.variant !== null).length),
    priceExtractionAccuracy: ratio(evals.reduce((a, e) => a + e.price.correct, 0), evals.reduce((a, e) => a + e.price.total, 0)),
    stockClassificationAccuracy: ratio(evals.reduce((a, e) => a + e.stock.correct, 0), evals.reduce((a, e) => a + e.stock.total, 0)),
    sentimentMacroF1: sentiment.macroF1,
    sentimentAccuracy: sentiment.accuracy,
    aspectF1: aspects.microF1,
    aspectMacroF1: aspects.macroF1,
    evidenceGroundingRatio: grounded.length ? r3(grounded.reduce((a, b) => a + b, 0) / grounded.length) : null,
    validJsonSchemaRate: ratio(schemaValid, schemaAttempted),
  };
  const targets = Object.fromEntries(
    Object.entries(TARGETS).map(([k, t]) => {
      const v = metrics[k as keyof typeof metrics];
      return [k, { target: t, value: v, met: v === null ? null : v >= t }];
    }),
  );
  return {
    products: evals.length,
    metrics,
    targets,
    details: { sentimentPerClass: sentiment.perClass, aspectPerLabel: aspects.perLabel, matchingCounts: { tp: sum("tp"), fp: sum("fp"), fn: sum("fn"), tn: sum("tn") } },
    coverage: {
      goldListingsNotFound: evals.reduce((a, e) => a + e.unmatchedGoldListings, 0),
      goldReviewsNotFound: evals.reduce((a, e) => a + e.unmatchedGoldReviews, 0),
    },
  };
}
