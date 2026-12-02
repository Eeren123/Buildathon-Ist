import { randomUUID } from "node:crypto";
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

/** Keep only the request fields: job data from an earlier job (kind, assetId…) must never leak into a new job. */
function requestOnly(req: MediaJobRequest): MediaJobRequest {
  const { analysisId, productImageUrl, productName, imagePrompt, videoPrompt } = req;
  return { analysisId, productImageUrl, productName, imagePrompt, videoPrompt };
}

export async function enqueueMediaStart(req: MediaJobRequest): Promise<void> {
  // Fixed id: starting media twice for one analysis is ignored by BullMQ.
  await getMediaQueue().add("start", { ...requestOnly(req), kind: "start" }, { jobId: `media-start-${req.analysisId}` });
}

export async function enqueueMediaPoll(req: MediaJobRequest, assetId: string, phase: "image" | "video", attempt: number, delayMs = env.FAL_POLL_INTERVAL_MS): Promise<void> {
  // Unique id per poll: a repeated attempt number (e.g. after a resume) must not be dropped as a duplicate.
  await getMediaQueue().add("poll", { ...requestOnly(req), kind: "poll", assetId, phase, attempt }, { jobId: `media-poll-${assetId}-${attempt}-${randomUUID()}`, delay: delayMs });
}

export async function closeMediaQueue(): Promise<void> {
  await queue?.close();
  queue = undefined;
}
