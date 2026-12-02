import { z } from "zod";
import { claim } from "./common.schema";

/** Marketing agent: commercial reading of the product from REAL demand signals only (no invented market share / sales volume). */
export const marketingReview = z.object({
  verdict: claim.describe("2-3 sentence marketing verdict for a seller about to launch this product"),
  demandLevel: z.enum(["high", "medium", "low", "unknown"]).describe("Demand estimate from the given rating counts, store count and stock only"),
  demandReason: claim.describe("Why that demand level, citing the counts given (ratings per store, stores, stock)"),
  competitionLevel: z.enum(["high", "medium", "low", "unknown"]).describe("How crowded the market is, from store count, price spread and competitor listings"),
  competitionReason: claim,
  positioning: claim.describe("Recommended positioning (premium / value / convenience…) grounded in price position and customer voice"),
  targetAudience: claim.describe("Who to target, grounded in what reviewers praise"),
  channels: z.array(claim).describe("Which marketplaces to prioritize and why (max 3)"),
  campaignIdeas: z.array(claim).describe("Concrete campaign/listing ideas (max 3)"),
  dataLimits: z.string().describe("One sentence: what is not publicly available (e.g. sales volume, market share) and therefore not claimed"),
});
export type MarketingReview = z.infer<typeof marketingReview>;
