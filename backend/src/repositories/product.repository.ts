import type { PrismaClient } from "../../generated/prisma/client";
import type { CustomerAnalysis } from "../agents/customer.agent";
import type { CollectedData, ResolvedProduct } from "../orchestrator/types";
import { productFingerprint } from "../services/normalizer.service";

/** Persists products, sources, listings, reviews, questions and insights. */
export class ProductRepository {
  constructor(private readonly db: PrismaClient) {}

  async upsertProduct(p: ResolvedProduct): Promise<string> {
    const fingerprint = productFingerprint(p);
    const data = {
      brand: p.brand,
      model: p.model,
      category: p.category,
      variant: p.variant,
      title: p.title,
      imageUrl: p.imageUrl,
      specifications: p.specifications,
    };
    const row = await this.db.product.upsert({ where: { fingerprint }, create: { fingerprint, ...data }, update: data });
    return row.id;
  }

  /** Idempotent: safe to call again when a job is retried. Returns source ref → id. */
  async saveCollected(analysisId: string, productId: string, data: CollectedData): Promise<Map<string, string>> {
    const ids = new Map<string, string>();
    for (const s of data.sources) {
      const row = await this.db.source.upsert({
        where: { analysisId_ref: { analysisId, ref: s.ref } },
        create: {
          analysisId,
          ref: s.ref,
          sourceName: s.name,
          sourceUrl: s.url,
          resolvedUrl: s.resolvedUrl,
          sourceType: s.type,
          capturedAt: s.capturedAt ? new Date(s.capturedAt) : null,
          status: s.status,
          failureReason: s.failureReason,
          contentHash: s.contentHash,
        },
        update: { status: s.status, failureReason: s.failureReason, capturedAt: s.capturedAt ? new Date(s.capturedAt) : null, contentHash: s.contentHash },
      });
      ids.set(s.ref, row.id);
      await this.db.scrapeUsage.updateMany({ where: { analysisId, sourceId: null, requestUrl: s.url }, data: { sourceId: row.id } });
    }
    await this.db.productListing.deleteMany({ where: { analysisId } });
    if (data.listings.length) {
      await this.db.productListing.createMany({
        data: data.listings.map((l) => ({
          analysisId,
          productId: l.listingType === "same_product" ? productId : null,
          sourceId: ids.get(l.sourceRef)!,
          ref: l.ref,
          title: l.title,
          price: l.price,
          currency: l.currency,
          stockStatus: l.stockStatus,
          listingType: l.listingType,
          variantMatchStatus: l.variantMatchStatus,
          variantMatchReason: l.variantMatchReason,
          extraction: l.extraction,
          rating: l.rating,
          ratingCount: l.ratingCount,
          capturedAt: new Date(l.capturedAt),
        })),
      });
    }
    if (data.reviews.length) {
      await this.db.review.createMany({
        skipDuplicates: true,
        data: data.reviews.map((r) => ({
          sourceId: ids.get(r.sourceRef)!,
          ref: r.ref,
          anonymizedReviewText: r.text,
          rating: r.rating,
          textHash: r.hash,
          aspectCategory: [],
          evidenceReference: `${r.sourceRef}/${r.ref}`,
        })),
      });
    }
    if (data.questions.length) {
      await this.db.productQuestion.createMany({
        skipDuplicates: true,
        data: data.questions.map((q) => ({ analysisId, sourceId: ids.get(q.sourceRef)!, ref: q.ref, question: q.question, answer: q.answer, textHash: q.hash })),
      });
    }
    return ids;
  }

  async updateListingMatches(analysisId: string, listings: CollectedData["listings"]): Promise<void> {
    for (const l of listings) {
      await this.db.productListing.updateMany({
        where: { analysisId, ref: l.ref },
        data: { variantMatchStatus: l.variantMatchStatus, variantMatchReason: l.variantMatchReason },
      });
    }
  }

  async saveReviewLabels(analysisId: string, labels: CustomerAnalysis["labels"]): Promise<void> {
    for (const l of labels) {
      await this.db.review.updateMany({
        where: { ref: l.ref, source: { analysisId } },
        data: { sentiment: l.sentiment, aspectCategory: [...new Set(l.aspects.map((a) => a.category))] },
      });
    }
  }

  async replaceInsights(
    analysisId: string,
    agentName: string,
    rows: { insightType: string; finding: string; evidenceIds: string[]; validationStatus: string; confidenceScore?: number | null }[],
  ): Promise<void> {
    await this.db.insight.deleteMany({ where: { analysisId, agentName } });
    if (rows.length) await this.db.insight.createMany({ data: rows.map((r) => ({ analysisId, agentName, ...r, confidenceScore: r.confidenceScore ?? null })) });
  }
}
