import type { PrismaClient } from "../../generated/prisma/client";
import { getRedis } from "../config/redis";
import { AnalysisRepository } from "../repositories/analysis.repository";
import type { MediaService } from "../services/media.service";
import { AppError, toErrorCode } from "../utils/errors";
import { logger } from "../utils/logger";
import type { MediaJobRequest } from "./analysis.orchestrator";

export interface MediaPipelineDeps {
  db: PrismaClient;
  media: MediaService;
  enqueuePoll: (req: MediaJobRequest, assetId: string, phase: "image" | "video", attempt: number, delayMs?: number) => Promise<void>;
  enqueueReport: (analysisId: string) => Promise<void>;
}

/**
 * Seller media chain: scene image → (fidelity check) → video → report.
 * Driven by polling jobs; verified fal webhooks short-circuit the wait.
 * A Redis NX guard makes each phase transition happen exactly once even if a
 * webhook and a poll observe completion at the same time.
 */
export class MediaPipeline {
  private readonly analyses: AnalysisRepository;

  constructor(private readonly deps: MediaPipelineDeps) {
    this.analyses = new AnalysisRepository(deps.db);
  }

  async start(req: MediaJobRequest): Promise<void> {
    try {
      const r = await this.deps.media.start(req.analysisId, "image", req.imagePrompt, req.productImageUrl);
      await this.deps.enqueuePoll(req, r.assetId, "image", 1, r.state === "submitted" ? undefined : 0);
    } catch (err) {
      await this.imageFailed(req, err);
    }
  }

  async poll(req: MediaJobRequest, assetId: string, phase: "image" | "video", attempt: number): Promise<void> {
    let state: "pending" | "completed" | "failed";
    try {
      state = await this.deps.media.check(assetId);
    } catch (err) {
      if (attempt < 400) return this.deps.enqueuePoll(req, assetId, phase, attempt + 1); // transient status error
      state = "failed";
      await this.deps.media.fail(assetId, `status check failed: ${toErrorCode(err)}`);
    }
    if (state === "pending") return this.deps.enqueuePoll(req, assetId, phase, attempt + 1);
    if (!(await this.claim(`${assetId}:${state}`))) return; // another path already advanced

    if (phase === "image") {
      if (state === "failed") return this.imageFailed(req, new AppError("MEDIA_IMAGE_FAILED", "Image generation failed.", 502));
      const image = await this.deps.db.mediaAsset.findUniqueOrThrow({ where: { id: assetId } });
      const flag = await this.deps.media.fidelityCheck(req.analysisId, assetId, req.productImageUrl, image.providerUrl ?? image.mediaUrl!, req.productName);
      if (flag === "review_required") {
        await this.analyses.addWarning(req.analysisId, "MEDIA_FIDELITY", "The generated scene may differ from the real product; it is flagged for manual review.");
      }
      // Video from the generated scene (public fal URL); thumbnail = that scene.
      return this.startVideo(req, image.providerUrl ?? req.productImageUrl, image.mediaUrl);
    }

    // video phase
    if (state === "failed") {
      await this.analyses.addWarning(req.analysisId, "MEDIA_VIDEO_FAILED", "Video generation failed; the generated image is still available.");
      await this.analyses.setStage(req.analysisId, "generating_media", "failed");
    } else {
      await this.analyses.setStage(req.analysisId, "generating_media", "done");
    }
    await this.deps.enqueueReport(req.analysisId);
  }

  private async startVideo(req: MediaJobRequest, inputUrl: string, thumbnailUrl: string | null): Promise<void> {
    try {
      const r = await this.deps.media.start(req.analysisId, "video", req.videoPrompt, inputUrl);
      if (thumbnailUrl) await this.deps.db.mediaAsset.update({ where: { id: r.assetId }, data: { thumbnailUrl } });
      await this.deps.enqueuePoll(req, r.assetId, "video", 1, r.state === "submitted" ? undefined : 0);
    } catch (err) {
      logger.warn({ analysisId: req.analysisId, code: toErrorCode(err) }, "video submission failed");
      await this.analyses.addWarning(req.analysisId, "MEDIA_VIDEO_FAILED", "Video generation could not be started.");
      await this.analyses.setStage(req.analysisId, "generating_media", "failed");
      await this.deps.enqueueReport(req.analysisId);
    }
  }

  /** If the scene image fails, still try a video from the real product photo. */
  private async imageFailed(req: MediaJobRequest, err: unknown): Promise<void> {
    logger.warn({ analysisId: req.analysisId, code: toErrorCode(err) }, "image generation failed");
    await this.analyses.addWarning(req.analysisId, "MEDIA_IMAGE_FAILED", "Scene image generation failed; trying video from the original product photo.");
    await this.startVideo(req, req.productImageUrl, req.productImageUrl);
  }

  private async claim(key: string): Promise<boolean> {
    const ok = await getRedis().set(`aci:media:advance:${key}`, "1", "EX", 7 * 24 * 3600, "NX");
    return ok === "OK";
  }

  /** Called by the verified webhook route. */
  async onWebhook(body: { request_id?: string; status?: string; payload?: Record<string, unknown> | null; error?: string }): Promise<"ignored" | "accepted"> {
    if (!body.request_id) return "ignored";
    const asset = await this.deps.db.mediaAsset.findUnique({ where: { requestId: body.request_id } });
    if (!asset) return "ignored";
    if (asset.status === "completed" || asset.status === "failed") return "accepted"; // duplicate delivery
    if (body.status === "OK" && body.payload) await this.deps.media.complete(asset.id, body.payload);
    else await this.deps.media.fail(asset.id, `fal webhook error: ${body.error ?? "unknown"}`);
    return "accepted";
  }
}
