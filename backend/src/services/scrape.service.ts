import { env, integrations } from "../config/env";
import { AppError } from "../utils/errors";
import { logger, scrubUrl } from "../utils/logger";
import { withRetry } from "../utils/retry";

/**
 * Scrape.do adapter (https://scrape.do/documentation/).
 *
 * Verified API facts used here:
 *  - GET https://api.scrape.do/?token=TOKEN&url=ENCODED_URL
 *  - render=true (headless browser), super=true (residential/mobile), geoCode, timeout (5000–120000 ms)
 *  - Base credits: normal 1, render 5, super 10, super+render 25 (some domains apply defaults server-side)
 *  - Authoritative per-request cost: `Scrape.do-Request-Cost`; `Scrape.do-Remaining-Credits`;
 *    `Scrape.do-Initial-Status-Code`; `Scrape.do-Resolved-Url`
 *  - Status: 2xx/404/target-400 are billed; 401 (no credits), 429 (concurrency), 502 (retry), 510 are not
 *  - Google Search plugin: GET https://api.scrape.do/plugin/google/search?token=&q=&gl=&hl=&google_domain=
 *    (10 credits). `cache` defaults to true (6h reuse) — we send cache=false to keep data live.
 */

export type ScrapeMethod = "normal" | "render" | "super" | "super_render";

export interface ScrapeAttempt {
  method: ScrapeMethod | "google_search";
  requestUrl: string;
  httpStatus: number | null;
  targetStatus: number | null;
  creditsUsed: number | null;
  latencyMs: number;
  ok: boolean;
  error?: string;
}

export interface ScrapeResult {
  url: string;
  resolvedUrl: string;
  html: string;
  method: ScrapeMethod;
  targetStatus: number | null;
  capturedAt: Date;
  attempts: ScrapeAttempt[];
}

export interface SearchResult {
  query: string;
  results: { title: string; link: string; snippet: string; source: string | null; position: number }[];
  attempt: ScrapeAttempt;
}

export interface ScrapeClient {
  scrape(url: string, opts?: { escalate?: boolean; needsContent?: (html: string) => boolean }): Promise<ScrapeResult>;
  search(query: string): Promise<SearchResult>;
}

type FetchFn = typeof fetch;

export class ScrapeDoClient implements ScrapeClient {
  constructor(
    private readonly token: string,
    private readonly fetchFn: FetchFn = fetch,
    private readonly baseUrl = env.SCRAPEDO_BASE_URL,
  ) {}

  /**
   * Economical-first escalation ladder: normal → render → super (→ super+render).
   * We only escalate when the page is unusable (blocked or missing product content).
   */
  async scrape(url: string, opts: { escalate?: boolean; needsContent?: (html: string) => boolean } = {}): Promise<ScrapeResult> {
    const ladder: ScrapeMethod[] = opts.escalate === false ? ["normal"] : ["normal", "render"];
    if (opts.escalate !== false && env.SCRAPEDO_ALLOW_SUPER) ladder.push("super", "super_render");
    const attempts: ScrapeAttempt[] = [];
    let lastError: AppError | undefined;

    for (const method of ladder) {
      try {
        const res = await this.fetchOnce(url, method, attempts);
        const usable = res.targetStatus === null || res.targetStatus < 400;
        if (usable && (!opts.needsContent || opts.needsContent(res.html))) return res;
        lastError = new AppError(
          usable ? "SCRAPE_FAILED" : "SCRAPE_BLOCKED",
          usable ? "Page did not contain usable product content." : `Target responded with HTTP ${res.targetStatus}.`,
          502,
        );
        if (res.targetStatus === 404 || res.targetStatus === 410) break; // escalating will not help
      } catch (err) {
        lastError = err instanceof AppError ? err : new AppError("SCRAPE_FAILED", "Scrape request failed.", 502, { internal: err });
        if (lastError.code === "SERVICE_NOT_CONFIGURED") throw lastError;
        if (err instanceof AppError && err.httpStatus === 401) throw err; // no credits / bad token
      }
    }
    const final = lastError ?? new AppError("SCRAPE_FAILED", "Scrape failed.", 502);
    (final.options as { details?: unknown }).details = { attempts };
    throw final;
  }

  private buildUrl(url: string, method: ScrapeMethod): string {
    const p = new URLSearchParams({ token: this.token, url });
    if (method === "render" || method === "super_render") p.set("render", "true");
    if (method === "super" || method === "super_render") p.set("super", "true");
    p.set("timeout", String(env.SCRAPEDO_TIMEOUT_MS));
    if (env.SCRAPEDO_GEO_CODE && (method === "super" || method === "super_render")) p.set("geoCode", env.SCRAPEDO_GEO_CODE);
    return `${this.baseUrl}/?${p.toString()}`;
  }

  private async fetchOnce(url: string, method: ScrapeMethod, attempts: ScrapeAttempt[]): Promise<ScrapeResult> {
    const requestUrl = this.buildUrl(url, method);
    return withRetry(
      async () => {
        const started = Date.now();
        const attempt: ScrapeAttempt = { method, requestUrl: url, httpStatus: null, targetStatus: null, creditsUsed: null, latencyMs: 0, ok: false };
        attempts.push(attempt);
        let res: Response;
        try {
          res = await this.fetchFn(requestUrl, { signal: AbortSignal.timeout(env.SCRAPEDO_TIMEOUT_MS + 15_000) });
        } catch (err) {
          attempt.latencyMs = Date.now() - started;
          attempt.error = err instanceof Error ? err.name : "network_error";
          throw new AppError("SCRAPE_TIMEOUT", "Scrape.do request timed out or failed at network level.", 504, { retryable: true, internal: err });
        }
        attempt.latencyMs = Date.now() - started;
        attempt.httpStatus = res.status;
        attempt.creditsUsed = numHeader(res.headers.get("scrape.do-request-cost"));
        attempt.targetStatus = numHeader(res.headers.get("scrape.do-initial-status-code")) ?? res.status;
        const resolvedUrl = res.headers.get("scrape.do-resolved-url") ?? url;
        const body = await res.text();

        if (res.status === 401) throw new AppError("SCRAPE_FAILED", "Scrape.do rejected the token or the account has no credits.", 401);
        if (res.status === 429) throw new AppError("SCRAPE_FAILED", "Scrape.do concurrency limit reached.", 429, { retryable: true });
        if (res.status === 502 || res.status === 510 || res.status >= 500) {
          throw new AppError("SCRAPE_FAILED", `Scrape.do request failed (HTTP ${res.status}).`, 502, { retryable: res.status === 502 });
        }
        attempt.ok = res.status < 400;
        logger.debug({ url: scrubUrl(url), method, status: res.status, credits: attempt.creditsUsed }, "scrape.do response");
        return {
          url,
          resolvedUrl,
          html: body,
          method,
          targetStatus: res.status >= 400 ? res.status : attempt.targetStatus,
          capturedAt: new Date(),
          attempts,
        };
      },
      { retries: 2, baseDelayMs: 1_000 },
    );
  }

  async search(query: string): Promise<SearchResult> {
    const p = new URLSearchParams({
      token: this.token,
      q: query,
      gl: env.SEARCH_GL,
      hl: env.SEARCH_HL,
      google_domain: env.SEARCH_GOOGLE_DOMAIN,
      cache: "false", // live results only
    });
    const started = Date.now();
    const attempt: ScrapeAttempt = { method: "google_search", requestUrl: `google:${query}`, httpStatus: null, targetStatus: null, creditsUsed: null, latencyMs: 0, ok: false };
    const res = await withRetry(
      async () => {
        const r = await this.fetchFn(`${this.baseUrl}/plugin/google/search?${p.toString()}`, { signal: AbortSignal.timeout(90_000) }).catch((err) => {
          throw new AppError("SEARCH_FAILED", "Search request failed at network level.", 504, { retryable: true, internal: err });
        });
        if (r.status === 429 || r.status === 502) throw new AppError("SEARCH_FAILED", `Search temporarily unavailable (HTTP ${r.status}).`, 502, { retryable: true });
        return r;
      },
      { retries: 2, baseDelayMs: 2_000 },
    );
    attempt.latencyMs = Date.now() - started;
    attempt.httpStatus = res.status;
    attempt.creditsUsed = numHeader(res.headers.get("scrape.do-request-cost"));
    const json = (await res.json().catch(() => null)) as { organic_results?: unknown[]; error?: string; message?: string } | null;
    if (!res.ok || !json) {
      throw new AppError("SEARCH_FAILED", `Search failed (HTTP ${res.status}).`, 502, { internal: json?.message ?? json?.error, details: { attempt } });
    }
    attempt.ok = true;
    const results = (json.organic_results ?? [])
      .map((r) => r as Record<string, unknown>)
      .filter((r) => typeof r.link === "string")
      .map((r) => ({
        title: String(r.title ?? ""),
        link: String(r.link),
        snippet: String(r.snippet ?? ""),
        source: typeof r.source === "string" ? r.source : null,
        position: Number(r.position ?? 0),
      }));
    return { query, results, attempt };
  }
}

function numHeader(v: string | null): number | null {
  if (v === null || v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function createScrapeClient(): ScrapeClient {
  if (!integrations.scrapedo() || !env.SCRAPEDO_TOKEN) {
    return new UnconfiguredScrapeClient();
  }
  return new ScrapeDoClient(env.SCRAPEDO_TOKEN);
}

/** Used when SCRAPEDO_TOKEN is missing: fails loudly, never returns fabricated data. */
export class UnconfiguredScrapeClient implements ScrapeClient {
  private fail(): never {
    throw new AppError("SERVICE_NOT_CONFIGURED", "Scrape.do is not configured (SCRAPEDO_TOKEN missing).", 503);
  }
  async scrape(): Promise<ScrapeResult> {
    this.fail();
  }
  async search(): Promise<SearchResult> {
    this.fail();
  }
}
