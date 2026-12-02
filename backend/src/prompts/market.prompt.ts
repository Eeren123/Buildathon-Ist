import { systemPrompt } from "./shared.prompt";

export function marketPrompt(input: string, language: string) {
  return {
    system: systemPrompt(
      "You are the MARKET INTELLIGENCE module.",
      `TASK: Interpret the backend-computed market statistics. You do NOT compute numbers: copy them from STAT values / listings.
- pricePositionSummary: where the reference listing sits in the observed price range.
- priceInsights / stockInsights: notable differences between stores (only for listings marked variant-compatible).
- discountsObserved: only if the data explicitly shows a discount; otherwise return [].
- competitorAdvantages: what competitor listings offer (price, stock, rating) — cite their L<n> ids.
- marketOpportunities: commercially useful observations grounded in the data.
Never compare prices across different currencies or across listings marked variant mismatch.`,
      language,
    ),
    user: input,
  };
}
