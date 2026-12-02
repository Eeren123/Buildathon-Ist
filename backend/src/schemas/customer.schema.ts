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
});
export type CustomerSynthesis = z.infer<typeof customerSynthesis>;
