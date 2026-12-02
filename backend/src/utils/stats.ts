import { round2 } from "./currency";

/** All market math is computed here, deterministically. */
export interface PricePoint {
  ref: string;
  price: number;
  currency: string;
}

export interface PriceStats {
  currency: string;
  count: number;
  min: number;
  max: number;
  average: number;
  median: number;
  spreadPercent: number; // (max - min) / min * 100
  minRefs: string[];
  maxRefs: string[];
}

export function priceStats(points: PricePoint[]): PriceStats | null {
  if (points.length === 0) return null;
  const currency = points[0]!.currency;
  if (points.some((p) => p.currency !== currency)) {
    throw new Error("priceStats requires a single currency; group by currency first.");
  }
  const prices = points.map((p) => p.price).sort((a, b) => a - b);
  const min = prices[0]!;
  const max = prices[prices.length - 1]!;
  const sum = prices.reduce((a, b) => a + b, 0);
  const mid = Math.floor(prices.length / 2);
  const median = prices.length % 2 === 0 ? (prices[mid - 1]! + prices[mid]!) / 2 : prices[mid]!;
  return {
    currency,
    count: prices.length,
    min,
    max,
    average: round2(sum / prices.length),
    median: round2(median),
    spreadPercent: min > 0 ? round2(((max - min) / min) * 100) : 0,
    minRefs: points.filter((p) => p.price === min).map((p) => p.ref),
    maxRefs: points.filter((p) => p.price === max).map((p) => p.ref),
  };
}

/** Percent difference of `value` relative to `reference`. */
export function percentDiff(value: number, reference: number): number {
  if (reference === 0) return 0;
  return round2(((value - reference) / reference) * 100);
}

export type PricePosition = "lowest" | "below_average" | "around_average" | "above_average" | "highest" | "only_source";

/** Position of a price within the observed range (0 = cheapest, 1 = most expensive). */
export function pricePosition(price: number, stats: PriceStats): { percentile: number; label: PricePosition } {
  if (stats.count <= 1) return { percentile: 0, label: "only_source" };
  const range = stats.max - stats.min;
  const percentile = range === 0 ? 0.5 : round2((price - stats.min) / range);
  let label: PricePosition;
  if (price <= stats.min) label = "lowest";
  else if (price >= stats.max) label = "highest";
  else {
    const d = percentDiff(price, stats.average);
    label = d < -3 ? "below_average" : d > 3 ? "above_average" : "around_average";
  }
  return { percentile, label };
}

export function groupBy<T, K extends string>(items: T[], key: (t: T) => K): Record<K, T[]> {
  const out = {} as Record<K, T[]>;
  for (const it of items) {
    const k = key(it);
    (out[k] ??= []).push(it);
  }
  return out;
}
