import { env } from "../config/env";
import { productProfilePrompt } from "../prompts/product.prompt";
import { fence } from "../prompts/shared.prompt";
import { productProfile, type ProductProfile } from "../schemas/product.schema";
import type { AgentContext, ResolvedProduct } from "../orchestrator/types";
import type { NormalizedListing } from "../services/normalizer.service";

/**
 * Product Intelligence. Builds the Product Profile and cross-checks each listing.
 * The model's same-product verdict never overrides deterministic evidence:
 * a deterministic "mismatch" stays a mismatch, and an LLM "no" downgrades a
 * deterministic "match" to "uncertain" (conflicting evidence).
 */
export interface ProductAnalysis {
  profile: ProductProfile | null;
  listingAdjustments: { ref: string; from: string; to: string; reason: string }[];
}

export async function runProductAgent(ctx: AgentContext, product: ResolvedProduct, listings: NormalizedListing[]): Promise<ProductAnalysis> {
  const payload = {
    referenceProduct: {
      sourceRef: "S1",
      title: product.title,
      brand: product.brand,
      model: product.model,
      variant: product.variant,
      category: product.category,
      gtin: product.gtin,
      mpn: product.mpn,
      sku: product.sku,
      description: product.description?.slice(0, 1_500) ?? null,
      specifications: product.specifications,
    },
    listings: listings.map((l) => ({
      ref: l.ref,
      sourceRef: l.sourceRef,
      type: l.listingType,
      store: l.sourceName,
      title: l.title,
      deterministicVariantCheck: l.variantMatchStatus,
    })),
  };
  const prompt = productProfilePrompt(fence("product_data", JSON.stringify(payload, null, 1)), ctx.language);
  const { data } = await ctx.llm.generateJson({
    agentName: "product_intelligence",
    model: env.WIRO_MODEL_PRODUCT,
    system: prompt.system,
    user: prompt.user,
    schema: productProfile,
    schemaName: "product_profile",
    onUsage: (u) => ctx.usage.llm(u),
  });

  const adjustments: ProductAnalysis["listingAdjustments"] = [];
  for (const a of data.listingAssessments) {
    const l = listings.find((x) => x.ref === a.listingRef);
    if (!l || l.listingType !== "same_product" || l.sourceRef === "S1") continue;
    if (l.variantMatchStatus === "match" && a.sameProduct === "no") {
      adjustments.push({ ref: l.ref, from: "match", to: "uncertain", reason: `Product Intelligence disagreed: ${a.reason}` });
      l.variantMatchStatus = "uncertain";
      l.variantMatchReason = `Deterministic match contradicted by product analysis: ${a.reason}`;
    }
  }
  return { profile: data, listingAdjustments: adjustments };
}
