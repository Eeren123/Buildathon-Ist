import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { disconnectPrisma } from "../../src/config/database";
import { closeRedis } from "../../src/config/redis";
import { buildAnalysisView } from "../../src/services/analysis-view.service";
import { getStorage } from "../../src/services/storage.service";
import { ORIGIN_URL, PAGES } from "../fixtures/pages";
import { createUser, resetDb } from "../helpers/db";
import { buildHarness } from "../helpers/harness";

/**
 * End-to-end pipeline tests with MOCK provider adapters (no API keys needed).
 * Real-provider runs live in tests/live and require LIVE_TESTS=1 plus keys.
 */
async function newAnalysis(h: ReturnType<typeof buildHarness>, url = ORIGIN_URL) {
  const { user } = await createUser();
  const job = await h.repo.create({ userId: user.id, role: "seller", productUrl: url, language: "tr", currency: null, idempotencyKey: null });
  return job.id;
}

beforeEach(resetDb);
afterAll(async () => {
  await closeRedis();
  await disconnectPrisma();
});

describe("Seller flow", () => {
  it("collects ≥2 live sources, analyzes, generates media + PDF and completes", async () => {
    const h = buildHarness();
    const id = await newAnalysis(h);
    await h.runToEnd(id);
    const v = (await buildAnalysisView(h.db, id))!;

    expect(v.status).toBe("completed");
    expect(v.progress).toBe(100);
    expect(Object.values(v.stages).every((s) => s === "done")).toBe(true);

    // sources & listings
    const fetchedSame = v.sources.filter((s) => s.status === "fetched" && s.type !== "competitor");
    expect(fetchedSame.length).toBeGreaterThanOrEqual(2);
    expect(v.sources.some((s) => s.url.includes("blog.example.com"))).toBe(false); // irrelevant result never fetched
    expect(v.listings.map((l) => [l.ref, l.variantMatchStatus])).toEqual([
      ["L1", "match"],
      ["L2", "match"],
      ["L3", "mismatch"], // 256GB variant
      ["L4", "not_applicable"], // competitor
    ]);

    // deterministic market math (only variant-matched listings)
    expect(v.marketAnalysis!.priceStatistics).toMatchObject({ currency: "TRY", count: 2, min: 23499, max: 24999.9, average: 24249.45 });
    expect(v.marketAnalysis!.comparedListingRefs).toEqual(["L1", "L2"]);
    expect(v.marketAnalysis!.excludedListings.map((e) => e.ref)).toContain("L3");
    expect(v.marketAnalysis!.referencePosition?.label).toBe("highest");

    // customer voice counts are computed by the backend
    expect(v.customerInsights!.reviewCount).toBe(4);
    expect(v.customerInsights!.topLiked[0]).toMatchObject({ feature: "batarya ömrü", mentions: 2 });
    expect(v.customerInsights!.topComplaints[0]).toMatchObject({ feature: "gece kamerası", mentions: 2 });
    // chart data
    expect(v.customerInsights!.ratingDistribution).toEqual({ "1": 0, "2": 1, "3": 1, "4": 1, "5": 1 });
    expect(v.customerInsights!.averageRating).toBe(3.5);
    expect(v.customerInsights!.reviewsBySource).toEqual({ S1: 2, S2: 2 });
    expect(v.customerInsights!.aspectBreakdown[0]).toMatchObject({ category: "performance", negative: 2 });
    expect(v.customerInsights!.likedRanked.map((f) => f.feature)).toContain("batarya ömrü");
    // every review is shown with the store it came from; the agent compares stores
    expect(v.customerInsights!.bySource.map((b) => [b.sourceRef, b.reviewCount])).toEqual([["S1", 2], ["S2", 2]]);
    expect(v.customerInsights!.reviews).toHaveLength(4);
    expect(v.customerInsights!.reviews[0]).toMatchObject({ ref: "R1", sourceRef: "S1", sentiment: expect.any(String) });
    expect(v.customerInsights!.reviews.every((r) => r.store && r.url)).toBe(true);
    expect(v.customerInsights!.synthesis!.storeComparison!.length).toBeGreaterThan(0);

    // grounding: invented refs are removed; unverified items dropped
    const decision = v.decision as Record<string, unknown>;
    expect(decision.role).toBe("seller");
    expect((decision.marketingReview as { demandLevel: string }).demandLevel).toBe("medium");
    expect(JSON.stringify(decision)).not.toContain("L99");
    expect((decision.commercialRecommendations as unknown[]).length).toBe(0);
    expect(JSON.stringify(v.product!.profile)).not.toContain("Uydurma");
    expect(JSON.stringify(v.marketAnalysis!.commentary)).not.toContain("Hayali");
    expect(v.validation!.invalidRefs).toEqual(expect.arrayContaining(["L99", "S99"]));
    expect(v.validation!.groundedRatio).toBeLessThan(1);
    // copy check flags "2 yıl" warranty claim not present in sources
    expect(decision.copyValidation).toMatchObject({ status: "review_required", unsupportedNumbers: ["2"] });
    expect(v.warnings.map((w) => w.code)).toContain("COPY_REVIEW_REQUIRED");

    // media: image (scene) + 5 s video, thumbnail = scene
    const image = v.media.find((m) => m.mediaType === "image")!;
    const video = v.media.find((m) => m.mediaType === "video")!;
    expect(image).toMatchObject({ status: "completed", fidelityFlag: "consistent", costUsd: 0.039, costSource: "estimated" });
    expect(video).toMatchObject({ status: "completed", durationSeconds: 5, costUsd: 0.35 });
    expect(video.thumbnailUrl).toBe(image.mediaUrl);
    expect(h.fal.submits[0]!.input).toMatchObject({ image_urls: ["https://cdn.example.com/x12.jpg"] });
    expect(String(h.fal.submits[0]!.input.prompt)).toContain("Keep the product exactly as in the reference photo");
    expect(h.fal.submits[1]!.input).toMatchObject({ image_url: "https://v3.fal.media/files/mock/scene.png", duration: "5" });

    // report
    expect(v.report).toMatchObject({ available: true, pdfUrl: `/api/v1/analyses/${id}/report` });
    const pdf = await getStorage().get(`reports/${id}/report.pdf`);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    const html = (await getStorage().get(`reports/${id}/report.html`)).toString();
    expect(html).toContain("Satış Kiti");
    expect(html).toContain("store-b.example.net");

    // usage & cost tracking per agent
    const llm = await h.db.llmUsage.findMany({ where: { analysisId: id } });
    expect(new Set(llm.map((r) => r.agentName))).toEqual(
      new Set(["source_planner", "product_intelligence", "customer_voice", "market_intelligence", "decision_seller", "marketing", "media_fidelity"]),
    );
    const scrape = await h.db.scrapeUsage.findMany({ where: { analysisId: id } });
    expect(scrape.reduce((a, r) => a + (r.creditsUsed ?? 0), 0)).toBe(1 + 10 * 2 + 3); // origin + 2 searches + 3 pages
    const job = await h.db.analysisJob.findUniqueOrThrow({ where: { id } });
    expect(Number(job.totalCostUsd)).toBeGreaterThan(0);
    expect(job.totalDurationMs).not.toBeNull();
    const insights = await h.db.insight.count({ where: { analysisId: id } });
    expect(insights).toBeGreaterThan(5);
  });

  it("reuses successful media for an identical request instead of paying again", async () => {
    const h = buildHarness();
    const first = await newAnalysis(h);
    await h.runToEnd(first);
    const second = await newAnalysis(h);
    await h.runToEnd(second);
    expect(h.fal.submits).toHaveLength(2); // only the first analysis submitted image + video
    const reused = await h.db.mediaAsset.findMany({ where: { analysisId: second } });
    expect(reused.every((m) => m.status === "reused" && Number(m.costUsd) === 0)).toBe(true);
  });

  it("keeps analysis results when media generation fails (partial)", async () => {
    const h = buildHarness({ media: { failImage: true, failVideo: true } });
    const id = await newAnalysis(h);
    await h.runToEnd(id);
    const v = (await buildAnalysisView(h.db, id))!;
    expect(v.status).toBe("partial");
    expect(v.stages.generating_media).toBe("failed");
    expect(v.decision).not.toBeNull();
    expect(v.marketAnalysis!.priceStatistics).not.toBeNull();
    expect(v.report.available).toBe(true);
    // image failed → video was attempted from the original product photo
    expect(h.fal.submits[1]!.input).toMatchObject({ image_url: "https://cdn.example.com/x12.jpg" });
    expect(v.warnings.map((w) => w.code)).toEqual(expect.arrayContaining(["MEDIA_IMAGE_FAILED", "MEDIA_VIDEO_FAILED"]));
  });
});

describe("Data integrity", () => {
  it("does not fabricate sources when discovery finds nothing", async () => {
    const h = buildHarness({ search: [] });
    const id = await newAnalysis(h);
    await h.runToEnd(id);
    const v = (await buildAnalysisView(h.db, id))!;
    expect(v.status).toBe("partial");
    expect(v.sources).toHaveLength(1);
    expect(v.listings).toHaveLength(1);
    expect(v.marketAnalysis!.priceStatistics).toMatchObject({ count: 1, min: 24999.9, max: 24999.9 });
    expect(v.warnings.map((w) => w.code)).toContain("INSUFFICIENT_SOURCES");
  });

  it("keeps completed modules when one agent fails", async () => {
    const h = buildHarness({ llmFail: ["customer_synthesis", "review_batch"] });
    const id = await newAnalysis(h);
    await h.runToEnd(id);
    const v = (await buildAnalysisView(h.db, id))!;
    expect(v.status).toBe("partial");
    expect(v.marketAnalysis).not.toBeNull();
    expect(v.decision).not.toBeNull();
    expect(v.stages.analyzing_customer).toBe("failed");
    const failed = await h.db.llmUsage.count({ where: { analysisId: id, status: "error" } });
    expect(failed).toBeGreaterThan(0); // failed calls are tracked too
  });

  it("fails cleanly when the URL is not a product page", async () => {
    const h = buildHarness({ pages: { ...PAGES, "https://shop-a.example.com/login": "<html><body>Giriş yap</body></html>" } });
    const id = await newAnalysis(h, "https://shop-a.example.com/login");
    await h.runToEnd(id);
    const job = await h.db.analysisJob.findUniqueOrThrow({ where: { id } });
    expect(job.status).toBe("failed");
    expect(["PRODUCT_NOT_FOUND", "SCRAPE_FAILED"]).toContain(job.errorCode);
  });

  it("resumes from checkpoints without repeating paid calls", async () => {
    const h = buildHarness();
    const id = await newAnalysis(h);
    await h.orchestrator.run(id);
    const scrapesAfterFirst = h.scraper.calls.length;
    const llmAfterFirst = h.llm.calls.length;
    // simulate a re-delivered job after a crash right before the report step
    await h.db.analysisJob.update({ where: { id }, data: { status: "validating_results" } });
    await h.orchestrator.run(id);
    expect(h.scraper.calls.length).toBe(scrapesAfterFirst);
    expect(h.llm.calls.length).toBe(llmAfterFirst);
  });
});
