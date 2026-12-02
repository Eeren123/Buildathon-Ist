import { Queue } from "bullmq";
import { env } from "../config/env";
import { createRedis } from "../config/redis";
import type { MediaJobRequest } from "../orchestrator/analysis.orchestrator";

export const MEDIA_QUEUE = "aci-media";

export type MediaJobData =
  | ({ kind: "start" } & MediaJobRequest)
  | ({ kind: "poll"; assetId: string; phase: "image" | "video"; attempt: number } & MediaJobRequest);

let queue: Queue<MediaJobData> | undefined;

export function getMediaQueue(): Queue<MediaJobData> {
  queue ??= new Queue<MediaJobData>(MEDIA_QUEUE, {
    connection: createRedis("media-queue"),
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: { age: 24 * 3600 },
      removeOnFail: { age: 7 * 24 * 3600 },
    },
  });
  return queue;
}

export async function enqueueMediaStart(req: MediaJobRequest): Promise<void> {
  await getMediaQueue().add("start", { kind: "start", ...req }, { jobId: `media-start-${req.analysisId}` });
}

export async function enqueueMediaPoll(req: MediaJobRequest, assetId: string, phase: "image" | "video", attempt: number, delayMs = env.FAL_POLL_INTERVAL_MS): Promise<void> {
  await getMediaQueue().add("poll", { kind: "poll", ...req, assetId, phase, attempt }, { jobId: `media-poll-${assetId}-${attempt}`, delay: delayMs });
}

export async function closeMediaQueue(): Promise<void> {
  await queue?.close();
  queue = undefined;
}
