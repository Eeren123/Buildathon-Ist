import type { NextFunction, Request, Response } from "express";
import type { Redis } from "ioredis";
import type { PrismaClient } from "../../generated/prisma/client";
import { env } from "../config/env";
import { isUuid } from "../middleware/validation.middleware";
import { AnalysisRepository, eventChannel } from "../repositories/analysis.repository";
import { UsageRepository } from "../repositories/usage.repository";
import type { CreateAnalysisRequest } from "../schemas/api.schema";
import { buildAnalysisView } from "../services/analysis-view.service";
import { assertWithinBudget, roleCostSummary } from "../services/cost.service";
import { getStorage } from "../services/storage.service";
import { AppError } from "../utils/errors";
import { logger } from "../utils/logger";
import { assertSafePublicUrl, parseList } from "../utils/url-guard";

export interface ControllerDeps {
  db: PrismaClient;
  enqueueAnalysis: (analysisId: string) => Promise<void>;
  createSubscriber: () => Redis;
}

const TERMINAL = new Set(["completed", "partial", "failed"]);

export class AnalysisController {
  private readonly repo: AnalysisRepository;
  private readonly usage: UsageRepository;

  constructor(private readonly deps: ControllerDeps) {
    this.repo = new AnalysisRepository(deps.db);
    this.usage = new UsageRepository(deps.db);
  }

  /** Ownership check: other users' analyses are reported as 404 (no existence leak). */
  private async owned(req: Request) {
    const id = req.params.id;
    if (!isUuid(id)) throw new AppError("NOT_FOUND", "Analysis not found.", 404);
    const job = await this.repo.get(id);
    if (!job || job.userId !== req.user!.id) throw new AppError("NOT_FOUND", "Analysis not found.", 404);
    return job;
  }

  create = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = req.body as CreateAnalysisRequest;
      const user = req.user!;
      const idemKey = req.header("idempotency-key")?.trim().slice(0, 128) || null;
      if (idemKey) {
        const prior = await this.repo.findByIdempotencyKey(user.id, idemKey);
        if (prior) {
          res.status(202).json(this.accepted(prior.id, prior.status));
          return;
        }
      }
      const url = await assertSafePublicUrl(body.productUrl, { allowlist: parseList(env.URL_ALLOWLIST), denylist: parseList(env.URL_DENYLIST) });
      await assertWithinBudget(this.deps.db, user);
      let job;
      try {
        job = await this.repo.create({ userId: user.id, role: body.role, productUrl: url.toString(), language: body.language, currency: body.currency ?? null, idempotencyKey: idemKey });
      } catch (err) {
        // concurrent request with the same Idempotency-Key
        const prior = idemKey ? await this.repo.findByIdempotencyKey(user.id, idemKey) : null;
        if (prior) {
          res.status(202).json(this.accepted(prior.id, prior.status));
          return;
        }
        throw err;
      }
      try {
        await this.deps.enqueueAnalysis(job.id);
      } catch (err) {
        await this.repo.finish(job.id, "failed", { errorCode: "DEPENDENCY_UNAVAILABLE", errorMessage: "Job queue unavailable." });
        throw new AppError("DEPENDENCY_UNAVAILABLE", "The job queue is unavailable; please retry later.", 503, { internal: err });
      }
      await this.repo.emit(job.id, "stage", { status: "queued", progress: 0, message: "Analysis queued" });
      res.status(202).location(`/api/v1/analyses/${job.id}`).json(this.accepted(job.id, "queued"));
    } catch (err) {
      next(err);
    }
  };

  private accepted(id: string, status: string) {
    return { analysisId: id, status, eventsUrl: `/api/v1/analyses/${id}/events`, resultUrl: `/api/v1/analyses/${id}` };
  }

  get = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const job = await this.owned(req);
      res.json(await buildAnalysisView(this.deps.db, job.id));
    } catch (err) {
      next(err);
    }
  };

  events = async (req: Request, res: Response, next: NextFunction) => {
    let sub: Redis | undefined;
    let heartbeat: NodeJS.Timeout | undefined;
    try {
      const job = await this.owned(req);
      res.status(200);
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders();

      const send = (event: string, data: unknown, id?: string) => {
        if (id) res.write(`id: ${id}\n`);
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      const close = () => {
        if (heartbeat) clearInterval(heartbeat);
        sub?.quit().catch(() => undefined);
        sub = undefined;
        if (!res.writableEnded) res.end();
      };
      req.on("close", close);

      // Subscribe first, then replay persisted events, so nothing is missed in between.
      sub = this.deps.createSubscriber();
      let lastSent = 0n;
      const buffered: { id: string; type: string; payload: { status: string } }[] = [];
      let replaying = true;
      sub.on("message", (_ch, msg) => {
        const ev = JSON.parse(msg) as { id: string; type: string; payload: { status: string } };
        if (replaying) return void buffered.push(ev);
        if (BigInt(ev.id) <= lastSent) return;
        lastSent = BigInt(ev.id);
        send(ev.type, ev.payload, ev.id);
        if (TERMINAL.has(ev.payload.status) && (ev.type === "completed" || ev.type === "failed")) close();
      });
      await sub.subscribe(eventChannel(job.id));

      const lastEventId = req.header("last-event-id");
      const after = lastEventId && /^\d+$/.test(lastEventId) ? BigInt(lastEventId) : undefined;
      if (!after) send("snapshot", { analysisId: job.id, status: job.status, progress: job.progress, stages: job.stages, at: new Date().toISOString() });
      for (const e of await this.repo.events(job.id, after)) {
        lastSent = e.id;
        send(e.type, e.payload, e.id.toString());
      }
      replaying = false;
      for (const ev of buffered) {
        if (BigInt(ev.id) <= lastSent) continue;
        lastSent = BigInt(ev.id);
        send(ev.type, ev.payload, ev.id);
      }
      const fresh = await this.repo.get(job.id);
      if (fresh && TERMINAL.has(fresh.status)) return close();
      heartbeat = setInterval(() => res.write(": keep-alive\n\n"), 15_000);
    } catch (err) {
      sub?.quit().catch(() => undefined);
      if (heartbeat) clearInterval(heartbeat);
      if (!res.headersSent) return next(err);
      logger.warn({ err }, "sse stream error");
      res.end();
    }
  };

  report = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const job = await this.owned(req);
      const format = req.query.format === "html" ? "html" : "pdf";
      const report = await this.deps.db.report.findUnique({ where: { analysisId_format: { analysisId: job.id, format } } });
      if (!report) throw new AppError("REPORT_NOT_READY", TERMINAL.has(job.status) ? `No ${format.toUpperCase()} report was generated for this analysis.` : "The report is not ready yet.", TERMINAL.has(job.status) ? 404 : 409);
      const body = await getStorage().get(report.storageKey);
      res.setHeader("Content-Type", format === "pdf" ? "application/pdf" : "text/html; charset=utf-8");
      if (format === "html") res.setHeader("Content-Security-Policy", "default-src 'none'; img-src data:; style-src 'unsafe-inline'");
      res.setHeader("Content-Disposition", `${format === "pdf" ? "attachment" : "inline"}; filename="analysis-${job.id}.${format}"`);
      res.send(body);
    } catch (err) {
      next(err);
    }
  };

  mediaContent = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const job = await this.owned(req);
      const mediaId = req.params.mediaId;
      if (!isUuid(mediaId)) throw new AppError("NOT_FOUND", "Media not found.", 404);
      const asset = await this.deps.db.mediaAsset.findFirst({ where: { id: mediaId, analysisId: job.id } });
      const src = asset?.reusedFromId ? await this.deps.db.mediaAsset.findUnique({ where: { id: asset.reusedFromId } }) : asset;
      if (!src) throw new AppError("NOT_FOUND", "Media not found.", 404);
      const exts = src.mediaType === "video" ? ["mp4", "bin"] : ["png", "jpg", "webp", "bin"];
      for (const ext of exts) {
        const buf = await getStorage().get(`media/${src.analysisId}/${src.id}.${ext}`).catch(() => null);
        if (buf) {
          res.setHeader("Content-Type", ext === "mp4" ? "video/mp4" : ext === "jpg" ? "image/jpeg" : ext === "bin" ? "application/octet-stream" : `image/${ext}`);
          res.send(buf);
          return;
        }
      }
      throw new AppError("NOT_FOUND", "Media file not stored.", 404);
    } catch (err) {
      next(err);
    }
  };

  metrics = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const job = await this.owned(req);
      const m = await this.usage.metrics(job.id);
      const cost = (n: unknown, source: string) => ({ usd: n === null || n === undefined ? null : Number(n), source });
      res.json({
        analysisId: job.id,
        role: job.role,
        status: job.status,
        totalDurationMs: job.totalDurationMs,
        cost: m.cost,
        llmCalls: m.llm.map((r) => ({
          agent: r.agentName,
          model: r.model,
          inputTokens: r.inputTokens,
          outputTokens: r.outputTokens,
          reasoningTokens: r.reasoningTokens,
          cost: cost(r.costUsd, r.costSource),
          latencyMs: r.latencyMs,
          status: r.status,
          at: r.createdAt.toISOString(),
        })),
        scrapeRequests: m.scrape.map((r) => ({
          url: r.requestUrl,
          method: r.method,
          httpStatus: r.httpStatus,
          credits: r.creditsUsed,
          cost: cost(r.costUsd, r.costSource),
          latencyMs: r.latencyMs,
          status: r.status,
          at: r.createdAt.toISOString(),
        })),
        mediaGenerations: m.media.map((r) => ({
          type: r.mediaType,
          model: r.model,
          requestId: r.requestId,
          status: r.status,
          durationSeconds: r.durationSeconds === null ? null : Number(r.durationSeconds),
          width: r.width,
          height: r.height,
          cost: cost(r.costUsd, r.costSource),
        })),
        roleCostSummary: await roleCostSummary(this.deps.db, req.user!.id, job.role),
      });
    } catch (err) {
      next(err);
    }
  };
}
