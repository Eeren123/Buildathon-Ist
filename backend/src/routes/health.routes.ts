import { Router } from "express";
import type { Redis } from "ioredis";
import type { PrismaClient } from "../../generated/prisma/client";
import { integrations } from "../config/env";
import { getStorage } from "../services/storage.service";

export function healthRouter(deps: { db: PrismaClient; redis: () => Redis }): Router {
  const r = Router();
  r.get("/", async (_req, res) => {
    const timeout = <T>(p: Promise<T>) => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 3_000))]);
    const database = await timeout(deps.db.$queryRaw`SELECT 1`).then(() => "ok" as const, () => "error" as const);
    const redis = await timeout(deps.redis().ping()).then(() => "ok" as const, () => "error" as const);
    const ok = database === "ok" && redis === "ok";
    res.status(ok ? 200 : 503).json({
      status: ok ? "ok" : "degraded",
      checks: { database, redis },
      integrations: { wiro: integrations.wiro(), scrapedo: integrations.scrapedo(), fal: integrations.fal(), objectStorage: getStorage().kind },
      version: process.env.npm_package_version ?? "0.1.0",
    });
  });
  return r;
}
