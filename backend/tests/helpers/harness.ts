import { getPrisma } from "../../src/config/database";
import { AnalysisOrchestrator, type MediaJobRequest } from "../../src/orchestrator/analysis.orchestrator";
import { MediaPipeline } from "../../src/orchestrator/media.pipeline";
import { AnalysisRepository } from "../../src/repositories/analysis.repository";
import { UsageRepository } from "../../src/repositories/usage.repository";
import { MediaService } from "../../src/services/media.service";
import { fakeMediaFetch, MockLlmClient, MockMediaClient, MockScrapeClient } from "./mocks";
import { defaultHandlers } from "./llm-handlers";
import { PAGES, SEARCH_RESULTS } from "../fixtures/pages";

/**
 * In-process harness: the BullMQ hand-offs (media start/poll, report) are executed
 * directly so a full analysis runs synchronously inside a test.
 */
export function buildHarness(opts: {
  pages?: Record<string, string>;
  search?: typeof SEARCH_RESULTS;
  llmFail?: string[];
  media?: ConstructorParameters<typeof MockMediaClient>[0];
  handlers?: Partial<typeof defaultHandlers>;
} = {}) {
  const db = getPrisma();
  const scraper = new MockScrapeClient(opts.pages ?? PAGES, opts.search ?? SEARCH_RESULTS);
  const llm = new MockLlmClient({ ...defaultHandlers, ...(opts.handlers ?? {}) } as typeof defaultHandlers, opts.llmFail);
  const fal = new MockMediaClient(opts.media);
  const usage = new UsageRepository(db);
  const media = new MediaService(db, fal, llm, (id, rec) => usage.sink(id, () => new Map()).llm(rec), fakeMediaFetch);
  const tasks: (() => Promise<void>)[] = [];
  let orchestrator!: AnalysisOrchestrator;
  const pipeline = new MediaPipeline({
    db,
    media,
    enqueuePoll: async (req, assetId, phase, attempt) => void tasks.push(() => pipeline.poll(req, assetId, phase, attempt)),
    enqueueReport: async (id) => void tasks.push(() => orchestrator.reportAndFinalize(id)),
  });
  orchestrator = new AnalysisOrchestrator({
    db,
    llm,
    scraper,
    enqueueMedia: async (req: MediaJobRequest) => void tasks.push(() => pipeline.start(req)),
    enqueueReport: async (id) => void tasks.push(() => orchestrator.reportAndFinalize(id)),
  });

  async function runToEnd(analysisId: string) {
    await orchestrator.run(analysisId);
    let guard = 0;
    while (tasks.length && guard++ < 100) await tasks.shift()!();
  }
  return { db, scraper, llm, fal, media, pipeline, orchestrator, runToEnd, repo: new AnalysisRepository(db) };
}
