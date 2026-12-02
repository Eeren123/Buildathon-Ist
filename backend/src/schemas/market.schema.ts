import { z } from "zod";
import { claim, evidenceIds } from "./common.schema";

export const marketCommentary = z.object({
  pricePositionSummary: claim,
  priceInsights: z.array(claim),
  stockInsights: z.array(claim),
  discountsObserved: z.array(claim),
  competitorAdvantages: z.array(z.object({ competitorRef: z.string(), advantage: z.string(), evidence: evidenceIds })),
  marketOpportunities: z.array(claim),
});
export type MarketCommentary = z.infer<typeof marketCommentary>;
