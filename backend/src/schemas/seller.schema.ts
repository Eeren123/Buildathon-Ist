import { z } from "zod";
import { claim, evidenceIds, rankedClaim } from "./common.schema";

/** Decision Agent — SELLER mode (Sales Strategist). */
export const sellerDecision = z.object({
  marketPosition: claim,
  competitorAnalysis: z.array(z.object({ competitorRef: z.string(), summary: z.string(), evidence: evidenceIds })),
  customerInsights: z.array(rankedClaim),
  purchaseBarriers: z.array(rankedClaim),
  salesOpportunities: z.array(rankedClaim),
  recommendedTitle: z.object({ text: z.string(), evidence: evidenceIds }),
  recommendedDescription: z.object({ text: z.string(), evidence: evidenceIds }),
  faqAnswers: z.array(z.object({ question: z.string(), answer: z.string(), evidence: evidenceIds })),
  imagePrompt: z.string().describe("Prompt for an image-edit model: new usage scene, keep the exact product unchanged"),
  videoPrompt: z.string().describe("Prompt for a 5-8 s image-to-video clip; subtle camera motion; product unchanged"),
  commercialRecommendations: z.array(rankedClaim),
  contentStrategy: z.array(claim),
});
export type SellerDecision = z.infer<typeof sellerDecision>;
