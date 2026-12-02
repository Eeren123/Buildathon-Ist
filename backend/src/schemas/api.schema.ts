import { extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import { ASPECT_CATEGORIES } from "./common.schema";

extendZodWithOpenApi(z);

/** Public request/response contracts (single source for validation + OpenAPI). */

export const createAnalysisRequest = z
  .object({
    role: z
      .literal("seller")
      .default("seller")
      .openapi({ description: "Optional. Only seller analyses are supported (sales kit + media); defaults to seller." }),
    productUrl: z.string().url().max(2048).openapi({ example: "https://www.example-store.com/product/acme-phone-x12-128gb" }),
    language: z.enum(["tr", "en"]).default("tr").openapi({ description: "Language of generated text (default tr)" }),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional()
      .openapi({ description: "Preferred ISO-4217 currency for price statistics. Prices are never converted between currencies.", example: "TRY" }),
  })
  .strict()
  .openapi("CreateAnalysisRequest");
export type CreateAnalysisRequest = z.infer<typeof createAnalysisRequest>;

export const analysisStatus = z
  .enum([
    "queued",
    "validating",
    "identifying_product",
    "planning_research",
    "collecting_data",
    "normalizing_data",
    "analyzing_product",
    "analyzing_customer",
    "analyzing_market",
    "generating_decision",
    "validating_results",
    "generating_media",
    "generating_report",
    "completed",
    "partial",
    "failed",
  ])
  .openapi("AnalysisStatus");

export const createAnalysisResponse = z
  .object({
    analysisId: z.string().uuid(),
    status: analysisStatus,
    eventsUrl: z.string(),
    resultUrl: z.string(),
  })
  .openapi("CreateAnalysisResponse");

export const errorResponse = z
  .object({
    error: z.object({
      code: z.string().openapi({ example: "VALIDATION_ERROR" }),
      message: z.string(),
      requestId: z.string().optional(),
      details: z.unknown().optional(),
    }),
  })
  .openapi("ErrorResponse");

const evidence = z.array(z.string()).openapi({ description: "Evidence ids: S<n> source, L<n> listing, R<n> review, Q<n> question, STAT:<name>" });
const validationStatus = z.enum(["grounded", "unverified"]).optional();
const claim = z.object({ text: z.string(), evidence, validationStatus }).openapi("Claim");
const ranked = z.object({ title: z.string(), detail: z.string(), evidence, validationStatus }).openapi("RankedClaim");
const feature = z
  .object({ feature: z.string(), category: z.enum(ASPECT_CATEGORIES), polarity: z.enum(["positive", "negative"]), mentions: z.number().int(), evidence })
  .openapi("FeatureAggregate");
const priceStats = z
  .object({
    currency: z.string(),
    count: z.number().int(),
    min: z.number(),
    max: z.number(),
    average: z.number(),
    median: z.number(),
    spreadPercent: z.number(),
    minRefs: z.array(z.string()),
    maxRefs: z.array(z.string()),
  })
  .openapi("PriceStatistics");

export const analysisResult = z
  .object({
    analysisId: z.string().uuid(),
    role: z.literal("seller"),
    status: analysisStatus,
    progress: z.number().int().min(0).max(100),
    stages: z.record(z.string(), z.enum(["pending", "running", "done", "failed", "skipped"])),
    productUrl: z.string(),
    language: z.string(),
    currency: z.string().nullable(),
    createdAt: z.string(),
    startedAt: z.string().nullable(),
    completedAt: z.string().nullable(),
    product: z
      .object({
        brand: z.string().nullable(),
        model: z.string().nullable(),
        variant: z.string().nullable(),
        category: z.string().nullable(),
        title: z.string().nullable(),
        imageUrl: z.string().nullable(),
        specifications: z.record(z.string(), z.string()),
        identificationConfidence: z.number().nullable().openapi({ description: "Heuristic 0..1, not a calibrated probability" }),
        identificationMethod: z.string().nullable(),
        missingFields: z.array(z.string()),
        profile: z
          .object({
            summary: claim,
            keySpecifications: z.array(z.object({ name: z.string(), value: z.string(), evidence })),
            differentiators: z.array(claim),
            missingInformation: z.array(z.string()),
          })
          .passthrough()
          .nullable(),
      })
      .nullable(),
    sources: z.array(
      z.object({
        ref: z.string(),
        name: z.string(),
        url: z.string(),
        type: z.enum(["origin", "same_product", "competitor"]),
        status: z.enum(["fetched", "failed", "rejected"]),
        capturedAt: z.string().nullable(),
        failureReason: z.string().nullable(),
      }),
    ),
    evidenceSources: z
      .record(z.string(), z.string())
      .openapi({ description: "Maps review (R<n>) and question (Q<n>) evidence ids to the source ref (S<n>) they came from.", example: { R4: "S2", Q1: "S3" } }),
    listings: z.array(
      z.object({
        ref: z.string(),
        sourceRef: z.string(),
        store: z.string(),
        url: z.string(),
        title: z.string().nullable(),
        price: z.number().nullable(),
        currency: z.string().nullable(),
        stockStatus: z.enum(["in_stock", "out_of_stock", "limited", "preorder", "unknown"]),
        listingType: z.enum(["same_product", "competitor"]),
        variantMatchStatus: z.enum(["match", "mismatch", "uncertain", "not_applicable"]),
        variantMatchReason: z.string().nullable(),
        extraction: z.string(),
        capturedAt: z.string(),
      }),
    ),
    marketAnalysis: z
      .object({
        priceStatistics: priceStats.nullable(),
        currency: z.string().nullable(),
        referenceListingRef: z.string().nullable(),
        referencePrice: z.number().nullable(),
        referencePosition: z.object({ percentile: z.number(), label: z.string() }).nullable(),
        referenceVsAveragePercent: z.number().nullable(),
        bestPriceListingRefs: z.array(z.string()),
        comparedListingRefs: z.array(z.string()),
        excludedListings: z.array(z.object({ ref: z.string(), reason: z.string() })),
        stock: z.object({ inStock: z.number(), outOfStock: z.number(), limited: z.number(), preorder: z.number(), unknown: z.number() }),
        competitorPrices: z.array(z.object({ ref: z.string(), title: z.string().nullable(), price: z.number().nullable(), currency: z.string().nullable(), stockStatus: z.string(), source: z.string() })),
        commentary: z
          .object({
            pricePositionSummary: claim,
            priceInsights: z.array(claim),
            stockInsights: z.array(claim),
            discountsObserved: z.array(claim),
            competitorAdvantages: z.array(z.object({ competitorRef: z.string(), advantage: z.string(), evidence })),
            marketOpportunities: z.array(claim),
          })
          .nullable(),
        notes: z.array(z.string()),
      })
      .nullable(),
    customerInsights: z
      .object({
        reviewCount: z.number().int(),
        questionCount: z.number().int(),
        sentimentDistribution: z.object({ positive: z.number(), negative: z.number(), neutral: z.number(), mixed: z.number() }),
        topLiked: z.array(feature),
        topComplaints: z.array(feature),
        recurringProblems: z.array(feature),
        likedRanked: z.array(feature).openapi({ description: "Up to 8 praised features ranked by number of distinct reviews (chart data)" }),
        complaintsRanked: z.array(feature).openapi({ description: "Up to 8 complaints ranked by number of distinct reviews (chart data)" }),
        aspectBreakdown: z
          .array(z.object({ category: z.enum(ASPECT_CATEGORIES), positive: z.number().int(), negative: z.number().int(), neutral: z.number().int() }))
          .openapi({ description: "Aspect mentions per category and polarity, most-mentioned first (chart data)" }),
        ratingDistribution: z.object({ "1": z.number().int(), "2": z.number().int(), "3": z.number().int(), "4": z.number().int(), "5": z.number().int() }),
        averageRating: z.number().nullable().openapi({ description: "Mean star rating of collected reviews that carry a rating" }),
        reviewsBySource: z.record(z.string(), z.number().int()).openapi({ description: "Collected review count per source ref (S<n>)" }),
        bySource: z
          .array(
            z.object({
              sourceRef: z.string(),
              store: z.string(),
              reviewCount: z.number().int(),
              ratedCount: z.number().int(),
              averageRating: z.number().nullable(),
              sentimentDistribution: z.object({ positive: z.number(), negative: z.number(), neutral: z.number(), mixed: z.number() }),
              topLiked: z.array(z.object({ feature: z.string(), mentions: z.number().int() })),
              topComplaints: z.array(z.object({ feature: z.string(), mentions: z.number().int() })),
              storeTotalRatings: z.number().int().nullable().openapi({ description: "All ratings the store shows for this product (not only the analyzed texts)" }),
              storeAverageRating: z.number().nullable(),
              storeStarCounts: z.object({ "1": z.number().int(), "2": z.number().int(), "3": z.number().int(), "4": z.number().int(), "5": z.number().int() }).nullable(),
            }),
          )
          .openapi({ description: "Per-marketplace customer voice (backend counts), most reviews first" }),
        reviews: z
          .array(
            z.object({
              ref: z.string(),
              sourceRef: z.string(),
              store: z.string(),
              url: z.string(),
              rating: z.number().nullable(),
              sentiment: z.enum(["positive", "negative", "neutral", "mixed"]).nullable(),
              text: z.string(),
            }),
          )
          .openapi({ description: "Collected reviews with the marketplace each came from. Anonymized text only — no reviewer names or profiles." }),
        synthesis: z
          .object({
            likedFeatures: z.array(ranked),
            complaints: z.array(ranked),
            recurringProblems: z.array(ranked),
            purchaseBarriers: z.array(ranked),
            preSaleQuestions: z.array(ranked),
            customerExpectations: z.array(claim),
            storeComparison: z.array(claim).optional(),
            overallSummary: claim.optional(),
          })
          .nullable(),
        notes: z.array(z.string()),
      })
      .nullable(),
    decision: z
      .record(z.string(), z.unknown())
      .nullable()
      .openapi({
        description:
          "SellerDecision (marketPosition, competitorAnalysis, customerInsights, purchaseBarriers, salesOpportunities, recommendedTitle, recommendedDescription, faqAnswers, imagePrompt, videoPrompt, commercialRecommendations, contentStrategy, copyValidation). Every claim has evidence[] and validationStatus.",
      }),
    media: z.array(
      z.object({
        id: z.string(),
        mediaType: z.enum(["image", "video"]),
        status: z.enum(["pending", "in_queue", "in_progress", "completed", "failed", "reused"]),
        model: z.string(),
        mediaUrl: z.string().nullable(),
        providerUrl: z.string().nullable().openapi({ description: "Public file URL at the media provider (fal)" }),
        thumbnailUrl: z.string().nullable(),
        durationSeconds: z.number().nullable(),
        fidelityFlag: z.enum(["consistent", "review_required", "not_checked"]).nullable(),
        costUsd: z.number().nullable(),
        costSource: z.enum(["reported", "estimated", "unknown"]),
        error: z.string().nullable(),
      }),
    ),
    report: z.object({ available: z.boolean(), pdfUrl: z.string().nullable(), htmlUrl: z.string().nullable(), generatedAt: z.string().nullable() }),
    validation: z
      .object({ totalClaims: z.number(), groundedClaims: z.number(), unverifiedClaims: z.number(), groundedRatio: z.number(), invalidRefs: z.array(z.string()) })
      .passthrough()
      .nullable(),
    confidence: z.object({ score: z.number(), components: z.record(z.string(), z.number()), note: z.string() }).nullable(),
    warnings: z.array(z.object({ code: z.string(), message: z.string() })),
    error: z.object({ code: z.string(), message: z.string() }).nullable(),
    metrics: z.object({ totalCostUsd: z.number().nullable(), totalDurationMs: z.number().nullable(), metricsUrl: z.string() }),
  })
  .openapi("AnalysisResult");

export const progressEvent = z
  .object({
    analysisId: z.string(),
    status: analysisStatus,
    stage: z.string().optional(),
    stageState: z.enum(["pending", "running", "done", "failed", "skipped"]).optional(),
    progress: z.number(),
    message: z.string().optional(),
    warning: z.object({ code: z.string(), message: z.string() }).optional(),
    at: z.string(),
  })
  .openapi("ProgressEvent");

const usageCost = z.object({ usd: z.number().nullable(), source: z.enum(["reported", "estimated", "unknown"]) });
export const metricsResponse = z
  .object({
    analysisId: z.string(),
    role: z.literal("seller"),
    status: analysisStatus,
    totalDurationMs: z.number().nullable(),
    cost: z.object({
      wiroUsd: z.number(),
      scrapeUsd: z.number(),
      falUsd: z.number(),
      infrastructureUsd: z.number(),
      totalUsd: z.number(),
      scrapeCredits: z.number(),
      hasEstimates: z.boolean(),
      hasUnknown: z.boolean(),
      byAgent: z.record(z.string(), z.object({ calls: z.number(), failedCalls: z.number(), inputTokens: z.number(), outputTokens: z.number(), reasoningTokens: z.number(), costUsd: z.number(), latencyMs: z.number(), models: z.array(z.string()) })),
    }),
    llmCalls: z.array(
      z.object({ agent: z.string(), model: z.string(), inputTokens: z.number(), outputTokens: z.number(), reasoningTokens: z.number(), cost: usageCost, latencyMs: z.number(), status: z.string(), at: z.string() }),
    ),
    scrapeRequests: z.array(
      z.object({ url: z.string(), method: z.string(), httpStatus: z.number().nullable(), credits: z.number().nullable(), cost: usageCost, latencyMs: z.number(), status: z.string(), at: z.string() }),
    ),
    mediaGenerations: z.array(
      z.object({ type: z.string(), model: z.string(), requestId: z.string().nullable(), status: z.string(), durationSeconds: z.number().nullable(), width: z.number().nullable(), height: z.number().nullable(), cost: usageCost }),
    ),
    roleCostSummary: z.object({ role: z.string(), analyses: z.number(), totalUsd: z.number(), averageUsd: z.number() }).openapi({ description: "Aggregate over this user's finished analyses of the same role" }),
  })
  .openapi("AnalysisMetrics");

export const healthResponse = z
  .object({
    status: z.enum(["ok", "degraded"]),
    checks: z.object({ database: z.enum(["ok", "error"]), redis: z.enum(["ok", "error"]) }),
    integrations: z.object({ wiro: z.boolean(), scrapedo: z.boolean(), fal: z.boolean(), objectStorage: z.enum(["s3", "local"]) }).openapi({ description: "true = API key configured (not a live call)" }),
    version: z.string(),
  })
  .openapi("Health");
