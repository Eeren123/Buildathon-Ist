import { createApp } from "./app";
import { disconnectPrisma } from "./config/database";
import { env, integrations } from "./config/env";
import { closeRedis, createRedis, getRedis } from "./config/redis";
import { buildContainer } from "./container";
import { closeAnalysisQueue, enqueueAnalysis } from "./queues/analysis.queue";
import { closeMediaQueue } from "./queues/media.queue";
import { logger } from "./utils/logger";

const c = buildContainer();
const app = createApp({
  db: c.db,
  redis: getRedis,
  createSubscriber: () => createRedis("sse-subscriber"),
  enqueueAnalysis,
  webhookVerifier: c.webhookVerifier,
  mediaPipeline: c.mediaPipeline,
});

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
