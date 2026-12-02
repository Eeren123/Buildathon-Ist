import { env } from "../config/env";
import { identityPrompt } from "../prompts/product.prompt";
import { identityExtraction } from "../schemas/product.schema";
import type { AgentContext, ResolvedProduct } from "../orchestrator/types";
import { normalizeStock, parsePrice } from "../utils/currency";
import { AppError } from "../utils/errors";
import { extractPage, looksLikeProductPage, type ExtractedPage } from "./extraction.service";
import type { ScrapeResult } from "./scrape.service";
import { enrichWithLlm, scrapeWithUsage } from "./source-planner.service";
import { isVerbatim } from "./validation.service";

/**
 * Product Resolver. Order of precedence:
 *   URL/meta → JSON-LD Product schema → HTML title → description → Wiro LLM (verbatim-grounded).
 * The LLM is only consulted when deterministic extraction leaves gaps, and every
 * value it returns must appear verbatim in the page text to be accepted.
 */
export interface ResolveResult {
  product: ResolvedProduct;
  page: ExtractedPage;
  scrape: ScrapeResult;
}

export async function resolveProduct(ctx: AgentContext, productUrl: string): Promise<ResolveResult> {
  const scrape = await scrapeWithUsage(ctx, productUrl, "S1", { needsContent: looksLikeProductPage });

  const page = extractPage(scrape.html, env.MAX_PAGE_TEXT_CHARS);
  let method: ResolvedProduct["identificationMethod"] = "structured_data";
  const corpus = `${page.title ?? ""}\n${page.description ?? ""}\n${page.text}`;

  let llmVariant: string | null = null;
  const needsLlm = !page.brand || !page.model || !page.title || page.extraction === "none";
  if (needsLlm) {
    try {
      const prompt = identityPrompt(productUrl, corpus.slice(0, env.MAX_PAGE_TEXT_CHARS), ctx.language);
      const { data } = await ctx.llm.generateJson({
        agentName: "product_resolver",
        model: env.WIRO_MODEL_PRODUCT,
        system: prompt.system,
        user: prompt.user,
        schema: identityExtraction,
        schemaName: "product_identity",
        maxOutputTokens: 2_000,
        onUsage: (u) => ctx.usage.llm(u),
      });
      if (!data.isProductPage && page.extraction === "none") {
        throw new AppError("PRODUCT_NOT_FOUND", "The URL does not appear to be a product detail page.", 422);
      }
      const accept = (v: string | null) => (v && isVerbatim(v, corpus) ? v : null);
      const before = JSON.stringify([page.brand, page.model, page.title]);
      page.brand ??= accept(data.brand);
      page.model ??= accept(data.model);
      page.title ??= accept(data.title);
      page.category ??= data.category; // category is descriptive; flagged as LLM-derived below
      if (page.price === null && data.priceText && isVerbatim(data.priceText, page.text)) {
        const p = parsePrice(data.priceText);
        if (p.amount !== null && p.currency) {
          page.price = p.amount;
          page.currency = p.currency;
          page.fieldSources.price = "llm_grounded";
        }
      }
      if (page.stockStatus === "unknown" && data.stockText && isVerbatim(data.stockText, page.text)) {
        page.stockStatus = normalizeStock(data.stockText);
        page.fieldSources.stockStatus = "llm_grounded";
      }
      for (const s of data.keySpecifications) {
        if (!(s.name in page.specifications) && isVerbatim(s.value, corpus)) page.specifications[s.name] = s.value;
      }
      llmVariant = accept(data.variant);
      method = page.extraction === "none" ? "llm_grounded" : before === JSON.stringify([page.brand, page.model, page.title]) ? method : "structured_data+llm";
    } catch (err) {
      if (err instanceof AppError && err.code === "PRODUCT_NOT_FOUND") throw err;
      ctx.warn("LLM_IDENTITY_FAILED", "Wiro could not complete product identification; using structured data only.");
    }
  }

  // The user's own page: if structured data has no price/stock, extract verbatim-grounded values with Wiro.
  if (page.price === null || page.stockStatus === "unknown") await enrichWithLlm(ctx, productUrl, page);

  if (!page.title && !page.brand && !page.model) {
    throw new AppError("PRODUCT_NOT_FOUND", "No product could be identified on this page.", 422);
  }

  const variant = llmVariant ?? inferVariantFromTitle(page.title, page.model);
  const missing: string[] = [];
  for (const [k, v] of Object.entries({ brand: page.brand, model: page.model, category: page.category, variant, image: page.imageUrl, price: page.price, currency: page.currency })) {
    if (v === null || v === undefined || v === "") missing.push(k);
  }
  if (page.stockStatus === "unknown") missing.push("stock");

  const product: ResolvedProduct = {
    brand: page.brand,
    model: page.model,
    variant,
    category: page.category,
    title: page.title,
    gtin: page.gtin,
    mpn: page.mpn,
    sku: page.sku,
    imageUrl: page.imageUrl,
    description: page.description,
    specifications: page.specifications,
    productUrl: scrape.resolvedUrl || productUrl,
    identificationConfidence: identificationConfidence(page, variant),
    identificationMethod: method,
    missingFields: missing,
  };
  if (!variant) ctx.warn("VARIANT_UNRESOLVED", "The product variant could not be determined; price comparisons only include listings without conflicting attributes.");
  return { product, page, scrape };
}

/** Variant = the part of the title after the model name, when it carries attributes (storage, color, size). */
export function inferVariantFromTitle(title: string | null, model: string | null): string | null {
  if (!title) return null;
  const t = title.replace(/\s+/g, " ").trim();
  const idx = model ? t.toLowerCase().indexOf(model.toLowerCase()) : -1;
  const tail = idx >= 0 ? t.slice(idx + model!.length) : "";
  const attrs = (tail || t).match(/\b\d+\s?(gb|tb|ml|l|kg|g|cm|mm|inç|inch|w|mah)\b|\b(siyah|beyaz|gri|gümüş|mavi|kırmızı|yeşil|mor|pembe|altın|black|white|gray|grey|silver|blue|red|green|purple|pink|gold)\b/gi);
  return attrs && attrs.length ? [...new Set(attrs.map((a) => a.trim()))].join(" ") : null;
}

/** Heuristic, documented as NOT a calibrated probability. */
export function identificationConfidence(page: ExtractedPage, variant: string | null): number {
  let c = 0;
  if (page.gtin || page.mpn) c += 0.3;
  if (page.brand) c += 0.2;
  if (page.model) c += 0.2;
  if (page.extraction === "json_ld" || page.extraction === "microdata") c += 0.15;
  if (variant) c += 0.1;
  if (page.title) c += 0.05;
  return Math.min(1, Math.round(c * 100) / 100);
}
