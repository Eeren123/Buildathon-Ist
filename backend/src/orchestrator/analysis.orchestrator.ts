import type { Prisma, PrismaClient } from "../../generated/prisma/client";
import { runCustomerAgent, type CustomerAnalysis } from "../agents/customer.agent";
import { decisionInput, runDecisionAgent, type Decision } from "../agents/decision.agent";
import { computeMarketStats, runMarketAgent, type MarketAnalysis } from "../agents/market.agent";
import { runProductAgent, type ProductAnalysis } from "../agents/product.agent";
import { env } from "../config/env";
import { AnalysisRepository } from "../repositories/analysis.repository";
import { ProductRepository } from "../repositories/product.repository";
import { UsageRepository } from "../repositories/usage.repository";
import { buildAnalysisView } from "../services/analysis-view.service";
import { contentHash, type ExtractedPage } from "../services/extraction.service";
import { resolveProduct } from "../services/product.service";
import { renderPdf, renderReportHtml } from "../services/report.service";
import type { ScrapeClient } from "../services/scrape.service";
import { harvestReviews } from "../services/review-harvester.service";
import { buildDataset, collectSources, discoverSources, type CollectedPage, type DiscoveryResult } from "../services/source-planner.service";
import { getStorage } from "../services/storage.service";
import { confidenceScore, dropUnverifiedArrayItems, groundClaims, unsupportedNumbers, type GroundingReport } from "../services/validation.service";
import type { LlmClient } from "../services/wiro.service";
import { AppError, isRetryable, toErrorCode } from "../utils/errors";
import { logger } from "../utils/logger";
import { assertSafePublicUrl, parseList } from "../utils/url-guard";
import type { AgentContext, CollectedData, ResolvedProduct, Stage } from "./types";

export interface MediaJobRequest {
  analysisId: string;
  productImageUrl: string;
  productName: string;
  imagePrompt: string;
  videoPrompt: string;
}

export interface OrchestratorDeps {
  db: PrismaClient;
  llm: LlmClient;
  scraper: ScrapeClient;
  enqueueMedia: (req: MediaJobRequest) => Promise<void>;
  enqueueReport: (analysisId: string) => Promise<void>;
}

type StoredPage = Omit<ExtractedPage, "text">;

const asJson = (v: unknown) => v as Prisma.InputJsonValue;

/**
 * Analysis Orchestrator. Runs inside a BullMQ worker, never inside an HTTP request.
 * Each stage persists its output as a checkpoint so a retried job resumes without
 * paying again for completed external calls. Independent analyses run in parallel;
 * the Decision Agent waits for them. Media and reporting continue asynchronously.
 */
export class AnalysisOrchestrator {
  private readonly analyses: AnalysisRepository;
  private readonly products: ProductRepository;
  private readonly usage: UsageRepository;

  constructor(private readonly deps: OrchestratorDeps) {
    this.analyses = new AnalysisRepository(deps.db);
    this.products = new ProductRepository(deps.db);
    this.usage = new UsageRepository(deps.db);
  }

  private context(analysisId: string, role: "seller", language: string, sourceIds: Map<string, string>): AgentContext {
    return {
      analysisId,
      role,
      language,
      llm: this.deps.llm,
      scraper: this.deps.scraper,
      usage: this.usage.sink(analysisId, () => sourceIds),
      warn: (code, message) => {
        void this.analyses.addWarning(analysisId, code, message).catch(() => undefined);
      },
    };
  }

  /** Run (or resume) the main pipeline up to media/report hand-off. */
  async run(analysisId: string, opts: { finalAttempt: boolean; skipMedia?: boolean } = { finalAttempt: true }): Promise<void> {
    const job = await this.analyses.get(analysisId);
    if (!job) throw new AppError("NOT_FOUND", `Analysis ${analysisId} not found`, 404);
    if (["completed", "partial", "failed"].includes(job.status)) return; // idempotent re-delivery
    await this.analyses.markStarted(analysisId);
    const sourceIds = new Map<string, string>();
    const ctx = this.context(analysisId, "seller", job.language, sourceIds);
    const stages = job.stages as Record<string, string>;
    const done = (s: Stage) => stages[s] === "done" || stages[s] === "skipped" || stages[s] === "failed";

    try {
      // 1. validating -------------------------------------------------------
      if (!done("validating")) {
        await this.analyses.setStage(analysisId, "validating", "running");
        await assertSafePublicUrl(job.productUrl, { allowlist: parseList(env.URL_ALLOWLIST), denylist: parseList(env.URL_DENYLIST) });
        await this.analyses.setStage(analysisId, "validating", "done");
      }

      // 2. identifying_product ---------------------------------------------
      let resolved = await this.analyses.checkpoint<{ product: ResolvedProduct; page: StoredPage; capturedAt: string; resolvedUrl: string; method: string; hash: string }>(analysisId, "resolved");
      if (!resolved) {
        await this.analyses.setStage(analysisId, "identifying_product", "running");
        const r = await resolveProduct(ctx, job.productUrl);
        const { text: _text, ...page } = r.page;
        resolved = {
          product: r.product,
          page,
          capturedAt: r.scrape.capturedAt.toISOString(),
          resolvedUrl: r.scrape.resolvedUrl,
          method: r.scrape.method,
          hash: contentHash(r.scrape.html),
        };
        await this.analyses.saveCheckpoint(analysisId, "resolved", resolved);
        const productId = await this.products.upsertProduct(r.product);
        await this.analyses.update(analysisId, { product: { connect: { id: productId } } });
        await this.analyses.setStage(analysisId, "identifying_product", "done", r.product.title ?? undefined);
      }
      const product = resolved.product;

      // 2b. start image + video now (they take minutes) so they run in parallel with the analysis.
      // Prompts come from a fixed fidelity-preserving template, not from the later sales copy.
      const earlyMedia = await this.analyses.checkpoint<{ started: boolean }>(analysisId, "media_started");
      if (!opts.skipMedia && !earlyMedia && product.imageUrl) {
        const name = [product.brand, product.model, product.variant].filter(Boolean).join(" ") || product.title || "product";
        const where = product.category ? `a realistic everyday setting where a ${product.category} is used` : "a realistic everyday setting where it is used";
        await this.analyses.saveCheckpoint(analysisId, "media_started", { started: true });
        await this.analyses.setStage(analysisId, "generating_media", "running");
        await this.deps.enqueueMedia({
          analysisId,
          productImageUrl: product.imageUrl,
          productName: name,
          imagePrompt: `Photorealistic lifestyle photo of the ${name} placed in ${where}, soft natural light. Keep the product exactly as in the reference photo (same shape, color, materials, logos, proportions); do not add parts, text, accessories or features that are not in the photo.`,
          videoPrompt: `A 5-second clip with a gentle, slow camera move around the unchanged ${name} in this scene. The product must stay exactly as in the photo: no new objects attached to it, no text overlays, no transformations.`,
        });
      }

      // 3. planning_research -------------------------------------------------
      let discovery = await this.analyses.checkpoint<DiscoveryResult>(analysisId, "discovery");
      if (!discovery) {
        await this.analyses.setStage(analysisId, "planning_research", "running");
        try {
          discovery = await discoverSources(ctx, product);
          for (const n of discovery.notes) ctx.warn("DISCOVERY_NOTE", n);
          await this.analyses.setStage(analysisId, "planning_research", "done");
        } catch (err) {
          if (err instanceof AppError && err.code === "SERVICE_NOT_CONFIGURED") throw err;
          if (isRetryable(err) && !opts.finalAttempt) throw err;
          discovery = { queries: [], sources: [], notes: [`Source discovery failed (${toErrorCode(err)}).`] };
          ctx.warn("SOURCE_DISCOVERY_FAILED", "Alternative sources could not be discovered; analysis continues with the provided page only.");
          await this.analyses.setStage(analysisId, "planning_research", "failed");
        }
        await this.analyses.saveCheckpoint(analysisId, "discovery", discovery);
      }

      // 4. collecting_data ---------------------------------------------------
      let pages = await this.analyses.checkpoint<{ source: CollectedPage["source"]; page: StoredPage | null }[]>(analysisId, "pages");
      if (!pages) {
        await this.analyses.setStage(analysisId, "collecting_data", "running", `${discovery.sources.length} candidate sources`);
        const collected = await collectSources(ctx, discovery.sources, 2);
        pages = collected.map((c) => ({ source: c.source, page: c.page ? stripText(c.page) : null }));
        await this.analyses.saveCheckpoint(analysisId, "pages", pages);
        await this.analyses.setStage(analysisId, "collecting_data", "done");
      }

      // 5. normalizing_data --------------------------------------------------
      let data = await this.analyses.checkpoint<CollectedData>(analysisId, "collected");
      if (!data) {
        await this.analyses.setStage(analysisId, "normalizing_data", "running");
        const origin: CollectedPage = {
          source: {
            ref: "S1",
            url: job.productUrl,
            resolvedUrl: resolved.resolvedUrl,
            name: new URL(job.productUrl).hostname.replace(/^www\./, ""),
            type: "origin",
            status: "fetched",
            capturedAt: resolved.capturedAt,
            contentHash: resolved.hash,
            failureReason: null,
            scrapeMethod: resolved.method,
          },
          page: { ...resolved.page, text: "", reviews: [...resolved.page.reviews] },
        };
        const all = [origin, ...pages.map((p) => ({ source: p.source, page: p.page ? { ...p.page, text: "", reviews: [...p.page.reviews] } : null }))];
        // Pull each store's own review page (Trendyol /yorumlar, Hepsiburada -yorumlari, Amazon) so the
        // customer voice is built from several marketplaces, each review tagged with its source.
        const harvest = await harvestReviews(ctx, all);
        for (const h of harvest.filter((x) => x.status === "failed")) {
          ctx.warn("REVIEW_PAGE_FAILED", `Review page of ${h.store} could not be fetched; reviews on its product page were still used.`);
        }
        const ds = buildDataset({ product, pages: all });
        const storeSummaries = Object.fromEntries(harvest.filter((h) => h.summary).map((h) => [h.sourceRef, h.summary!]));
        data = { product, ...ds, searchQueries: discovery.queries, discoveryNotes: discovery.notes, storeSummaries };
        await this.analyses.saveCheckpoint(analysisId, "collected", data);
        await this.analyses.setStage(analysisId, "normalizing_data", "done");
      }
      const productId = (await this.analyses.get(analysisId))?.productId;
      const ids = await this.products.saveCollected(analysisId, productId ?? (await this.products.upsertProduct(product)), data);
      ids.forEach((v, k) => sourceIds.set(k, v));
      const sameSources = data.sources.filter((s) => s.status === "fetched" && s.type !== "competitor").length;
      if (sameSources < 2 && !(job.warnings as { code: string }[]).some((w) => w.code === "INSUFFICIENT_SOURCES")) {
        ctx.warn("INSUFFICIENT_SOURCES", `Live data was collected from ${sameSources} store(s) for this product; at least 2 are targeted. No data was fabricated for missing stores.`);
      }

      // 6. analyses: (product → market) ∥ customer ----------------------------
      const productName = [product.brand, product.model, product.variant].filter(Boolean).join(" ") || product.title || "product";
      const productP = this.stageOnce(analysisId, "analyzing_product", "product", () => runProductAgent(ctx, product, data!.listings));
      const marketP = productP.then(async (pa) => {
        if (pa?.listingAdjustments.length) await this.products.updateListingMatches(analysisId, data!.listings);
        return this.stageOnce(analysisId, "analyzing_market", "market", async () => {
          try {
            return await runMarketAgent(ctx, data!.listings, job.currency);
          } catch (err) {
            if (err instanceof AppError && err.code === "SERVICE_NOT_CONFIGURED") throw err;
            // Deterministic statistics survive an LLM failure.
            ctx.warn("MARKET_COMMENTARY_FAILED", "Market commentary could not be generated; computed price statistics are still available.");
            return { stats: computeMarketStats(data!.listings, job.currency), commentary: null, notes: ["Market commentary unavailable."] } as MarketAnalysis;
          }
        });
      });
      const customerP = this.stageOnce(analysisId, "analyzing_customer", "customer", async () => {
        const res = await runCustomerAgent(ctx, productName, data!.reviews, data!.questions, Object.fromEntries(data!.sources.map((s) => [s.ref, s.name])), data!.storeSummaries ?? {});
        await this.products.saveReviewLabels(analysisId, res.labels);
        return res;
      });
      const [productA, marketA, customerA] = await Promise.all([productP, marketP, customerP]);

      // 7. generating_decision -----------------------------------------------
      const decision = await this.stageOnce(analysisId, "generating_decision", "decision", () =>
        runDecisionAgent(ctx, decisionInput(data!, productA, customerA, marketA)),
      );

      // 8. validating_results -------------------------------------------------
      await this.validateAndStore(analysisId, data, productA, marketA, customerA, decision);

      // 9. media hand-off --------------------------------------------------
      if (opts.skipMedia) {
        await this.analyses.setStage(analysisId, "generating_media", "skipped", "Media skipped for this run (evaluation).");
        await this.deps.enqueueReport(analysisId);
      } else if (await this.analyses.checkpoint<{ started: boolean }>(analysisId, "media_started")) {
        // Media was started early; whichever finishes last (analysis or media) triggers the report.
        const stages = ((await this.analyses.get(analysisId))?.stages ?? {}) as Record<string, string>;
        if (stages.generating_media === "done" || stages.generating_media === "failed") await this.deps.enqueueReport(analysisId);
      } else {
        const seller = decision?.seller ?? null;
        const cost = await this.usage.costBreakdown(analysisId);
        const reason = !seller
          ? "Decision output unavailable, media prompts missing."
          : !product.imageUrl
            ? "No product photo was found on the page; media generation needs the real product image."
            : cost.totalUsd > env.MAX_ANALYSIS_COST_USD
              ? `Analysis cost limit (${env.MAX_ANALYSIS_COST_USD} USD) reached before media generation.`
              : null;
        if (reason || !seller) {
          ctx.warn("MEDIA_SKIPPED", reason ?? "Media skipped.");
          await this.analyses.setStage(analysisId, "generating_media", "failed", reason ?? undefined);
          await this.deps.enqueueReport(analysisId);
        } else {
          await this.analyses.setStage(analysisId, "generating_media", "running");
          await this.deps.enqueueMedia({ analysisId, productImageUrl: product.imageUrl!, productName, imagePrompt: seller.imagePrompt, videoPrompt: seller.videoPrompt });
        }
      }
    } catch (err) {
      if (isRetryable(err) && !opts.finalAttempt) throw err; // BullMQ retries with backoff; checkpoints prevent re-billing
      const code = toErrorCode(err);
      logger.error({ analysisId, code, err: err instanceof AppError ? err.options.internal ?? err.message : err }, "analysis failed");
      const current = await this.analyses.get(analysisId);
      const running = Object.entries((current?.stages ?? {}) as Record<string, string>).find(([, s]) => s === "running")?.[0] as Stage | undefined;
      if (running) await this.analyses.setStage(analysisId, running, "failed");
      await this.analyses.finish(analysisId, "failed", {
        errorCode: code,
        errorMessage: err instanceof AppError ? err.message : "Unexpected internal error.",
        totalCostUsd: (await this.usage.costBreakdown(analysisId)).totalUsd,
      });
    }
  }

  /** Run one analysis stage once; persist its result; failures degrade to null (partial result). */
  private async stageOnce<T>(analysisId: string, stage: Stage, key: string, fn: () => Promise<T>): Promise<T | null> {
    const cached = await this.analyses.checkpoint<{ ok: boolean; value: T | null }>(analysisId, `stage_${key}`);
    if (cached) return cached.value;
    await this.analyses.setStage(analysisId, stage, "running");
    try {
      const value = await fn();
      await this.analyses.saveCheckpoint(analysisId, `stage_${key}`, { ok: true, value });
      await this.analyses.setStage(analysisId, stage, "done");
      return value;
    } catch (err) {
      if (err instanceof AppError && err.code === "SERVICE_NOT_CONFIGURED") {
        await this.analyses.addWarning(analysisId, "SERVICE_NOT_CONFIGURED", err.message);
      } else {
        await this.analyses.addWarning(analysisId, `${stage.toUpperCase()}_FAILED`, `${stage} failed (${toErrorCode(err)}); other results were kept.`);
      }
      logger.warn({ analysisId, stage, code: toErrorCode(err) }, "stage failed");
      await this.analyses.saveCheckpoint(analysisId, `stage_${key}`, { ok: false, value: null });
      await this.analyses.setStage(analysisId, stage, "failed");
      return null;
    }
  }

  private async validateAndStore(
    analysisId: string,
    data: CollectedData,
    productA: ProductAnalysis | null,
    marketA: MarketAnalysis | null,
    customerA: CustomerAnalysis | null,
    decision: Decision | null,
  ): Promise<void> {
    await this.analyses.setStage(analysisId, "validating_results", "running");
    const known = new Set<string>([
      ...data.sources.filter((s) => s.status === "fetched").map((s) => s.ref),
      ...data.listings.map((l) => l.ref),
      ...data.reviews.map((r) => r.ref),
      ...data.questions.map((q) => q.ref),
      ...Object.entries(marketA?.stats.statRefs ?? computeMarketStats(data.listings).statRefs)
        .filter(([, v]) => v !== null)
        .map(([k]) => k),
    ]);

    const g = <T>(v: T | null | undefined) => (v === null || v === undefined ? { value: null, report: null } : groundClaims(v, known));
    const prod = g(productA?.profile);
    const mkt = g(marketA?.commentary);
    const cust = g(customerA?.synthesis);
    const dec = g(decision?.seller ?? null);
    const reports = [prod.report, mkt.report, cust.report, dec.report].filter((r): r is GroundingReport => r !== null);
    const total = reports.reduce((a, r) => a + r.totalClaims, 0);
    const grounded = reports.reduce((a, r) => a + r.groundedClaims, 0);
    const validation: GroundingReport & { byModule: Record<string, GroundingReport | null>; copyCheck?: unknown } = {
      totalClaims: total,
      groundedClaims: grounded,
      unverifiedClaims: total - grounded,
      groundedRatio: total === 0 ? 1 : Math.round((grounded / total) * 1000) / 1000,
      invalidRefs: [...new Set(reports.flatMap((r) => r.invalidRefs))],
      unverifiedPaths: [],
      byModule: { product: prod.report, market: mkt.report, customer: cust.report, decision: dec.report },
    };

    // Seller copy must not introduce numbers absent from the evidence corpus.
    let decisionOut = dec.value ? dropUnverifiedArrayItems(dec.value as Record<string, unknown>) : null;
    if (decision?.role === "seller" && decisionOut) {
      const corpus = [data.product.title, data.product.description, JSON.stringify(data.product.specifications), ...data.listings.map((l) => l.title)].join(" ");
      const copy = `${decision.seller.recommendedTitle.text} ${decision.seller.recommendedDescription.text}`;
      const unsupported = unsupportedNumbers(copy, corpus);
      validation.copyCheck = { unsupportedNumbers: unsupported, status: unsupported.length ? "review_required" : "consistent" };
      if (unsupported.length) {
        await this.analyses.addWarning(analysisId, "COPY_REVIEW_REQUIRED", `Generated sales copy contains values not found in the sources (${unsupported.join(", ")}); review before publishing.`);
      }
      decisionOut = { ...decisionOut, copyValidation: validation.copyCheck };
    }

    const conf = confidenceScore({
      identificationConfidence: data.product.identificationConfidence,
      fetchedSources: data.sources.filter((s) => s.status === "fetched" && s.type !== "competitor").length,
      compatibleListings: marketA?.stats.stats?.count ?? 0,
      reviewCount: data.reviews.length,
      groundedRatio: validation.groundedRatio,
      schemaValid: true, // every stored agent output passed zod validation
    });

    await this.analyses.update(analysisId, {
      resultProduct: prod.value ? asJson(dropUnverifiedArrayItems(prod.value)) : undefined,
      resultMarket: marketA ? asJson({ ...marketA, commentary: mkt.value ? dropUnverifiedArrayItems(mkt.value) : null }) : undefined,
      resultCustomer: customerA ? asJson({ aggregates: customerA.aggregates, synthesis: cust.value ? dropUnverifiedArrayItems(cust.value) : null, notes: customerA.notes }) : undefined,
      resultDecision: decisionOut ? asJson({ role: decision!.role, ...decisionOut }) : undefined,
      validation: asJson(validation),
      confidence: asJson(conf),
    });

    // Insight rows (one per claim) for auditing and evaluation.
    const insightRows = (agent: string, value: unknown) => {
      const rows: { insightType: string; finding: string; evidenceIds: string[]; validationStatus: string }[] = [];
      const walk = (node: unknown, path: string) => {
        if (Array.isArray(node)) return node.forEach((n) => walk(n, path));
        if (!node || typeof node !== "object") return;
        const o = node as Record<string, unknown>;
        if (Array.isArray(o.evidence)) {
          const finding = [o.title, o.text, o.detail, o.summary, o.advantage, o.question, o.comment, o.rationale].filter((x) => typeof x === "string").join(" — ");
          rows.push({ insightType: path || "claim", finding: finding.slice(0, 2_000), evidenceIds: o.evidence as string[], validationStatus: String(o.validationStatus ?? "unverified") });
        }
        for (const [k, v] of Object.entries(o)) if (k !== "evidence") walk(v, k);
      };
      walk(value, "");
      return rows;
    };
    await this.products.replaceInsights(analysisId, "product_intelligence", insightRows("product", prod.value));
    await this.products.replaceInsights(analysisId, "market_intelligence", insightRows("market", mkt.value));
    await this.products.replaceInsights(analysisId, "customer_voice", insightRows("customer", cust.value));
    await this.products.replaceInsights(analysisId, "decision_seller", insightRows("decision", dec.value));
    await this.analyses.setStage(analysisId, "validating_results", "done");
  }

  /** Final step: render the report (HTML + PDF), compute cost totals, and set completed/partial. */
  async reportAndFinalize(analysisId: string): Promise<void> {
    const job = await this.analyses.get(analysisId);
    if (!job || ["completed", "partial", "failed"].includes(job.status)) return;
    // Early media can finish before the analysis; the orchestrator enqueues the report again once validation is done.
    if ((job.stages as Record<string, string>)?.validating_results !== "done") return;
    await this.analyses.setStage(analysisId, "generating_report", "running");
    const storage = getStorage();
    let reportOk = false;
    try {
      const view = await buildAnalysisView(this.deps.db, analysisId);
      if (!view) throw new AppError("NOT_FOUND", "analysis missing", 404);
      const cover = await this.coverImage(analysisId);
      const html = renderReportHtml(view, { coverDataUri: cover });
      const reportType = "seller_sales_kit";
      const htmlKey = `reports/${analysisId}/report.html`;
      await storage.put(htmlKey, Buffer.from(html, "utf8"), "text/html; charset=utf-8");
      await this.deps.db.report.upsert({
        where: { analysisId_format: { analysisId, format: "html" } },
        create: { analysisId, reportType, format: "html", storageKey: htmlKey, reportUrl: `/api/v1/analyses/${analysisId}/report?format=html` },
        update: { storageKey: htmlKey, generatedAt: new Date() },
      });
      try {
        const pdf = await renderPdf(html);
        const pdfKey = `reports/${analysisId}/report.pdf`;
        await storage.put(pdfKey, pdf, "application/pdf");
        await this.deps.db.report.upsert({
          where: { analysisId_format: { analysisId, format: "pdf" } },
          create: { analysisId, reportType, format: "pdf", storageKey: pdfKey, reportUrl: `/api/v1/analyses/${analysisId}/report` },
          update: { storageKey: pdfKey, generatedAt: new Date() },
        });
        reportOk = true;
      } catch (err) {
        logger.warn({ analysisId, code: toErrorCode(err) }, "pdf generation failed; HTML report kept");
        await this.analyses.addWarning(analysisId, "PDF_FAILED", "The PDF could not be generated; the HTML report is available.");
      }
    } catch (err) {
      logger.error({ analysisId, code: toErrorCode(err) }, "report generation failed");
      await this.analyses.addWarning(analysisId, "REPORT_FAILED", "The report could not be generated; analysis results remain available via the API.");
    }
    await this.analyses.setStage(analysisId, "generating_report", reportOk ? "done" : "failed");

    const final = await this.analyses.get(analysisId);
    const stageStates = Object.values((final?.stages ?? {}) as Record<string, string>);
    const warnings = (final?.warnings ?? []) as { code: string }[];
    const degraded = stageStates.includes("failed") || warnings.some((w) => ["INSUFFICIENT_SOURCES", "SERVICE_NOT_CONFIGURED"].includes(w.code));
    const cost = await this.usage.costBreakdown(analysisId);
    await this.analyses.finish(analysisId, degraded ? "partial" : "completed", { totalCostUsd: cost.totalUsd });
  }

  private async coverImage(analysisId: string): Promise<string | undefined> {
    const img = await this.deps.db.mediaAsset.findFirst({ where: { analysisId, mediaType: "image", status: { in: ["completed", "reused"] } } });
    if (!img?.mediaUrl) return undefined;
    const sourceAsset = img.reusedFromId ? await this.deps.db.mediaAsset.findUnique({ where: { id: img.reusedFromId } }) : img;
    if (!sourceAsset) return undefined;
    for (const ext of ["png", "jpg", "webp"]) {
      const buf = await getStorage()
        .get(`media/${sourceAsset.analysisId}/${sourceAsset.id}.${ext}`)
        .catch(() => null);
      if (buf) return `data:image/${ext === "jpg" ? "jpeg" : ext};base64,${buf.toString("base64")}`;
    }
    return undefined;
  }
}

function stripText(page: ExtractedPage): StoredPage {
  const { text: _t, ...rest } = page;
  return rest;
}
