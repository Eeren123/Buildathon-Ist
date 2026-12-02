import { disconnectPrisma } from "./config/database";
import { integrations } from "./config/env";
import { closeRedis } from "./config/redis";
import { buildContainer } from "./container";
import { closeAnalysisQueue } from "./queues/analysis.queue";
import { closeMediaQueue } from "./queues/media.queue";
import { startWorkers } from "./queues/workers";
import { logger } from "./utils/logger";

const container = buildContainer();
const workers = startWorkers(container);
logger.info(
  { wiro: integrations.wiro(), scrapedo: integrations.scrapedo(), fal: integrations.fal(), s3: integrations.s3() },
  "workers started (integration flags show which API keys are configured)",
);

async function shutdown(signal: string) {
  logger.info({ signal }, "shutting down workers");
  await Promise.allSettled(workers.map((w) => w.close()));
  await Promise.allSettled([closeAnalysisQueue(), closeMediaQueue(), closeRedis(), disconnectPrisma()]);
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
