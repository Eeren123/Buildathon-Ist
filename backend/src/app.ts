import express, { type Express } from "express";
import type { Redis } from "ioredis";
import pinoHttp from "pino-http";
import swaggerUi from "swagger-ui-express";
import type { PrismaClient } from "../generated/prisma/client";
import { AnalysisController } from "./controllers/analysis.controller";
import { buildOpenApiDocument } from "./docs/openapi";
import { errorHandler, notFound } from "./middleware/error.middleware";
import { apiLimiter } from "./middleware/rate-limit.middleware";
import { cors, requestId, securityHeaders } from "./middleware/security.middleware";
import type { MediaPipeline } from "./orchestrator/media.pipeline";
import { analysesRouter } from "./routes/analyses.routes";
import { healthRouter } from "./routes/health.routes";
import { webhooksRouter } from "./routes/webhooks.routes";
import type { FalWebhookVerifier } from "./services/fal.service";
import { logger } from "./utils/logger";

export interface AppDeps {
  db: PrismaClient;
  redis: () => Redis;
  createSubscriber: () => Redis;
  enqueueAnalysis: (analysisId: string) => Promise<void>;
  webhookVerifier: FalWebhookVerifier;
  mediaPipeline: MediaPipeline;
}

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(requestId);
  app.use(pinoHttp({ logger, customProps: (req) => ({ requestId: (req as express.Request).requestId }), autoLogging: { ignore: (req) => req.url === "/health" } }));
  app.use(securityHeaders);
  app.use(cors);

  // Webhooks need the raw body → mounted before the JSON parser.
  app.use("/api/v1/webhooks", webhooksRouter({ verifier: deps.webhookVerifier, pipeline: deps.mediaPipeline }));
  app.use(express.json({ limit: "16kb" }));

  app.use("/health", healthRouter({ db: deps.db, redis: deps.redis }));
  const openapi = buildOpenApiDocument();
  app.get("/openapi.json", (_req, res) => res.json(openapi));
  app.use("/docs", swaggerUi.serve, swaggerUi.setup(openapi, { customSiteTitle: "AI Commerce Intelligence API" }));

  const controller = new AnalysisController({ db: deps.db, enqueueAnalysis: deps.enqueueAnalysis, createSubscriber: deps.createSubscriber });
  app.use("/api/v1/analyses", apiLimiter, analysesRouter(controller));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
