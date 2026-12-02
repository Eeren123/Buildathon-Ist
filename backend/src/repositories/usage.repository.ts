import type { PrismaClient } from "../../generated/prisma/client";
import { env } from "../config/env";
import type { UsageSink } from "../orchestrator/types";
import { scrapeCost, sumCosts, type CostBreakdown, type CostSource } from "../utils/cost-calculator";

/** Persists every external call (success or failure) for cost and performance reporting. */
export class UsageRepository {
  constructor(private readonly db: PrismaClient) {}

  sink(analysisId: string, sourceIdByRef: () => Map<string, string>): UsageSink {
    return {
      llm: async (u) => {
        await this.db.llmUsage.create({
          data: {
            analysisId,
            agentName: u.agentName,
            provider: u.provider,
            model: u.model,
            inputTokens: u.inputTokens,
            outputTokens: u.outputTokens,
            reasoningTokens: u.reasoningTokens,
            costUsd: u.costUsd,
            costSource: u.costSource,
            latencyMs: u.latencyMs,
            status: u.status,
            errorCode: u.errorCode ?? null,
          },
        });
      },
      scrape: async (a) => {
        const cost = scrapeCost(a.creditsUsed, env.SCRAPEDO_USD_PER_CREDIT);
        await this.db.scrapeUsage.create({
          data: {
            analysisId,
            sourceId: a.sourceRef ? sourceIdByRef().get(a.sourceRef) ?? null : null,
            requestUrl: a.requestUrl,
            method: a.method,
            httpStatus: a.httpStatus,
            targetStatus: a.targetStatus,
            creditsUsed: a.creditsUsed,
            costUsd: cost.usd,
            costSource: cost.source,
            status: a.ok ? "success" : "error",
            latencyMs: a.latencyMs,
          },
        });
      },
    };
  }

  async costBreakdown(analysisId: string): Promise<CostBreakdown & { byAgent: Record<string, AgentCost>; mediaByType: Record<string, number> }> {
    const [llm, scrape, media] = await Promise.all([
      this.db.llmUsage.findMany({ where: { analysisId } }),
      this.db.scrapeUsage.findMany({ where: { analysisId } }),
      this.db.mediaAsset.findMany({ where: { analysisId } }),
    ]);
    const breakdown = sumCosts({
      llm: llm.map((r) => ({ usd: r.costUsd === null ? null : Number(r.costUsd), source: r.costSource as CostSource })),
      scrape: scrape.map((r) => ({ usd: r.costUsd === null ? null : Number(r.costUsd), source: r.costSource as CostSource, credits: r.creditsUsed })),
      media: media.filter((m) => m.status !== "reused").map((m) => ({ usd: m.costUsd === null ? null : Number(m.costUsd), source: m.costSource as CostSource })),
      infrastructureUsd: env.INFRA_COST_PER_ANALYSIS_USD,
    });
    const byAgent: Record<string, AgentCost> = {};
    for (const r of llm) {
      const a = (byAgent[r.agentName] ??= { calls: 0, failedCalls: 0, inputTokens: 0, outputTokens: 0, reasoningTokens: 0, costUsd: 0, latencyMs: 0, models: [] });
      a.calls += 1;
      if (r.status !== "success") a.failedCalls += 1;
      a.inputTokens += r.inputTokens;
      a.outputTokens += r.outputTokens;
      a.reasoningTokens += r.reasoningTokens;
      a.costUsd = Math.round((a.costUsd + Number(r.costUsd ?? 0)) * 1e6) / 1e6;
      a.latencyMs += r.latencyMs;
      if (!a.models.includes(r.model)) a.models.push(r.model);
    }
    const mediaByType: Record<string, number> = {};
    for (const m of media) mediaByType[m.mediaType] = Number(m.costUsd ?? 0);
    return { ...breakdown, byAgent, mediaByType };
  }

  async metrics(analysisId: string) {
    const [llm, scrape, media, cost] = await Promise.all([
      this.db.llmUsage.findMany({ where: { analysisId }, orderBy: { createdAt: "asc" } }),
      this.db.scrapeUsage.findMany({ where: { analysisId }, orderBy: { createdAt: "asc" } }),
      this.db.mediaAsset.findMany({ where: { analysisId } }),
      this.costBreakdown(analysisId),
    ]);
    return { llm, scrape, media, cost };
  }
}

export interface AgentCost {
  calls: number;
  failedCalls: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  costUsd: number;
  latencyMs: number;
  models: string[];
}
