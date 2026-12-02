import type { PrismaClient } from "../../generated/prisma/client";
import type { AnalysisStatus, Prisma } from "../../generated/prisma/client";
import { getRedis } from "../config/redis";
import { STAGE_PROGRESS, STAGES, type Stage, type StageState } from "../orchestrator/types";
import { logger } from "../utils/logger";

export const eventChannel = (analysisId: string) => `aci:analysis:${analysisId}:events`;

export interface AnalysisEventPayload {
  analysisId: string;
  status: string;
  stage?: string;
  stageState?: StageState;
  progress: number;
  message?: string;
  warning?: { code: string; message: string };
  at: string;
}

export class AnalysisRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(input: {
    userId: string;
    role: "buyer" | "seller";
    productUrl: string;
    language: string;
    currency: string | null;
    idempotencyKey: string | null;
  }) {
    const stages = Object.fromEntries(STAGES.map((s) => [s, s === "generating_media" && input.role === "buyer" ? "skipped" : "pending"]));
    return this.db.analysisJob.create({
      data: { ...input, status: "queued", progress: 0, stages },
    });
  }

  findByIdempotencyKey(userId: string, key: string) {
    return this.db.analysisJob.findUnique({ where: { userId_idempotencyKey: { userId, idempotencyKey: key } } });
  }

  get(id: string) {
    return this.db.analysisJob.findUnique({ where: { id } });
  }

  getFull(id: string) {
    return this.db.analysisJob.findUnique({
      where: { id },
      include: {
        product: true,
        sources: { orderBy: { ref: "asc" } },
        listings: { orderBy: { ref: "asc" } },
        mediaAssets: true,
        reports: true,
      },
    });
  }

  async checkpoint<T>(id: string, key: string): Promise<T | undefined> {
    const job = await this.db.analysisJob.findUnique({ where: { id }, select: { checkpoints: true } });
    return ((job?.checkpoints ?? {}) as Record<string, unknown>)[key] as T | undefined;
  }

  async saveCheckpoint(id: string, key: string, value: unknown): Promise<void> {
    // jsonb_set keeps concurrent stage writes from overwriting each other.
    await this.db.$executeRaw`UPDATE analysis_jobs SET checkpoints = jsonb_set(checkpoints, ARRAY[${key}]::text[], ${JSON.stringify(value)}::jsonb, true), updated_at = now() WHERE id = ${id}::uuid`;
  }

  async setStage(id: string, stage: Stage, state: StageState, message?: string): Promise<void> {
    await this.db.$executeRaw`UPDATE analysis_jobs SET stages = jsonb_set(stages, ARRAY[${stage}]::text[], to_jsonb(${state}::text), true), updated_at = now() WHERE id = ${id}::uuid`;
    const data: Prisma.AnalysisJobUpdateInput = {};
    if (state === "running") data.status = stage as AnalysisStatus;
    if (state === "done" || state === "skipped") {
      const job = await this.db.analysisJob.findUnique({ where: { id }, select: { progress: true } });
      data.progress = Math.max(job?.progress ?? 0, STAGE_PROGRESS[stage]);
    }
    if (Object.keys(data).length) await this.db.analysisJob.update({ where: { id }, data });
    const job = await this.db.analysisJob.findUnique({ where: { id }, select: { status: true, progress: true } });
    await this.emit(id, "stage", { status: job?.status ?? stage, stage, stageState: state, progress: job?.progress ?? 0, message });
  }

  async addWarning(id: string, code: string, message: string): Promise<void> {
    await this.db.$executeRaw`UPDATE analysis_jobs SET warnings = warnings || ${JSON.stringify([{ code, message }])}::jsonb, updated_at = now() WHERE id = ${id}::uuid`;
    const job = await this.db.analysisJob.findUnique({ where: { id }, select: { status: true, progress: true } });
    await this.emit(id, "warning", { status: job?.status ?? "unknown", progress: job?.progress ?? 0, warning: { code, message } });
  }

  async update(id: string, data: Prisma.AnalysisJobUpdateInput) {
    return this.db.analysisJob.update({ where: { id }, data });
  }

  async markStarted(id: string): Promise<void> {
    await this.db.analysisJob.updateMany({ where: { id, startedAt: null }, data: { startedAt: new Date() } });
  }

  async finish(id: string, status: "completed" | "partial" | "failed", extra: Prisma.AnalysisJobUpdateInput = {}): Promise<void> {
    const job = await this.db.analysisJob.findUnique({ where: { id }, select: { startedAt: true, createdAt: true } });
    const completedAt = new Date();
    const start = job?.startedAt ?? job?.createdAt ?? completedAt;
    await this.db.analysisJob.update({
      where: { id },
      data: { ...extra, status, progress: 100, completedAt, totalDurationMs: completedAt.getTime() - start.getTime() },
    });
    await this.emit(id, status === "failed" ? "failed" : "completed", { status, progress: 100 });
  }

  async emit(id: string, type: string, p: Omit<AnalysisEventPayload, "analysisId" | "at">): Promise<void> {
    const payload: AnalysisEventPayload = { analysisId: id, at: new Date().toISOString(), ...p };
    const row = await this.db.analysisEvent.create({ data: { analysisId: id, type, payload: payload as unknown as Prisma.InputJsonValue } });
    try {
      await getRedis().publish(eventChannel(id), JSON.stringify({ id: row.id.toString(), type, payload }));
    } catch (err) {
      logger.warn({ err, analysisId: id }, "failed to publish analysis event");
    }
  }

  events(id: string, afterId?: bigint) {
    return this.db.analysisEvent.findMany({ where: { analysisId: id, ...(afterId ? { id: { gt: afterId } } : {}) }, orderBy: { id: "asc" }, take: 500 });
  }

  async monthlySpendUsd(userId: string, since: Date): Promise<number> {
    const r = await this.db.analysisJob.aggregate({ where: { userId, createdAt: { gte: since } }, _sum: { totalCostUsd: true } });
    return Number(r._sum.totalCostUsd ?? 0);
  }

  countInFlight(userId: string) {
    return this.db.analysisJob.count({ where: { userId, status: { notIn: ["completed", "partial", "failed"] } } });
  }
}
