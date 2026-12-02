import { getPrisma } from "./config/database";
import { AnalysisOrchestrator } from "./orchestrator/analysis.orchestrator";
import { MediaPipeline } from "./orchestrator/media.pipeline";
import { enqueueReport } from "./queues/analysis.queue";
import { enqueueMediaPoll, enqueueMediaStart } from "./queues/media.queue";
import { UsageRepository } from "./repositories/usage.repository";
import { createMediaClient, FalWebhookVerifier } from "./services/fal.service";
import { MediaService } from "./services/media.service";
import { createScrapeClient } from "./services/scrape.service";
import { createLlmClient } from "./services/wiro.service";

/** Composition root: wires real adapters (or loud "not configured" adapters when keys are missing). */
export function buildContainer() {
  const db = getPrisma();
  const llm = createLlmClient();
  const scraper = createScrapeClient();
  const fal = createMediaClient();
  const usage = new UsageRepository(db);
  const media = new MediaService(db, fal, llm, (analysisId, rec) => usage.sink(analysisId, () => new Map()).llm(rec));
  const orchestrator = new AnalysisOrchestrator({ db, llm, scraper, enqueueMedia: enqueueMediaStart, enqueueReport });
  const mediaPipeline = new MediaPipeline({ db, media, enqueuePoll: enqueueMediaPoll, enqueueReport });
  return { db, llm, scraper, fal, media, orchestrator, mediaPipeline, webhookVerifier: new FalWebhookVerifier() };
}

export type Container = ReturnType<typeof buildContainer>;
