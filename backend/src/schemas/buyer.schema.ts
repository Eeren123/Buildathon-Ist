import { z } from "zod";
import { claim, evidenceIds, rankedClaim } from "./common.schema";

/** Decision Agent — BUYER mode (Purchase Advisor). Neutral, evidence-based. */
export const buyerDecision = z.object({
  productSummary: claim,
  bestAvailablePrice: z
    .object({ listingRef: z.string(), comment: z.string(), evidence: evidenceIds })
    .nullable()
    .describe("Must reference the listing the backend marked as cheapest, or null if no verified price"),
  priceComparisonComment: claim,
  customerSentiment: claim,
  topAdvantages: z.array(rankedClaim),
  topDisadvantages: z.array(rankedClaim),
  purchaseRisks: z.array(rankedClaim),
  frequentlyAskedQuestions: z.array(z.object({ question: z.string(), answer: z.string(), evidence: evidenceIds })),
  alternativeProducts: z.array(z.object({ listingRef: z.string(), reason: z.string(), evidence: evidenceIds })),
  pricePerformance: claim,
  recommendation: z.object({
    verdict: z.enum(["good_buy", "consider_alternatives", "wait_for_better_price", "insufficient_evidence"]),
    rationale: z.string(),
    evidence: evidenceIds,
  }),
});
export type BuyerDecision = z.infer<typeof buyerDecision>;
