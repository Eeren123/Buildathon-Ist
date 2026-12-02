import { env } from "../config/env";
import { sellerPrompt } from "../prompts/decision.prompt";
import { fence } from "../prompts/shared.prompt";
import { sellerDecision, type SellerDecision } from "../schemas/seller.schema";
import { marketingReview, type MarketingReview } from "../schemas/marketing.schema";
import { marketingPrompt } from "../prompts/marketing.prompt";
import type { AgentContext, CollectedData } from "../orchestrator/types";
import type { CustomerAnalysis } from "./customer.agent";
import type { MarketAnalysis } from "./market.agent";
import type { ProductAnalysis } from "./product.agent";

/**
 * Decision Agent (Sales Strategist). Runs only after product/customer/market analyses finished.
 */
export type Decision = { role: "seller"; seller: SellerDecision & { marketingReview?: MarketingReview | null } };

export function decisionInput(data: CollectedData, product: ProductAnalysis | null, customer: CustomerAnalysis | null, market: MarketAnalysis | null): string {
  const payload = {
    product: {
      title: data.product.title,
      brand: data.product.brand,
      model: data.product.model,
      variant: data.product.variant,
      category: data.product.category,
      specifications: data.product.specifications,
      missingFields: data.product.missingFields,
      profile: product?.profile ?? null,
    },
    listings: data.listings.map((l) => ({
      ref: l.ref,
      type: l.listingType,
      store: l.sourceName,
      title: l.title,
      price: l.price,
      currency: l.currency,
      stock: l.stockStatus,
      variantMatch: l.variantMatchStatus,
    })),
    marketStats: market?.stats.statRefs ?? null,
    bestPriceListingRefs: market?.stats.bestPriceListingRefs ?? [],
    marketCommentary: market?.commentary ?? null,
    customer: customer
      ? {
          reviewCount: customer.aggregates.reviewCount,
          sentimentDistribution: customer.aggregates.sentimentDistribution,
          topLiked: customer.aggregates.topLiked,
          topComplaints: customer.aggregates.topComplaints,
          recurringProblems: customer.aggregates.recurringProblems,
          synthesis: customer.synthesis,
          storeRatingTotals: (customer.aggregates.bySource ?? []).map((b) => ({
            store: b.store,
            sourceRef: b.sourceRef,
            ratingsOnStore: b.storeTotalRatings,
            averageRatingOnStore: b.storeAverageRating,
            starCounts: b.storeStarCounts,
            reviewTextsRead: b.reviewCount,
          })),
        }
      : null,
    questions: data.questions.slice(0, 20).map((q) => ({ ref: q.ref, question: q.question, answer: q.answer })),
    sources: data.sources.filter((s) => s.status === "fetched").map((s) => ({ ref: s.ref, store: s.name, type: s.type })),
    knownGaps: [...(market?.notes ?? []), ...(customer?.notes ?? []), ...data.discoveryNotes],
  };
  return fence("analysis_results", JSON.stringify(payload, null, 1));
}

/** Marketing agent runs next to the sales strategist; its failure never fails the Sales Kit. */
async function runMarketingAgent(ctx: AgentContext, input: string): Promise<MarketingReview | null> {
  try {
    const prompt = marketingPrompt(input, ctx.language);
    const { data } = await ctx.llm.generateJson({
      agentName: "marketing",
      model: env.WIRO_MODEL_DECISION,
      system: prompt.system,
      user: prompt.user,
      schema: marketingReview,
      schemaName: "marketing_review",
      onUsage: (u) => ctx.usage.llm(u),
    });
    return data;
  } catch {
    ctx.warn("MARKETING_REVIEW_FAILED", "The marketing agent could not produce a review; the rest of the Sales Kit is unaffected.");
    return null;
  }
}

export async function runDecisionAgent(ctx: AgentContext, input: string): Promise<Decision> {
  const [seller, marketing] = await Promise.all([runSellerAgent(ctx, input), runMarketingAgent(ctx, input)]);
  return { role: "seller", seller: { ...seller, marketingReview: marketing } };
}

async function runSellerAgent(ctx: AgentContext, input: string): Promise<SellerDecision> {
  const prompt = sellerPrompt(input, ctx.language);
  const { data } = await ctx.llm.generateJson({
    agentName: "decision_seller",
    model: env.WIRO_MODEL_DECISION,
    system: prompt.system,
    user: prompt.user,
    schema: sellerDecision,
    schemaName: "seller_decision",
    onUsage: (u) => ctx.usage.llm(u),
  });
  return data;
}
