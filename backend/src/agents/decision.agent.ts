import { env } from "../config/env";
import { buyerPrompt, sellerPrompt } from "../prompts/decision.prompt";
import { fence } from "../prompts/shared.prompt";
import { buyerDecision, type BuyerDecision } from "../schemas/buyer.schema";
import { sellerDecision, type SellerDecision } from "../schemas/seller.schema";
import type { AgentContext, CollectedData } from "../orchestrator/types";
import type { CustomerAnalysis } from "./customer.agent";
import type { MarketAnalysis } from "./market.agent";
import type { ProductAnalysis } from "./product.agent";

/**
 * Decision Agent. Runs only after product/customer/market analyses finished.
 * Buyer and Seller use different schemas and prompts and never share outputs.
 */
export type Decision = { role: "buyer"; buyer: BuyerDecision } | { role: "seller"; seller: SellerDecision };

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
        }
      : null,
    questions: data.questions.slice(0, 20).map((q) => ({ ref: q.ref, question: q.question, answer: q.answer })),
    sources: data.sources.filter((s) => s.status === "fetched").map((s) => ({ ref: s.ref, store: s.name, type: s.type })),
    knownGaps: [...(market?.notes ?? []), ...(customer?.notes ?? []), ...data.discoveryNotes],
  };
  return fence("analysis_results", JSON.stringify(payload, null, 1));
}

export async function runDecisionAgent(ctx: AgentContext, input: string): Promise<Decision> {
  if (ctx.role === "buyer") {
    const prompt = buyerPrompt(input, ctx.language);
    const { data } = await ctx.llm.generateJson({
      agentName: "decision_buyer",
      model: env.WIRO_MODEL_DECISION,
      system: prompt.system,
      user: prompt.user,
      schema: buyerDecision,
      schemaName: "buyer_decision",
      onUsage: (u) => ctx.usage.llm(u),
    });
    return { role: "buyer", buyer: data };
  }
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
  return { role: "seller", seller: data };
}
