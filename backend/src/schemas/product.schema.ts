import { z } from "zod";
import { claim, evidenceIds } from "./common.schema";

/** Resolver fallback: Wiro reads untrusted page text and returns verbatim-grounded identity. */
export const identityExtraction = z.object({
  isProductPage: z.boolean(),
  brand: z.string().nullable(),
  model: z.string().nullable(),
  variant: z.string().nullable().describe("e.g. storage / color / size; null if not stated"),
  category: z.string().nullable(),
  title: z.string().nullable(),
  priceText: z.string().nullable().describe("Price exactly as written on the page, or null"),
  stockText: z.string().nullable().describe("Stock/availability phrase exactly as written, or null"),
  keySpecifications: z.array(z.object({ name: z.string(), value: z.string() })),
});
export type IdentityExtraction = z.infer<typeof identityExtraction>;

/** Listing fallback for pages without structured data: verbatim quotes only. */
export const listingExtraction = z.object({
  isProductPage: z.boolean(),
  title: z.string().nullable(),
  priceText: z.string().nullable(),
  stockText: z.string().nullable(),
  reviews: z.array(z.string()).describe("Customer review texts copied verbatim from the page (no names)"),
  questions: z.array(z.object({ question: z.string(), answer: z.string().nullable() })),
});
export type ListingExtraction = z.infer<typeof listingExtraction>;

/** Product Intelligence agent output (Product Profile JSON). */
export const productProfile = z.object({
  brand: z.string().nullable(),
  model: z.string().nullable(),
  variant: z.string().nullable(),
  category: z.string().nullable(),
  summary: claim,
  keySpecifications: z.array(z.object({ name: z.string(), value: z.string(), evidence: evidenceIds })),
  differentiators: z.array(claim),
  missingInformation: z.array(z.string()),
  listingAssessments: z.array(
    z.object({
      listingRef: z.string(),
      sameProduct: z.enum(["yes", "no", "uncertain"]),
      reason: z.string(),
    }),
  ),
});
export type ProductProfile = z.infer<typeof productProfile>;

/** Source Planner outputs. */
export const researchPlan = z.object({
  searchQueries: z.array(z.string()).describe("1-3 web search queries to find the SAME product at other stores"),
  competitorQueries: z.array(z.string()).describe("0-2 queries to find direct competitor products"),
});
export type ResearchPlan = z.infer<typeof researchPlan>;

export const sourceClassification = z.object({
  candidates: z.array(
    z.object({
      candidateId: z.string(),
      classification: z.enum(["same_product_listing", "competitor_listing", "irrelevant"]),
      reason: z.string(),
    }),
  ),
});
export type SourceClassification = z.infer<typeof sourceClassification>;
