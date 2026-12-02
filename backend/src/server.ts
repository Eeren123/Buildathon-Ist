import { createApp } from "./app";
import { disconnectPrisma } from "./config/database";
import { env, integrations } from "./config/env";
import { closeRedis, createRedis, getRedis } from "./config/redis";
import { buildContainer } from "./container";
import { closeAnalysisQueue, enqueueAnalysis } from "./queues/analysis.queue";
import { closeMediaQueue } from "./queues/media.queue";
import { logger } from "./utils/logger";
import { hashApiKey } from "./middleware/auth.middleware";

const c = buildContainer();
const app = createApp({
  db: c.db,
  redis: getRedis,
  createSubscriber: () => createRedis("sse-subscriber"),
  enqueueAnalysis,
  webhookVerifier: c.webhookVerifier,
  mediaPipeline: c.mediaPipeline,
});

/**
 * Deployment bootstrap: when BOOTSTRAP_API_KEY (aci_…) is set, make sure a user owns it, so the
 * frontend proxy can call the API without a manual `user:create` step on the host. Only the hash is stored.
 */
async function bootstrapApiKey() {
  const key = process.env.BOOTSTRAP_API_KEY?.trim();
  if (!key) return;
  if (!key.startsWith("aci_") || key.length < 24) {
    logger.warn("BOOTSTRAP_API_KEY ignored: it must start with aci_ and be at least 24 characters");
    return;
  }
  const hash = hashApiKey(key);
  await c.db.user.upsert({
    where: { email: "frontend@context.io" },
    create: { email: "frontend@context.io", apiKeyHash: hash, apiKeyPrefix: key.slice(0, 8) },
    update: { apiKeyHash: hash, apiKeyPrefix: key.slice(0, 8) },
  });
  logger.info("bootstrap API key ready");
}
void bootstrapApiKey().catch((err) => logger.error({ err }, "bootstrap API key failed"));

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, integrations: { wiro: integrations.wiro(), scrapedo: integrations.scrapedo(), fal: integrations.fal(), s3: integrations.s3() } }, "API listening");
});
server.headersTimeout = 65_000;

async function shutdown(signal: string) {
  logger.info({ signal }, "shutting down API");
  server.close();
  await Promise.allSettled([closeAnalysisQueue(), closeMediaQueue(), closeRedis(), disconnectPrisma()]);
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
