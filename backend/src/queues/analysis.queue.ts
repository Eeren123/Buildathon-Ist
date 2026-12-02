import { Queue } from "bullmq";
import { createRedis } from "../config/redis";

export const ANALYSIS_QUEUE = "aci-analysis";

export type AnalysisJobData = { analysisId: string };

let queue: Queue<AnalysisJobData> | undefined;

export function getAnalysisQueue(): Queue<AnalysisJobData> {
  queue ??= new Queue<AnalysisJobData>(ANALYSIS_QUEUE, {
    connection: createRedis("analysis-queue"),
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: { age: 24 * 3600 }, // keep ids for a day so duplicate jobIds are ignored
      removeOnFail: { age: 7 * 24 * 3600 },
    },
  });
  return queue;
}

/** jobId = analysis id → duplicate submissions are ignored by BullMQ (idempotent enqueue). */
export async function enqueueAnalysis(analysisId: string): Promise<void> {
  await getAnalysisQueue().add("run", { analysisId }, { jobId: `run-${analysisId}` });
}

export async function enqueueReport(analysisId: string): Promise<void> {
  await getAnalysisQueue().add("report", { analysisId }, { jobId: `report-${analysisId}` });
}

export async function closeAnalysisQueue(): Promise<void> {
  await queue?.close();
  queue = undefined;
}
