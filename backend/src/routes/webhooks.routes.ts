import express, { Router } from "express";
import type { MediaPipeline } from "../orchestrator/media.pipeline";
import type { FalWebhookVerifier } from "../services/fal.service";
import { AppError } from "../utils/errors";
import { logger } from "../utils/logger";

/**
 * fal webhook. The raw body is required for signature verification, so this
 * router installs its own raw parser and must be mounted before express.json().
 */
export function webhooksRouter(deps: { verifier: FalWebhookVerifier; pipeline: MediaPipeline }): Router {
  const r = Router();
  r.post("/fal", express.raw({ type: "*/*", limit: "2mb" }), async (req, res, next) => {
    try {
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
      const valid = await deps.verifier.verify(req.headers, raw);
      if (!valid) throw new AppError("WEBHOOK_INVALID", "Invalid webhook signature.", 401);
      let body: { request_id?: string; status?: string; payload?: Record<string, unknown> | null; error?: string };
      try {
        body = JSON.parse(raw.toString("utf8"));
      } catch {
        throw new AppError("WEBHOOK_INVALID", "Webhook body is not JSON.", 400);
      }
      const headerId = req.header("x-fal-webhook-request-id");
      if (headerId && body.request_id && headerId !== body.request_id && headerId !== (body as { gateway_request_id?: string }).gateway_request_id) {
        throw new AppError("WEBHOOK_INVALID", "Request id mismatch.", 400);
      }
      const result = await deps.pipeline.onWebhook(body);
      logger.info({ requestId: body.request_id, result }, "fal webhook processed");
      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });
  return r;
}
