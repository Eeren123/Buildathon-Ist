import { z } from "zod";

/**
 * Evidence reference vocabulary shared by all agents:
 *   S<n>  a fetched source page      L<n>  a product listing (price/stock)
 *   R<n>  a customer review          Q<n>  a customer question
 *   STAT:<name>  a backend-computed statistic (e.g. STAT:min_price)
 * LLM schemas never use optional fields (strict JSON Schema); unknown = null.
 */
export const EVIDENCE_REF = /^(S|L|R|Q)\d+$|^STAT:[a-z_]+$/;

export const evidenceIds = z.array(z.string()).describe("Evidence references such as L1, R4, Q2, S1 or STAT:min_price");

export const claim = z.object({
  text: z.string(),
  evidence: evidenceIds,
});
export type Claim = z.infer<typeof claim>;

export const rankedClaim = z.object({
  title: z.string(),
  detail: z.string(),
  evidence: evidenceIds,
});
export type RankedClaim = z.infer<typeof rankedClaim>;

export const ASPECT_CATEGORIES = [
  "product_quality",
  "performance",
  "durability",
  "ease_of_use",
  "design",
  "price_performance",
  "battery_power",
  "customer_support",
  "delivery_experience",
  "installation_setup",
  "reliability",
  "other",
] as const;
export const aspectCategory = z.enum(ASPECT_CATEGORIES);
export type AspectCategory = z.infer<typeof aspectCategory>;

export const sentiment = z.enum(["positive", "negative", "neutral", "mixed"]);
export type Sentiment = z.infer<typeof sentiment>;
