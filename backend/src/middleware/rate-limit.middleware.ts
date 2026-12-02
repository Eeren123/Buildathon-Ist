import type { Request } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { env } from "../config/env";

const errorBody = { error: { code: "RATE_LIMITED", message: "Too many requests, please slow down." } };

/** General per-IP limiter for all API routes. */
export const apiLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_MAX,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: errorBody,
});

/** Analysis creation is expensive: limit per authenticated user per hour. */
export const createAnalysisLimiter = rateLimit({
  windowMs: 60 * 60_000,
  limit: env.ANALYSIS_CREATE_LIMIT_PER_HOUR,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (req: Request) => req.user?.id ?? ipKeyGenerator(req.ip ?? "unknown"),
  message: errorBody,
});
