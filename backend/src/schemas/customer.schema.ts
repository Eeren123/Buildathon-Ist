import { z } from "zod";
import { aspectCategory, claim, rankedClaim, sentiment } from "./common.schema";

/** Per-batch classification: one entry per review id in the batch. */
export const reviewBatchClassification = z.object({
  reviews: z.array(
    z.object({
      ref: z.string(),
      sentiment,
      aspects: z.array(
        z.object({
          category: aspectCategory,
          polarity: z.enum(["positive", "negative", "neutral"]),
          feature: z.string().describe("Short noun phrase for the specific feature/problem, e.g. 'battery life'"),
        }),
      ),
    }),
  ),
});
export type ReviewBatchClassification = z.infer<typeof reviewBatchClassification>;

/** Synthesis over backend-aggregated counts. */
export const customerSynthesis = z.object({
  likedFeatures: z.array(rankedClaim),
  complaints: z.array(rankedClaim),
  recurringProblems: z.array(rankedClaim),
  purchaseBarriers: z.array(rankedClaim),
  preSaleQuestions: z.array(rankedClaim),
  customerExpectations: z.array(claim),
  /** How the voice differs between marketplaces (e.g. packaging complaints concentrated on one store). */
  storeComparison: z.array(claim),
  /** One-paragraph overall reading of all stores together. */
  overallSummary: claim,
});
export type CustomerSynthesis = z.infer<typeof customerSynthesis>;
