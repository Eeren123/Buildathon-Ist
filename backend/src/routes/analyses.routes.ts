import { Router } from "express";
import type { AnalysisController } from "../controllers/analysis.controller";
import { requireAuth } from "../middleware/auth.middleware";
import { createAnalysisLimiter } from "../middleware/rate-limit.middleware";
import { validateBody } from "../middleware/validation.middleware";
import { createAnalysisRequest } from "../schemas/api.schema";

export function analysesRouter(c: AnalysisController): Router {
  const r = Router();
  r.post("/", requireAuth(), createAnalysisLimiter, validateBody(createAnalysisRequest), c.create);
  r.get("/:id", requireAuth(), c.get);
  r.get("/:id/events", requireAuth({ allowQueryToken: true }), c.events);
  r.get("/:id/metrics", requireAuth(), c.metrics);
  r.get("/:id/report", requireAuth(), c.report);
  r.get("/:id/media/:mediaId/content", requireAuth(), c.mediaContent);
  return r;
}
