import { Worker, type Job } from "bullmq";
import { env } from "../../config/env";
import { createRedis } from "../../config/redis";
import type { Container } from "../../container";
import { logger } from "../../utils/logger";
import { ANALYSIS_QUEUE, type AnalysisJobData } from "../analysis.queue";
import { MEDIA_QUEUE, type MediaJobData } from "../media.queue";

/** Starts the analysis and media workers. Long-running work never runs in the API process. */
export function startWorkers(c: Container): Worker[] {
  const analysis = new Worker<AnalysisJobData>(
    ANALYSIS_QUEUE,
    async (job: Job<AnalysisJobData>) => {
      const finalAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      if (job.name === "run") return c.orchestrator.run(job.data.analysisId, { finalAttempt });
      if (job.name === "report") return c.orchestrator.reportAndFinalize(job.data.analysisId);
      logger.warn({ name: job.name }, "unknown analysis job");
    },
    { connection: createRedis("analysis-worker"), concurrency: env.ANALYSIS_WORKER_CONCURRENCY, lockDuration: 10 * 60_000 },
  );

  const media = new Worker<MediaJobData>(
    MEDIA_QUEUE,
    async (job: Job<MediaJobData>) => {
      const d = job.data;
      if (d.kind === "start") return c.mediaPipeline.start(d);
      return c.mediaPipeline.poll(d, d.assetId, d.phase, d.attempt);
    },
    { connection: createRedis("media-worker"), concurrency: 5 },
  );

  for (const w of [analysis, media]) {
    w.on("failed", (job, err) => logger.error({ queue: w.name, jobId: job?.id, attempts: job?.attemptsMade, err: err.message }, "job failed"));
    w.on("error", (err) => logger.error({ queue: w.name, err: err.message }, "worker error"));
  }
  return [analysis, media];
}
