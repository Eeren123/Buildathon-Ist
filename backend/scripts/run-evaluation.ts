/**
 * Benchmark runner.
 *
 *   npm run eval -- --truth benchmark/ground-truth.json [--run] [--user-email eval@local] [--analysis id1,id2]
 *
 *  --run        start a fresh LIVE analysis for every ground-truth product (needs real API keys;
 *               costs money) and wait for completion in this process. fal media generation is
 *               skipped for these runs: the metrics do not depend on it.
 *  --analysis   evaluate already-finished analyses (ids in the same order as the ground-truth file).
 *
 * Writes benchmark/results/<timestamp>.json and a per-agent Markdown report.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { getPrisma, disconnectPrisma } from "../src/config/database";
import { closeRedis } from "../src/config/redis";
import { buildContainer } from "../src/container";
import { generateApiKey } from "../src/middleware/auth.middleware";
import { AnalysisRepository } from "../src/repositories/analysis.repository";
import { aggregate, evaluateProduct, groundTruthFile, TARGETS, type SystemOutput } from "../src/services/evaluation.service";

const args = process.argv.slice(2);
const arg = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};

async function systemOutput(analysisId: string): Promise<SystemOutput> {
  const db = getPrisma();
  const job = await db.analysisJob.findUniqueOrThrow({ where: { id: analysisId }, include: { listings: { include: { source: true } }, sources: { include: { reviews: true } }, llmUsage: true } });
  const resolved = ((job.checkpoints as Record<string, unknown>).collected as { product?: { brand: string | null; model: string | null; variant: string | null } } | undefined)?.product ?? null;
  const agentCalls = job.llmUsage.filter((u) => u.agentName !== "media_fidelity");
  return {
    product: resolved,
    listings: job.listings.map((l) => ({
      url: l.source.resolvedUrl ?? l.source.sourceUrl,
      price: l.price === null ? null : Number(l.price),
      currency: l.currency,
      stockStatus: l.stockStatus,
      variantMatchStatus: l.variantMatchStatus,
      listingType: l.listingType,
    })),
    reviews: job.sources.flatMap((s) => s.reviews.map((r) => ({ text: r.anonymizedReviewText, sentiment: r.sentiment, aspects: r.aspectCategory }))),
    groundedRatio: (job.validation as { groundedRatio?: number } | null)?.groundedRatio ?? null,
    // Every model response that reached validation: success = passed the zod schema, INVALID_OUTPUT = did not.
    schemaValid: {
      attempted: agentCalls.filter((u) => u.status === "success" || u.errorCode === "INVALID_OUTPUT").length,
      valid: agentCalls.filter((u) => u.status === "success").length,
    },
  };
}

async function main() {
  const truthPath = arg("truth") ?? "benchmark/ground-truth.json";
  const truth = groundTruthFile.parse(JSON.parse(readFileSync(truthPath, "utf8")));
  if (truth.products.length === 0) throw new Error(`${truthPath} has no products. Fill it from the Buildathon test set (see benchmark/README.md).`);
  const db = getPrisma();
  let ids = arg("analysis")?.split(",") ?? [];

  if (args.includes("--run")) {
    const c = buildContainer();
    const email = arg("user-email") ?? "eval@local";
    const { hash, prefix } = generateApiKey();
    const user = await db.user.upsert({ where: { email }, create: { email, apiKeyHash: hash, apiKeyPrefix: prefix }, update: {} });
    const repo = new AnalysisRepository(db);
    ids = [];
    for (const p of truth.products) {
      const job = await repo.create({ userId: user.id, role: "seller", productUrl: p.productUrl, language: "tr", currency: null, idempotencyKey: `eval-${p.id}-${Date.now()}` });
      console.log(`▶ ${p.id}: analysis ${job.id}`);
      // In-process run without media (no fal cost); the report is generated directly.
      await c.orchestrator.run(job.id, { finalAttempt: true, skipMedia: true });
      await c.orchestrator.reportAndFinalize(job.id);
      ids.push(job.id);
    }
  }
  if (ids.length !== truth.products.length) throw new Error("Provide --run or --analysis with one id per ground-truth product.");

  const evals = [];
  for (const [i, p] of truth.products.entries()) evals.push(evaluateProduct(p, await systemOutput(ids[i]!)));
  const result = { generatedAt: new Date().toISOString(), truthFile: truthPath, analysisIds: ids, ...aggregate(evals), perProduct: evals };

  mkdirSync("benchmark/results", { recursive: true });
  const stamp = result.generatedAt.replace(/[:.]/g, "-");
  writeFileSync(`benchmark/results/${stamp}.json`, JSON.stringify(result, null, 2));
  const rows = Object.entries(TARGETS).map(([k]) => {
    const t = (result.targets as Record<string, { target: number; value: number | null; met: boolean | null }>)[k]!;
    return `| ${k} | ${t.value ?? "n/a"} | ≥ ${t.target} | ${t.met === null ? "n/a" : t.met ? "✅" : "❌"} |`;
  });
  const md = [
    `# Benchmark ${result.generatedAt}`,
    "",
    `Products: ${result.products} · gold listings not found: ${result.coverage.goldListingsNotFound} · gold reviews not found: ${result.coverage.goldReviewsNotFound}`,
    "",
    "| Metric | Measured | Target | Met |",
    "|---|---|---|---|",
    ...rows,
    "",
    "## Product agent",
    `Matching P/R/F1: ${result.metrics.productMatchingPrecision} / ${result.metrics.productMatchingRecall} / ${result.metrics.productMatchingF1}; brand EM ${result.metrics.brandExactMatch}; model EM ${result.metrics.modelExactMatch}; variant EM ${result.metrics.variantExactMatch}`,
    "## Market agent",
    `Price accuracy ${result.metrics.priceExtractionAccuracy}; stock accuracy ${result.metrics.stockClassificationAccuracy}`,
    "## Customer agent",
    `Sentiment macro-F1 ${result.metrics.sentimentMacroF1} (accuracy ${result.metrics.sentimentAccuracy}); aspect micro-F1 ${result.metrics.aspectF1}, macro-F1 ${result.metrics.aspectMacroF1}`,
    "## Decision agent",
    `Evidence grounding ratio ${result.metrics.evidenceGroundingRatio}; valid JSON schema rate ${result.metrics.validJsonSchemaRate}`,
  ].join("\n");
  writeFileSync(`benchmark/results/${stamp}.md`, md + "\n");
  console.log(md);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeRedis();
    await disconnectPrisma();
    setTimeout(() => process.exit(), 500).unref();
  });
