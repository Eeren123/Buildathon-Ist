import { createHash, createPublicKey, verify as cryptoVerify } from "node:crypto";
import { env, integrations } from "../config/env";
import { AppError } from "../utils/errors";
import { withRetry } from "../utils/retry";

/**
 * fal.ai adapter (https://fal.ai/docs).
 *
 * Verified API facts used here:
 *  - Queue: POST https://queue.fal.run/{model_id}[?fal_webhook=URL], header `Authorization: Key FAL_KEY`
 *    → {request_id, status, status_url, response_url, cancel_url}
 *  - Status: GET status_url → status IN_QUEUE | IN_PROGRESS | COMPLETED (failed requests are also
 *    COMPLETED and carry `error` / `error_type`). Result: GET response_url.
 *  - Webhook body: {request_id, gateway_request_id, status: "OK"|"ERROR", payload, error?, payload_error?}
 *  - Webhook signature: headers X-Fal-Webhook-Request-Id, -User-Id, -Timestamp, -Signature (hex);
 *    message = `${requestId}\n${userId}\n${timestamp}\n${sha256Hex(rawBody)}`, ED25519, public keys from
 *    JWKS https://rest.fal.ai/.well-known/jwks.json (`x` base64url), ±300 s timestamp leeway, cache ≤ 24 h.
 *  - Pricing: GET https://api.fal.ai/v1/models/pricing?endpoint_id=… → prices[{endpoint_id, unit_price, unit, currency}]
 *  - Verified model contracts (from GET https://api.fal.ai/v1/models?endpoint_id=…&expand=openapi-3.0):
 *      fal-ai/nano-banana/edit: input {prompt, image_urls[], num_images, output_format, aspect_ratio} → {images[{url,width,height}], description}
 *      fal-ai/kling-video/v2.5-turbo/standard/image-to-video: input {prompt, image_url, duration "5"|"10", negative_prompt, cfg_scale} → {video{url}}
 */

export type QueueState = "IN_QUEUE" | "IN_PROGRESS" | "COMPLETED";

export interface SubmitResult {
  requestId: string;
  statusUrl: string;
  responseUrl: string;
}

export interface StatusResult {
  status: QueueState;
  error?: string;
  errorType?: string;
  inferenceTime?: number;
}

export interface MediaClient {
  submit(modelId: string, input: Record<string, unknown>, webhookUrl?: string): Promise<SubmitResult>;
  status(statusUrl: string): Promise<StatusResult>;
  result<T = unknown>(responseUrl: string): Promise<T>;
  unitPrice(modelId: string): Promise<{ unitPrice: number; unit: string; currency: string } | null>;
}

type FetchFn = typeof fetch;

export class FalClient implements MediaClient {
  private readonly priceCache = new Map<string, { unitPrice: number; unit: string; currency: string } | null>();

  constructor(
    private readonly key: string,
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  private headers() {
    return { Authorization: `Key ${this.key}`, "Content-Type": "application/json" };
  }

  async submit(modelId: string, input: Record<string, unknown>, webhookUrl?: string): Promise<SubmitResult> {
    const qs = webhookUrl ? `?fal_webhook=${encodeURIComponent(webhookUrl)}` : "";
    const url = `${env.FAL_QUEUE_BASE_URL}/${modelId}${qs}`;
    return withRetry(
      async () => {
        const res = await this.fetchFn(url, { method: "POST", headers: this.headers(), body: JSON.stringify(input), signal: AbortSignal.timeout(30_000) }).catch(
          (err) => {
            throw new AppError("MEDIA_IMAGE_FAILED", "fal submit failed at network level.", 504, { retryable: true, internal: err });
          },
        );
        const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!res.ok || !json || typeof json.request_id !== "string") {
          throw new AppError("MEDIA_IMAGE_FAILED", `fal submit failed (HTTP ${res.status}).`, 502, {
            retryable: res.status >= 500 || res.status === 429,
            internal: json,
          });
        }
        return {
          requestId: json.request_id,
          statusUrl: String(json.status_url ?? `${env.FAL_QUEUE_BASE_URL}/${appPath(modelId)}/requests/${json.request_id}/status`),
          responseUrl: String(json.response_url ?? `${env.FAL_QUEUE_BASE_URL}/${appPath(modelId)}/requests/${json.request_id}`),
        };
      },
      { retries: 2, baseDelayMs: 1_500 },
    );
  }

  async status(statusUrl: string): Promise<StatusResult> {
    assertFalUrl(statusUrl);
    const res = await this.fetchFn(statusUrl, { headers: this.headers(), signal: AbortSignal.timeout(20_000) });
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!json || (res.status !== 200 && res.status !== 202)) {
      throw new AppError("MEDIA_VIDEO_FAILED", `fal status check failed (HTTP ${res.status}).`, 502, { retryable: res.status >= 500 });
    }
    return {
      status: json.status as QueueState,
      error: typeof json.error === "string" ? json.error : undefined,
      errorType: typeof json.error_type === "string" ? json.error_type : undefined,
      inferenceTime: (json.metrics as { inference_time?: number } | undefined)?.inference_time,
    };
  }

  async result<T>(responseUrl: string): Promise<T> {
    assertFalUrl(responseUrl);
    const res = await this.fetchFn(responseUrl, { headers: this.headers(), signal: AbortSignal.timeout(30_000) });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json) throw new AppError("MEDIA_VIDEO_FAILED", `fal result fetch failed (HTTP ${res.status}).`, 502, { internal: json });
    return json as T;
  }

  async unitPrice(modelId: string) {
    if (this.priceCache.has(modelId)) return this.priceCache.get(modelId) ?? null;
    try {
      const res = await this.fetchFn(`${env.FAL_PLATFORM_BASE_URL}/models/pricing?endpoint_id=${encodeURIComponent(modelId)}`, {
        headers: this.headers(),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { prices?: { endpoint_id: string; unit_price: number; unit: string; currency: string }[] };
      const p = json.prices?.find((x) => x.endpoint_id === modelId);
      const val = p ? { unitPrice: p.unit_price, unit: p.unit, currency: p.currency } : null;
      this.priceCache.set(modelId, val);
      return val;
    } catch {
      return null;
    }
  }
}

/** queue status/result routes use owner/app without the endpoint sub-path. */
function appPath(modelId: string): string {
  return modelId.split("/").slice(0, 2).join("/");
}

function assertFalUrl(u: string): void {
  const host = new URL(u).hostname;
  if (!(host === "queue.fal.run" || host === "queue.falrun.com" || host.endsWith(".fal.run"))) {
    throw new AppError("MEDIA_VIDEO_FAILED", "Refusing to call a non-fal status URL.", 502);
  }
}

export function createMediaClient(): MediaClient {
  if (!integrations.fal() || !env.FAL_KEY) return new UnconfiguredMediaClient();
  return new FalClient(env.FAL_KEY);
}

export class UnconfiguredMediaClient implements MediaClient {
  private fail(): never {
    throw new AppError("SERVICE_NOT_CONFIGURED", "fal.ai is not configured (FAL_KEY missing).", 503);
  }
  async submit(): Promise<SubmitResult> {
    this.fail();
  }
  async status(): Promise<StatusResult> {
    this.fail();
  }
  async result<T>(): Promise<T> {
    this.fail();
  }
  async unitPrice() {
    return null;
  }
}

// ---------------------------------------------------------------- webhook verification

interface Jwk {
  kty?: string;
  crv?: string;
  x: string;
}

export class FalWebhookVerifier {
  private cache: { keys: Jwk[]; fetchedAt: number } | null = null;

  constructor(
    private readonly fetchFn: FetchFn = fetch,
    private readonly jwksUrl = env.FAL_JWKS_URL,
    private readonly now = () => Date.now(),
    private readonly cacheMs = 12 * 60 * 60 * 1000, // docs: do not cache longer than 24 h
  ) {}

  private async keys(force = false): Promise<Jwk[]> {
    if (!force && this.cache && this.now() - this.cache.fetchedAt < this.cacheMs) return this.cache.keys;
    const res = await this.fetchFn(this.jwksUrl, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new AppError("WEBHOOK_INVALID", "Could not fetch fal JWKS.", 503, { retryable: true });
    const json = (await res.json()) as { keys?: Jwk[] };
    const keys = (json.keys ?? []).filter((k) => typeof k.x === "string");
    this.cache = { keys, fetchedAt: this.now() };
    return keys;
  }

  async verify(headers: Record<string, string | string[] | undefined>, rawBody: Buffer): Promise<boolean> {
    const h = (name: string) => {
      const v = headers[name.toLowerCase()];
      return Array.isArray(v) ? v[0] : v;
    };
    const requestId = h("x-fal-webhook-request-id");
    const userId = h("x-fal-webhook-user-id");
    const timestamp = h("x-fal-webhook-timestamp");
    const signatureHex = h("x-fal-webhook-signature");
    if (!requestId || !userId || !timestamp || !signatureHex) return false;
    const ts = Number(timestamp);
    if (!Number.isFinite(ts) || Math.abs(this.now() / 1000 - ts) > 300) return false;
    if (!/^[0-9a-fA-F]+$/.test(signatureHex)) return false;

    const bodyHash = createHash("sha256").update(rawBody).digest("hex");
    const message = Buffer.from(`${requestId}\n${userId}\n${timestamp}\n${bodyHash}`, "utf8");
    const signature = Buffer.from(signatureHex, "hex");

    const tryKeys = (keys: Jwk[]) =>
      keys.some((k) => {
        try {
          const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: k.x }, format: "jwk" });
          return cryptoVerify(null, message, key, signature);
        } catch {
          return false;
        }
      });
    if (tryKeys(await this.keys())) return true;
    // Keys may have rotated: refresh once.
    return tryKeys(await this.keys(true));
  }
}
