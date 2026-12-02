import { createHash } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client";
import { env } from "../config/env";
import { SECURITY_RULES } from "../prompts/shared.prompt";
import { AppError } from "../utils/errors";
import { logger } from "../utils/logger";
import { assertSafePublicUrl } from "../utils/url-guard";
import type { MediaClient } from "./fal.service";
import { getStorage } from "./storage.service";
import type { LlmClient, LlmUsageRecord } from "./wiro.service";

/**
 * fal Media Service (seller mode only).
 *   1. real product photo + Decision-Agent prompt → image-edit model (usage scene)
 *   2. scene image → image-to-video model (5–8 s), queued asynchronously
 *   3. completion via fal webhook (signed) or status polling; files copied to object storage
 *   4. Wiro vision check flags scenes that deviate from the real product
 * Successful outputs are reused for identical (model, input image, prompt) within MEDIA_REUSE_TTL_HOURS.
 */

export type MediaType = "image" | "video";

const PRODUCT_LOCK =
  "Keep the product exactly as in the reference photo: identical shape, proportions, color, materials, buttons, ports, logos and printed text. Do not add, remove or alter any part of the product. No text overlays, no watermarks.";

export function buildModelInput(mediaType: MediaType, model: string, prompt: string, imageUrl: string): Record<string, unknown> {
  const fullPrompt = `${prompt.trim()}\n\n${PRODUCT_LOCK}`;
  if (mediaType === "image") {
    // Verified contracts: nano-banana/edit & seedream/edit take image_urls[]; flux kontext takes image_url.
    const usesArray = /nano-banana|seedream|gemini|flux-2|qwen-image/.test(model);
    return usesArray
      ? { prompt: fullPrompt, image_urls: [imageUrl], num_images: 1, output_format: "png" }
      : { prompt: fullPrompt, image_url: imageUrl, num_images: 1 };
  }
  const input: Record<string, unknown> = {
    prompt: `${prompt.trim()} Smooth, slow camera motion. ${PRODUCT_LOCK}`,
    image_url: imageUrl,
    duration: String(env.FAL_VIDEO_DURATION_SECONDS),
  };
  if (/kling/.test(model)) input.negative_prompt = "deformed product, extra parts, changed logo, text, watermark, blur, distortion";
  return input;
}

export function mediaCacheKey(model: string, imageUrl: string, prompt: string): string {
  return createHash("sha256").update(`${model}\n${imageUrl}\n${prompt}`).digest("hex");
}

export function statusUrlFor(model: string, requestId: string): { statusUrl: string; responseUrl: string } {
  const app = model.split("/").slice(0, 2).join("/");
  return {
    statusUrl: `${env.FAL_QUEUE_BASE_URL}/${app}/requests/${requestId}/status`,
    responseUrl: `${env.FAL_QUEUE_BASE_URL}/${app}/requests/${requestId}`,
  };
}

const fidelitySchema = z.object({
  sameProduct: z.boolean(),
  differences: z.array(z.string()),
  addedElements: z.array(z.string()),
});

export class MediaService {
  constructor(
    private readonly db: PrismaClient,
    private readonly fal: MediaClient,
    private readonly llm: LlmClient,
    private readonly onLlmUsage: (analysisId: string, rec: LlmUsageRecord) => Promise<void>,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  webhookUrl(): string | undefined {
    if (!env.PUBLIC_BASE_URL || !env.PUBLIC_BASE_URL.startsWith("https://")) return undefined;
    return `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/api/v1/webhooks/fal`;
  }

  /**
   * Start (or reuse) one media asset. Idempotent per (analysis, mediaType):
   * a retried job never submits a second paid request.
   */
  async start(analysisId: string, mediaType: MediaType, prompt: string, inputImageUrl: string): Promise<{ assetId: string; state: "submitted" | "reused" | "existing" }> {
    const model = mediaType === "image" ? env.FAL_IMAGE_MODEL : env.FAL_VIDEO_MODEL;
    const existing = await this.db.mediaAsset.findUnique({ where: { analysisId_mediaType: { analysisId, mediaType } } });
    if (existing && existing.status !== "failed") return { assetId: existing.id, state: "existing" };

    await assertSafePublicUrl(inputImageUrl); // never hand internal URLs to fal
    const cacheKey = mediaCacheKey(model, inputImageUrl, prompt);
    const since = new Date(Date.now() - env.MEDIA_REUSE_TTL_HOURS * 3_600_000);
    const reusable = env.MEDIA_REUSE_TTL_HOURS > 0
      ? await this.db.mediaAsset.findFirst({ where: { cacheKey, status: "completed", completedAt: { gte: since } }, orderBy: { completedAt: "desc" } })
      : null;

    const base = { analysisId, mediaType, model, prompt, inputImageUrl, cacheKey };
    if (reusable) {
      const data = {
        ...base,
        status: "reused",
        providerUrl: reusable.providerUrl,
        mediaUrl: reusable.mediaUrl,
        thumbnailUrl: reusable.thumbnailUrl,
        width: reusable.width,
        height: reusable.height,
        durationSeconds: reusable.durationSeconds,
        costUsd: 0,
        costSource: "reported" as const, // no new provider charge
        reusedFromId: reusable.id,
        fidelityFlag: reusable.fidelityFlag,
        completedAt: new Date(),
        requestId: null,
        errorMessage: null,
      };
      const row = existing
        ? await this.db.mediaAsset.update({ where: { id: existing.id }, data })
        : await this.db.mediaAsset.create({ data });
      return { assetId: row.id, state: "reused" };
    }

    const row = existing
      ? await this.db.mediaAsset.update({ where: { id: existing.id }, data: { ...base, status: "pending", requestId: null, errorMessage: null } })
      : await this.db.mediaAsset.create({ data: { ...base, status: "pending" } });
    try {
      const submitted = await this.fal.submit(model, buildModelInput(mediaType, model, prompt, inputImageUrl), this.webhookUrl());
      await this.db.mediaAsset.update({ where: { id: row.id }, data: { requestId: submitted.requestId, status: "in_queue" } });
      return { assetId: row.id, state: "submitted" };
    } catch (err) {
      await this.db.mediaAsset.update({ where: { id: row.id }, data: { status: "failed", errorMessage: safeMessage(err) } });
      throw new AppError(mediaType === "image" ? "MEDIA_IMAGE_FAILED" : "MEDIA_VIDEO_FAILED", `fal ${mediaType} submission failed.`, 502, { internal: err });
    }
  }

  /** Check one asset. Returns the terminal state or "pending". Safe to call repeatedly (poll + webhook). */
  async check(assetId: string): Promise<"pending" | "completed" | "failed"> {
    const asset = await this.db.mediaAsset.findUnique({ where: { id: assetId } });
    if (!asset) throw new AppError("NOT_FOUND", "Media asset not found.", 404);
    if (asset.status === "completed" || asset.status === "reused") return "completed";
    if (asset.status === "failed") return "failed";
    if (!asset.requestId) return "pending";

    const { statusUrl, responseUrl } = statusUrlFor(asset.model, asset.requestId);
    const st = await this.fal.status(statusUrl);
    if (st.status !== "COMPLETED") {
      await this.db.mediaAsset.update({ where: { id: assetId }, data: { status: st.status === "IN_PROGRESS" ? "in_progress" : "in_queue" } });
      if (Date.now() - asset.createdAt.getTime() > env.FAL_MAX_WAIT_MS) {
        await this.db.mediaAsset.update({ where: { id: assetId }, data: { status: "failed", errorMessage: "Timed out waiting for fal." } });
        return "failed";
      }
      return "pending";
    }
    if (st.error) {
      await this.db.mediaAsset.update({ where: { id: assetId }, data: { status: "failed", errorMessage: `${st.errorType ?? "error"}: ${st.error}`.slice(0, 500) } });
      return "failed";
    }
    const result = await this.fal.result<Record<string, unknown>>(responseUrl);
    return this.complete(assetId, result);
  }

  /** Persist a completed fal payload (from the result endpoint or a verified webhook). */
  async complete(assetId: string, payload: Record<string, unknown>): Promise<"completed" | "failed"> {
    const asset = await this.db.mediaAsset.findUniqueOrThrow({ where: { id: assetId } });
    if (asset.status === "completed") return "completed";
    const file =
      asset.mediaType === "image"
        ? ((payload.images as { url?: string; width?: number; height?: number }[] | undefined)?.[0] ?? (payload.image as { url?: string } | undefined))
        : (payload.video as { url?: string } | undefined);
    if (!file?.url) {
      await this.db.mediaAsset.update({ where: { id: assetId }, data: { status: "failed", errorMessage: "fal result did not contain a media URL." } });
      return "failed";
    }
    let storedUrl: string = file.url;
    try {
      storedUrl = await this.copyToStorage(asset.analysisId, assetId, file.url, asset.mediaType as MediaType);
    } catch (err) {
      logger.warn({ assetId, err: safeMessage(err) }, "could not copy media to storage; keeping provider URL");
    }
    const price = await this.fal.unitPrice(asset.model);
    const cost = price && price.currency === "USD" ? price.unitPrice * (/^seconds?$/.test(price.unit) ? env.FAL_VIDEO_DURATION_SECONDS : 1) : null;
    await this.db.mediaAsset.update({
      where: { id: assetId },
      data: {
        status: "completed",
        providerUrl: file.url,
        mediaUrl: storedUrl,
        width: (file as { width?: number }).width ?? null,
        height: (file as { height?: number }).height ?? null,
        durationSeconds: asset.mediaType === "video" ? env.FAL_VIDEO_DURATION_SECONDS : null,
        costUsd: cost,
        costSource: cost === null ? "unknown" : "estimated", // from fal pricing API unit price
        completedAt: new Date(),
      },
    });
    return "completed";
  }

  async fail(assetId: string, message: string): Promise<void> {
    await this.db.mediaAsset.updateMany({ where: { id: assetId, status: { notIn: ["completed", "reused"] } }, data: { status: "failed", errorMessage: message.slice(0, 500) } });
  }

  private async copyToStorage(analysisId: string, assetId: string, url: string, mediaType: MediaType): Promise<string> {
    await assertSafePublicUrl(url);
    const res = await this.fetchFn(url, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
    const type = res.headers.get("content-type") ?? (mediaType === "image" ? "image/png" : "video/mp4");
    if (!/^(image|video)\//.test(type)) throw new Error(`unexpected content type ${type}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 150 * 1024 * 1024) throw new Error("media file too large");
    const ext = type.includes("png") ? "png" : type.includes("jpeg") ? "jpg" : type.includes("webp") ? "webp" : type.includes("mp4") ? "mp4" : "bin";
    const stored = await getStorage().put(`media/${analysisId}/${assetId}.${ext}`, buf, type);
    return stored.publicUrl ?? `/api/v1/analyses/${analysisId}/media/${assetId}/content`;
  }

  /** Wiro vision check: does the generated scene still show the same product? */
  async fidelityCheck(analysisId: string, assetId: string, originalImageUrl: string, generatedUrl: string, productName: string): Promise<string> {
    try {
      const { data } = await this.llm.generateJson({
        agentName: "media_fidelity",
        model: env.WIRO_MODEL_PRODUCT,
        system: `You compare a real product photo (image 1) with an AI-generated marketing scene (image 2).\n${SECURITY_RULES}\nAnswer whether image 2 shows the SAME product with the same design, color, materials, logos and parts. List concrete differences and any parts/text added to the product. Background and props do not count as differences.`,
        user: `Product: ${productName}`,
        images: [originalImageUrl, generatedUrl],
        schema: fidelitySchema,
        schemaName: "media_fidelity",
        maxOutputTokens: 1_000,
        onUsage: (u) => this.onLlmUsage(analysisId, u),
      });
      const flag = data.sameProduct && data.addedElements.length === 0 ? "consistent" : "review_required";
      await this.db.mediaAsset.update({
        where: { id: assetId },
        data: { fidelityFlag: flag, errorMessage: flag === "review_required" ? `Fidelity: ${[...data.differences, ...data.addedElements].join("; ")}`.slice(0, 500) : null },
      });
      return flag;
    } catch {
      await this.db.mediaAsset.update({ where: { id: assetId }, data: { fidelityFlag: "not_checked" } });
      return "not_checked";
    }
  }
}

function safeMessage(err: unknown): string {
  return err instanceof AppError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message.slice(0, 300) : "unknown error";
}
