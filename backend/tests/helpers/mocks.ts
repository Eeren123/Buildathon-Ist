/**
 * MOCK adapters for tests only. They implement the same interfaces as the real
 * Wiro / Scrape.do / fal adapters so the pipeline can be exercised without API keys.
 * Results produced with these mocks are never presented as real integrations.
 */
import type { MediaClient, StatusResult, SubmitResult } from "../../src/services/fal.service";
import type { ScrapeClient, ScrapeResult, SearchResult } from "../../src/services/scrape.service";
import type { JsonCallRequest, LlmClient, LlmUsageRecord } from "../../src/services/wiro.service";
import { AppError } from "../../src/utils/errors";

export class MockScrapeClient implements ScrapeClient {
  calls: string[] = [];
  searches: string[] = [];
  constructor(
    private readonly pages: Record<string, string>,
    private readonly searchResults: SearchResult["results"] = [],
  ) {}
  async scrape(url: string): Promise<ScrapeResult> {
    this.calls.push(url);
    const html = this.pages[url];
    const attempt = { method: "normal" as const, requestUrl: url, httpStatus: html ? 200 : 404, targetStatus: html ? 200 : 404, creditsUsed: 1, latencyMs: 5, ok: Boolean(html) };
    if (!html) {
      const err = new AppError("SCRAPE_BLOCKED", "Target responded with HTTP 404.", 502);
      (err.options as { details?: unknown }).details = { attempts: [attempt] };
      throw err;
    }
    return { url, resolvedUrl: url, html, method: "normal", targetStatus: 200, capturedAt: new Date(), attempts: [attempt] };
  }
  async search(query: string): Promise<SearchResult> {
    this.searches.push(query);
    return { query, results: this.searchResults, attempt: { method: "google_search", requestUrl: `google:${query}`, httpStatus: 200, targetStatus: 200, creditsUsed: 10, latencyMs: 5, ok: true } };
  }
}

type Handler = (req: JsonCallRequest<unknown>) => unknown;

export class MockLlmClient implements LlmClient {
  calls: { agent: string; schema: string; images?: string[] }[] = [];
  constructor(private readonly handlers: Record<string, Handler>, private readonly failSchemas: string[] = []) {}
  async generateJson<T>(req: JsonCallRequest<T>): Promise<{ data: T; usage: LlmUsageRecord }> {
    this.calls.push({ agent: req.agentName, schema: req.schemaName, images: req.images });
    const usage: LlmUsageRecord = {
      agentName: req.agentName,
      provider: "wiro",
      model: `mock/${req.model}`,
      inputTokens: 1000,
      outputTokens: 200,
      reasoningTokens: 0,
      costUsd: 0.001,
      costSource: "reported",
      latencyMs: 10,
      status: "success",
    };
    if (this.failSchemas.includes(req.schemaName)) {
      await req.onUsage?.({ ...usage, status: "error", costUsd: null, costSource: "unknown", errorCode: "HTTP_500" });
      throw new AppError("LLM_FAILED", "mock failure", 502);
    }
    const handler = this.handlers[req.schemaName];
    if (!handler) throw new Error(`MockLlmClient: no handler for schema ${req.schemaName}`);
    const data = req.schema.parse(handler(req as JsonCallRequest<unknown>)); // mocks must satisfy the real schemas
    await req.onUsage?.(usage);
    return { data, usage };
  }
}

export class MockMediaClient implements MediaClient {
  submits: { model: string; input: Record<string, unknown>; webhook?: string }[] = [];
  constructor(private readonly opts: { failImage?: boolean; failVideo?: boolean } = {}) {}
  async submit(model: string, input: Record<string, unknown>, webhook?: string): Promise<SubmitResult> {
    this.submits.push({ model, input, webhook });
    const id = `req-${this.submits.length}-${model.includes("video") ? "video" : "image"}`;
    return { requestId: id, statusUrl: `https://queue.fal.run/x/requests/${id}/status`, responseUrl: `https://queue.fal.run/x/requests/${id}` };
  }
  async status(statusUrl: string): Promise<StatusResult> {
    const isVideo = statusUrl.includes("video");
    if ((isVideo && this.opts.failVideo) || (!isVideo && this.opts.failImage)) return { status: "COMPLETED", error: "mock failure", errorType: "internal_error" };
    return { status: "COMPLETED" };
  }
  async result<T>(responseUrl: string): Promise<T> {
    return (responseUrl.includes("video")
      ? { video: { url: "https://v3.fal.media/files/mock/clip.mp4" } }
      : { images: [{ url: "https://v3.fal.media/files/mock/scene.png", width: 1024, height: 1024 }], description: "" }) as T;
  }
  async unitPrice(model: string) {
    return model.includes("video") ? { unitPrice: 0.07, unit: "second", currency: "USD" } : { unitPrice: 0.039, unit: "image", currency: "USD" };
  }
}

/** Fake fetch for media downloads (returns a tiny PNG / MP4 header). */
export const fakeMediaFetch: typeof fetch = async (input) => {
  const url = String(input);
  const isVideo = url.endsWith(".mp4");
  const body = isVideo ? Buffer.from("0000001866747970", "hex") : Buffer.from("89504e470d0a1a0a", "hex");
  return new Response(body, { status: 200, headers: { "content-type": isVideo ? "video/mp4" : "image/png" } });
};
