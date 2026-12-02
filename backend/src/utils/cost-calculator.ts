/**
 * Cost math. Provider-reported costs are always preferred; estimates are
 * only produced from prices fetched from the provider's own catalog/pricing API,
 * and every value is tagged with its source so they are never mixed up.
 */
export type CostSource = "reported" | "estimated" | "unknown";

export interface CostValue {
  usd: number | null;
  source: CostSource;
}

/** LLM Cost = in × inPrice/1M + out × outPrice/1M (prices given per 1M tokens). */
export function llmCostPerMillion(inputTokens: number, outputTokens: number, inputPricePerM: number, outputPricePerM: number): number {
  return roundUsd((inputTokens * inputPricePerM) / 1_000_000 + (outputTokens * outputPricePerM) / 1_000_000);
}

/** Wiro's catalog publishes USD-per-token strings (pricing.prompt / pricing.completion). */
export function llmCostPerToken(inputTokens: number, outputTokens: number, inputPricePerToken: number, outputPricePerToken: number): number {
  return llmCostPerMillion(inputTokens, outputTokens, inputPricePerToken * 1_000_000, outputPricePerToken * 1_000_000);
}

export function scrapeCost(credits: number | null, usdPerCredit: number | undefined): CostValue {
  if (credits === null) return { usd: null, source: "unknown" };
  if (usdPerCredit === undefined) return { usd: null, source: "unknown" };
  // credits are reported by Scrape.do; the USD conversion uses the operator's plan rate.
  return { usd: roundUsd(credits * usdPerCredit), source: "estimated" };
}

export function roundUsd(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}

export interface CostBreakdown {
  wiroUsd: number;
  scrapeUsd: number;
  falUsd: number;
  infrastructureUsd: number;
  totalUsd: number;
  scrapeCredits: number;
  hasEstimates: boolean;
  hasUnknown: boolean;
}

export function sumCosts(parts: {
  llm: CostValue[];
  scrape: (CostValue & { credits: number | null })[];
  media: CostValue[];
  infrastructureUsd: number;
}): CostBreakdown {
  const sum = (xs: CostValue[]) => roundUsd(xs.reduce((a, c) => a + (c.usd ?? 0), 0));
  const all = [...parts.llm, ...parts.scrape, ...parts.media];
  const wiroUsd = sum(parts.llm);
  const scrapeUsd = sum(parts.scrape);
  const falUsd = sum(parts.media);
  return {
    wiroUsd,
    scrapeUsd,
    falUsd,
    infrastructureUsd: parts.infrastructureUsd,
    totalUsd: roundUsd(wiroUsd + scrapeUsd + falUsd + parts.infrastructureUsd),
    scrapeCredits: parts.scrape.reduce((a, c) => a + (c.credits ?? 0), 0),
    hasEstimates: all.some((c) => c.source === "estimated"),
    hasUnknown: all.some((c) => c.source === "unknown"),
  };
}
