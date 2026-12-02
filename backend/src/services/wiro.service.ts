import { z } from "zod";
import { env, integrations } from "../config/env";
import { AppError } from "../utils/errors";
import { llmCostPerToken, type CostSource } from "../utils/cost-calculator";
import { logger } from "../utils/logger";
import { withRetry } from "../utils/retry";

/**
 * Wiro Direct LLM Gateway adapter (https://wiro.ai/docs — "Direct LLM Gateway").
 *
 * Verified API facts used here:
 *  - OpenAI-compatible base URL https://llm.wiro.ai/v1, POST /chat/completions
 *  - Auth: `Authorization: Bearer KEY` (API-Key-Only) or `Bearer KEY:SECRET` (Signature projects)
 *  - Model ids are lowercase owner/model (e.g. openai/gpt-5-4-mini); GET /v1/models/{owner}/{model}
 *    returns capabilities (structured_output_modes, strict_json_schema) and pricing (USD per token)
 *    and needs no key.
 *  - response_format: {type:"json_schema", json_schema:{name, schema, strict}} or {type:"json_object"};
 *    an undeclared mode is refused with HTTP 400 unsupported_capability before billing.
 *  - usage: prompt_tokens, completion_tokens, completion_tokens_details.reasoning_tokens,
 *    and Wiro's billed amount in usage.cost (USD).
 *  - The gateway does NOT run provider-hosted web search; tool calls are returned to the caller.
 */

export interface LlmUsageRecord {
  agentName: string;
  provider: "wiro";
  model: string;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  costUsd: number | null;
  costSource: CostSource;
  latencyMs: number;
  status: "success" | "error";
  errorCode?: string;
}

export interface JsonCallRequest<T> {
  agentName: string;
  model: string;
  system: string;
  user: string;
  schema: z.ZodType<T>;
  schemaName: string;
  maxOutputTokens?: number;
  /** Public https image URLs sent as OpenAI-style image_url parts (model must accept image input). */
  images?: string[];
  onUsage?: (rec: LlmUsageRecord) => Promise<void> | void;
}

export interface LlmClient {
  generateJson<T>(req: JsonCallRequest<T>): Promise<{ data: T; usage: LlmUsageRecord }>;
}

interface ModelInfo {
  modes: string[];
  inputModalities: string[];
  strict: boolean;
  promptPricePerToken: number | null;
  completionPricePerToken: number | null;
}

type FetchFn = typeof fetch;

/** Convert a zod schema into a strict JSON Schema (every property required, no extras). */
export function toStrictJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const js = z.toJSONSchema(schema, { target: "draft-7", unrepresentable: "any" }) as Record<string, unknown>;
  delete js.$schema;
  const visit = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(visit);
    const o = node as Record<string, unknown>;
    if (o.type === "object" && o.properties && typeof o.properties === "object") {
      o.additionalProperties = false;
      o.required = Object.keys(o.properties as object);
    }
    for (const v of Object.values(o)) visit(v);
  };
  visit(js);
  return js;
}

export class WiroLlmClient implements LlmClient {
  private readonly modelCache = new Map<string, Promise<ModelInfo>>();

  constructor(
    private readonly credential: string,
    private readonly fetchFn: FetchFn = fetch,
    private readonly baseUrl = env.WIRO_LLM_BASE_URL,
  ) {}

  private headers(): Record<string, string> {
    return { Authorization: `Bearer ${this.credential}`, "Content-Type": "application/json" };
  }

  async modelInfo(model: string): Promise<ModelInfo> {
    let p = this.modelCache.get(model);
    if (!p) {
      p = (async () => {
        const res = await this.fetchFn(`${this.baseUrl}/models/${model}`, { signal: AbortSignal.timeout(20_000) });
        if (!res.ok) {
          throw new AppError("LLM_FAILED", `Wiro model "${model}" is not available on the gateway (HTTP ${res.status}).`, 502);
        }
        const m = (await res.json()) as {
          capabilities?: { structured_output_modes?: string[]; strict_json_schema?: boolean; input_modalities?: string[] };
          pricing?: { prompt?: string | null; completion?: string | null } | null;
        };
        const num = (v: string | null | undefined) => (v === null || v === undefined || v === "" ? null : Number(v));
        return {
          modes: m.capabilities?.structured_output_modes ?? [],
          inputModalities: m.capabilities?.input_modalities ?? ["text"],
          strict: m.capabilities?.strict_json_schema ?? false,
          promptPricePerToken: num(m.pricing?.prompt),
          completionPricePerToken: num(m.pricing?.completion),
        };
      })();
      this.modelCache.set(model, p);
      p.catch(() => this.modelCache.delete(model));
    }
    return p;
  }

  async generateJson<T>(req: JsonCallRequest<T>): Promise<{ data: T; usage: LlmUsageRecord }> {
    const info = await this.modelInfo(req.model);
    const jsonSchema = toStrictJsonSchema(req.schema);
    const schemaText = JSON.stringify(jsonSchema);

    let responseFormat: Record<string, unknown> | undefined;
    let system = req.system;
    if (info.modes.includes("json_schema")) {
      responseFormat = { type: "json_schema", json_schema: { name: req.schemaName, schema: jsonSchema, strict: info.strict } };
    } else if (info.modes.includes("json_object")) {
      responseFormat = { type: "json_object" };
      system += `\n\nReturn ONLY a JSON object that validates against this JSON Schema:\n${schemaText}`;
    } else {
      system += `\n\nReturn ONLY a JSON object (no prose, no code fences) that validates against this JSON Schema:\n${schemaText}`;
    }

    if (req.images?.length && !info.inputModalities.includes("image")) {
      throw new AppError("LLM_FAILED", `Wiro model "${req.model}" does not accept image input.`, 400);
    }
    const userContent: MessageContent = req.images?.length
      ? [{ type: "text", text: req.user }, ...req.images.map((url) => ({ type: "image_url" as const, image_url: { url } }))]
      : req.user;
    const messages: { role: string; content: MessageContent }[] = [
      { role: "system", content: system },
      { role: "user", content: userContent },
    ];

    // One bounded repair round if the model output fails validation.
    for (let round = 0; round < 2; round++) {
      const { content, usage } = await this.call(req, messages, responseFormat, info);
      const parsed = safeJson(content);
      const result = parsed.ok ? req.schema.safeParse(parsed.value) : null;
      if (result?.success) {
        await req.onUsage?.(usage);
        return { data: result.data, usage };
      }
      // Billed call whose output failed schema validation: recorded as an error for the schema-validity metric.
      await req.onUsage?.({ ...usage, status: "error", errorCode: "INVALID_OUTPUT" });
      const problem = parsed.ok ? result!.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") : "output was not valid JSON";
      logger.warn({ agent: req.agentName, model: req.model, round, problem }, "wiro output failed schema validation");
      if (round === 0) {
        messages.push({ role: "assistant", content: content.slice(0, 20_000) });
        messages.push({ role: "user", content: `Your previous answer was invalid (${problem}). Return the corrected JSON object only.` });
      }
    }
    throw new AppError("LLM_INVALID_OUTPUT", `Wiro (${req.agentName}) returned output that does not match the required schema.`, 502);
  }

  private async call(
    req: JsonCallRequest<unknown>,
    messages: { role: string; content: MessageContent }[],
    responseFormat: Record<string, unknown> | undefined,
    info: ModelInfo,
  ): Promise<{ content: string; usage: LlmUsageRecord }> {
    const body: Record<string, unknown> = {
      model: req.model,
      messages,
      stream: false,
      max_completion_tokens: req.maxOutputTokens ?? env.WIRO_MAX_OUTPUT_TOKENS,
    };
    if (responseFormat) body.response_format = responseFormat;

    return withRetry(
      async () => {
        const started = Date.now();
        const base: LlmUsageRecord = {
          agentName: req.agentName,
          provider: "wiro",
          model: req.model,
          inputTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          costUsd: null,
          costSource: "unknown",
          latencyMs: 0,
          status: "error",
        };
        let res: Response;
        try {
          res = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
            method: "POST",
            headers: this.headers(),
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(env.WIRO_TIMEOUT_MS),
          });
        } catch (err) {
          base.latencyMs = Date.now() - started;
          base.errorCode = "NETWORK";
          await req.onUsage?.(base);
          throw new AppError("LLM_FAILED", "Wiro request failed at network level or timed out.", 504, { retryable: true, internal: err });
        }
        base.latencyMs = Date.now() - started;
        const json = (await res.json().catch(() => null)) as ChatCompletion | null;
        if (!res.ok || !json) {
          base.errorCode = `HTTP_${res.status}`;
          await req.onUsage?.(base);
          if (res.status === 429) throw new AppError("LLM_RATE_LIMITED", "Wiro rate limit reached.", 429, { retryable: true });
          if (res.status === 401 || res.status === 403) throw new AppError("LLM_FAILED", "Wiro rejected the credentials or model access.", 502);
          throw new AppError("LLM_FAILED", `Wiro request failed (HTTP ${res.status}).`, 502, {
            retryable: res.status >= 500,
            internal: (json as { error?: unknown } | null)?.error,
          });
        }
        const u = json.usage ?? {};
        const usage: LlmUsageRecord = {
          ...base,
          inputTokens: u.prompt_tokens ?? 0,
          outputTokens: u.completion_tokens ?? 0,
          reasoningTokens: u.completion_tokens_details?.reasoning_tokens ?? 0,
          status: "success",
        };
        if (typeof u.cost === "number") {
          usage.costUsd = u.cost;
          usage.costSource = "reported";
        } else if (info.promptPricePerToken !== null && info.completionPricePerToken !== null) {
          usage.costUsd = llmCostPerToken(usage.inputTokens, usage.outputTokens, info.promptPricePerToken, info.completionPricePerToken);
          usage.costSource = "estimated";
        }
        const choice = json.choices?.[0];
        const content = typeof choice?.message?.content === "string" ? choice.message.content : "";
        if (choice?.finish_reason === "length") usage.errorCode = "TRUNCATED";
        return { content, usage }; // usage is recorded by generateJson after validation
      },
      { retries: 2, baseDelayMs: 2_000 },
    );
  }
}

type MessageContent = string | ({ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } })[];

interface ChatCompletion {
  choices?: { message?: { content?: unknown }; finish_reason?: string }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    completion_tokens_details?: { reasoning_tokens?: number };
    cost?: number;
  };
}

function safeJson(text: string): { ok: true; value: unknown } | { ok: false } {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
  try {
    return { ok: true, value: JSON.parse(trimmed) };
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return { ok: true, value: JSON.parse(trimmed.slice(start, end + 1)) };
      } catch {
        /* fallthrough */
      }
    }
    return { ok: false };
  }
}

export function createLlmClient(): LlmClient {
  if (!integrations.wiro() || !env.WIRO_API_KEY) return new UnconfiguredLlmClient();
  const credential = env.WIRO_API_SECRET ? `${env.WIRO_API_KEY}:${env.WIRO_API_SECRET}` : env.WIRO_API_KEY;
  return new WiroLlmClient(credential);
}

export class UnconfiguredLlmClient implements LlmClient {
  async generateJson<T>(): Promise<{ data: T; usage: LlmUsageRecord }> {
    throw new AppError("SERVICE_NOT_CONFIGURED", "Wiro is not configured (WIRO_API_KEY missing).", 503);
  }
}
