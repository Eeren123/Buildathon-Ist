import type { PrismaClient } from "../../generated/prisma/client";
import type { CustomerAggregates, FeatureAggregate, SourceVoice } from "../agents/customer.agent";
import type { MarketStats } from "../agents/market.agent";
import type { CustomerSynthesis } from "../schemas/customer.schema";
import type { MarketCommentary } from "../schemas/market.schema";
import type { ProductProfile } from "../schemas/product.schema";
import type { GroundingReport } from "./validation.service";

/**
 * Builds the stable frontend contract (GET /api/v1/analyses/:id) from persisted state.
 * Partial results are always returned: every section is null until its stage completes.
 */

export interface AnalysisView {
  analysisId: string;
  role: "seller";
  status: string;
  progress: number;
  stages: Record<string, string>;
  productUrl: string;
  language: string;
  currency: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  product: {
    brand: string | null;
    model: string | null;
    variant: string | null;
    category: string | null;
    title: string | null;
    imageUrl: string | null;
    specifications: Record<string, string>;
    identificationConfidence: number | null;
    identificationMethod: string | null;
    missingFields: string[];
    profile: ProductProfile | null;
  } | null;
  sources: { ref: string; name: string; url: string; type: string; status: string; capturedAt: string | null; failureReason: string | null }[];
  /** Review/question evidence id → the source page it came from (e.g. {"R4":"S2","Q1":"S3"}). No review text or author data. */
  evidenceSources: Record<string, string>;
  listings: {
    ref: string;
    sourceRef: string;
    store: string;
    url: string;
    title: string | null;
    price: number | null;
    currency: string | null;
    stockStatus: string;
    listingType: string;
    variantMatchStatus: string;
    variantMatchReason: string | null;
    extraction: string;
    capturedAt: string;
  }[];
  marketAnalysis: {
    priceStatistics: MarketStats["stats"];
    currency: string | null;
    referenceListingRef: string | null;
    referencePrice: number | null;
    referencePosition: MarketStats["referencePosition"];
    referenceVsAveragePercent: number | null;
    bestPriceListingRefs: string[];
    comparedListingRefs: string[];
    excludedListings: MarketStats["excludedListings"];
    stock: MarketStats["stock"];
    competitorPrices: MarketStats["competitorPrices"];
    commentary: MarketCommentary | null;
    notes: string[];
  } | null;
  customerInsights: {
    reviewCount: number;
    questionCount: number;
    sentimentDistribution: CustomerAggregates["sentimentDistribution"];
    topLiked: FeatureAggregate[];
    topComplaints: FeatureAggregate[];
    recurringProblems: FeatureAggregate[];
    /** Chart data (all counts computed by the backend). */
    likedRanked: FeatureAggregate[];
    complaintsRanked: FeatureAggregate[];
    aspectBreakdown: { category: string; positive: number; negative: number; neutral: number }[];
    ratingDistribution: Record<"1" | "2" | "3" | "4" | "5", number>;
    averageRating: number | null;
    reviewsBySource: Record<string, number>;
    bySource: SourceVoice[];
    reviews: { ref: string; sourceRef: string; store: string; url: string; rating: number | null; sentiment: string | null; text: string }[];
    synthesis: CustomerSynthesis | null;
    notes: string[];
  } | null;
  decision: Record<string, unknown> | null;
  media: {
    id: string;
    mediaType: string;
    status: string;
    model: string;
    mediaUrl: string | null;
    /** Public file URL at the media provider (fal), usable outside this server (e.g. in the PDF). */
    providerUrl: string | null;
    thumbnailUrl: string | null;
    durationSeconds: number | null;
    fidelityFlag: string | null;
    costUsd: number | null;
    costSource: string;
    error: string | null;
  }[];
  report: { available: boolean; pdfUrl: string | null; htmlUrl: string | null; generatedAt: string | null };
  validation: GroundingReport | null;
  confidence: { score: number; components: Record<string, number>; note: string } | null;
  warnings: { code: string; message: string }[];
  error: { code: string; message: string } | null;
  metrics: { totalCostUsd: number | null; totalDurationMs: number | null; metricsUrl: string };
}

export async function buildAnalysisView(db: PrismaClient, id: string): Promise<AnalysisView | null> {
  const job = await db.analysisJob.findUnique({
    where: { id },
    include: { sources: true, listings: { include: { source: true } }, mediaAssets: true, reports: true },
  });
  if (!job) return null;
  const cp = (job.checkpoints ?? {}) as Record<string, unknown>;
  const collected = cp.collected as
    | { product?: Record<string, unknown>; reviews?: { ref: string; sourceRef: string; rating: number | null; text: string }[]; questions?: { ref: string; sourceRef: string }[] }
    | undefined;
  const resolved = collected?.product;
  const evidenceSources: Record<string, string> = {};
  for (const r of [...(collected?.reviews ?? []), ...(collected?.questions ?? [])]) evidenceSources[r.ref] = r.sourceRef;
  const ratingDistribution = { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0 } as Record<"1" | "2" | "3" | "4" | "5", number>;
  const reviewsBySource: Record<string, number> = {};
  const ratings: number[] = [];
  for (const r of collected?.reviews ?? []) {
    reviewsBySource[r.sourceRef] = (reviewsBySource[r.sourceRef] ?? 0) + 1;
    if (typeof r.rating === "number" && r.rating >= 1 && r.rating <= 5) {
      ratings.push(r.rating);
      const star = String(Math.round(r.rating)) as keyof typeof ratingDistribution;
      ratingDistribution[star] += 1;
    }
  }
  const averageRating = ratings.length ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 100) / 100 : null;
  const market = job.resultMarket as { stats: MarketStats; commentary: MarketCommentary | null; notes: string[] } | null;
  const customer = job.resultCustomer as { aggregates: CustomerAggregates; synthesis: CustomerSynthesis | null; notes: string[] } | null;
  const pdf = job.reports.find((r) => r.format === "pdf");
  const html = job.reports.find((r) => r.format === "html");
  const byRef = (a: { ref: string }, b: { ref: string }) => Number(a.ref.slice(1)) - Number(b.ref.slice(1));

  return {
    analysisId: job.id,
    role: "seller",
    status: job.status,
    progress: job.progress,
    stages: job.stages as Record<string, string>,
    productUrl: job.productUrl,
    language: job.language,
    currency: job.currency,
    createdAt: job.createdAt.toISOString(),
    startedAt: job.startedAt?.toISOString() ?? null,
    completedAt: job.completedAt?.toISOString() ?? null,
    product: resolved
      ? {
          brand: (resolved.brand as string) ?? null,
          model: (resolved.model as string) ?? null,
          variant: (resolved.variant as string) ?? null,
          category: (resolved.category as string) ?? null,
          title: (resolved.title as string) ?? null,
          imageUrl: (resolved.imageUrl as string) ?? null,
          specifications: (resolved.specifications as Record<string, string>) ?? {},
          identificationConfidence: (resolved.identificationConfidence as number) ?? null,
          identificationMethod: (resolved.identificationMethod as string) ?? null,
          missingFields: (resolved.missingFields as string[]) ?? [],
          profile: (job.resultProduct as ProductProfile | null) ?? null,
        }
      : null,
    sources: [...job.sources].sort(byRef).map((s) => ({
      ref: s.ref,
      name: s.sourceName,
      url: s.resolvedUrl ?? s.sourceUrl,
      type: s.sourceType,
      status: s.status,
      capturedAt: s.capturedAt?.toISOString() ?? null,
      failureReason: s.failureReason,
    })),
    evidenceSources,
    listings: [...job.listings].sort(byRef).map((l) => ({
      ref: l.ref,
      sourceRef: l.source.ref,
      store: l.source.sourceName,
      url: l.source.resolvedUrl ?? l.source.sourceUrl,
      title: l.title,
      price: l.price === null ? null : Number(l.price),
      currency: l.currency,
      stockStatus: l.stockStatus,
      listingType: l.listingType,
      variantMatchStatus: l.variantMatchStatus,
      variantMatchReason: l.variantMatchReason,
      extraction: l.extraction,
      capturedAt: l.capturedAt.toISOString(),
    })),
    marketAnalysis: market
      ? {
          priceStatistics: market.stats.stats,
          currency: market.stats.currency,
          referenceListingRef: market.stats.referenceListingRef,
          referencePrice: market.stats.referencePrice,
          referencePosition: market.stats.referencePosition,
          referenceVsAveragePercent: market.stats.referenceVsAveragePercent,
          bestPriceListingRefs: market.stats.bestPriceListingRefs,
          comparedListingRefs: market.stats.comparedListingRefs,
          excludedListings: market.stats.excludedListings,
          stock: market.stats.stock,
          competitorPrices: market.stats.competitorPrices,
          commentary: market.commentary,
          notes: market.notes,
        }
      : null,
    customerInsights: customer
      ? {
          reviewCount: customer.aggregates.reviewCount,
          questionCount: customer.aggregates.questionCount,
          sentimentDistribution: customer.aggregates.sentimentDistribution,
          topLiked: customer.aggregates.topLiked,
          topComplaints: customer.aggregates.topComplaints,
          recurringProblems: customer.aggregates.recurringProblems,
          likedRanked: (customer.aggregates.likedRanked ?? []).slice(0, 8),
          complaintsRanked: (customer.aggregates.complaintsRanked ?? []).slice(0, 8),
          aspectBreakdown: Object.entries(customer.aggregates.categoryCounts ?? {})
            .map(([category, c]) => ({ category, positive: c.positive, negative: c.negative, neutral: c.neutral }))
            .sort((a, b) => b.positive + b.negative + b.neutral - (a.positive + a.negative + a.neutral)),
          ratingDistribution,
          averageRating,
          reviewsBySource,
          bySource: customer.aggregates.bySource ?? [],
          reviews: (collected?.reviews ?? []).slice(0, 300).map((r) => {
            const src = job.sources.find((s) => s.ref === r.sourceRef);
            return {
              ref: r.ref,
              sourceRef: r.sourceRef,
              store: src?.sourceName ?? r.sourceRef,
              url: src ? (src.resolvedUrl ?? src.sourceUrl) : "",
              rating: typeof r.rating === "number" ? r.rating : null,
              sentiment: customer.aggregates.reviewSentiment?.[r.ref] ?? null,
              text: r.text,
            };
          }),
          synthesis: customer.synthesis,
          notes: customer.notes,
        }
      : null,
    decision: (job.resultDecision as Record<string, unknown> | null) ?? null,
    media: job.mediaAssets
      .sort((a, b) => a.mediaType.localeCompare(b.mediaType))
      .map((m) => ({
        id: m.id,
        mediaType: m.mediaType,
        status: m.status,
        model: m.model,
        mediaUrl: m.mediaUrl,
        providerUrl: m.providerUrl && /^https:\/\//.test(m.providerUrl) ? m.providerUrl : null,
        thumbnailUrl: m.thumbnailUrl,
        durationSeconds: m.durationSeconds === null ? null : Number(m.durationSeconds),
        fidelityFlag: m.fidelityFlag,
        costUsd: m.costUsd === null ? null : Number(m.costUsd),
        costSource: m.costSource,
        error: m.status === "failed" || m.fidelityFlag === "review_required" ? m.errorMessage : null,
      })),
    report: {
      available: Boolean(pdf ?? html),
      pdfUrl: pdf ? `/api/v1/analyses/${job.id}/report` : null,
      htmlUrl: html ? `/api/v1/analyses/${job.id}/report?format=html` : null,
      generatedAt: (pdf ?? html)?.generatedAt.toISOString() ?? null,
    },
    validation: (job.validation as GroundingReport | null) ?? null,
    confidence: (job.confidence as AnalysisView["confidence"]) ?? null,
    warnings: (job.warnings as { code: string; message: string }[]) ?? [],
    error: job.errorCode ? { code: job.errorCode, message: job.errorMessage ?? "" } : null,
    metrics: {
      totalCostUsd: job.totalCostUsd === null ? null : Number(job.totalCostUsd),
      totalDurationMs: job.totalDurationMs,
      metricsUrl: `/api/v1/analyses/${job.id}/metrics`,
    },
  };
}
