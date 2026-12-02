import "dotenv/config";
import { z } from "zod";

/**
 * Environment-based configuration. Every external endpoint, model id and
 * price-related knob is configurable; nothing provider-specific is hard-coded
 * beyond the documented default base URLs.
 */
const bool = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1");

const optionalSecret = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== "" ? v.trim() : undefined));

/** Treat empty strings (e.g. `KEY=` in .env) as "not set" for optional values. */
const opt = <T extends z.ZodType>(inner: T) => z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), inner.optional());

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  PUBLIC_BASE_URL: opt(z.string().url()), // used for fal webhooks + local file URLs
  CORS_ORIGINS: z.string().default(""),

  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1).default("redis://localhost:6379"),

  // --- Wiro (https://wiro.ai/docs) ---
  WIRO_API_KEY: optionalSecret,
  WIRO_API_SECRET: optionalSecret, // only for Signature-based projects
  WIRO_LLM_BASE_URL: z.string().url().default("https://llm.wiro.ai/v1"),
  WIRO_MODEL_PRODUCT: z.string().default("openai/gpt-5-4-mini"),
  WIRO_MODEL_CUSTOMER: z.string().default("openai/gpt-5-4-mini"),
  WIRO_MODEL_MARKET: z.string().default("openai/gpt-5-4-mini"),
  WIRO_MODEL_DECISION: z.string().default("openai/gpt-5-4"),
  WIRO_MODEL_PLANNER: z.string().default("openai/gpt-5-4-mini"),
  WIRO_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
  WIRO_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(8_000),

  // --- Scrape.do (https://scrape.do/documentation) ---
  SCRAPEDO_TOKEN: optionalSecret,
  SCRAPEDO_BASE_URL: z.string().url().default("https://api.scrape.do"),
  SCRAPEDO_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(120_000).default(45_000),
  SCRAPE_SOURCE_DEADLINE_MS: z.coerce.number().int().min(10_000).default(90_000),
  SCRAPEDO_GEO_CODE: opt(z.string()),
  // Credits -> USD depends on the subscription plan, so it is user supplied.
  SCRAPEDO_USD_PER_CREDIT: opt(z.coerce.number().nonnegative()),
  SCRAPEDO_ALLOW_SUPER: bool.default(true),
  SEARCH_GOOGLE_DOMAIN: z.string().default("google.com.tr"),
  SEARCH_GL: z.string().default("tr"),
  SEARCH_HL: z.string().default("tr"),

  // --- fal.ai (https://fal.ai/docs) ---
  FAL_KEY: optionalSecret,
  FAL_QUEUE_BASE_URL: z.string().url().default("https://queue.fal.run"),
  FAL_PLATFORM_BASE_URL: z.string().url().default("https://api.fal.ai/v1"),
  FAL_JWKS_URL: z.string().url().default("https://rest.fal.ai/.well-known/jwks.json"),
  FAL_IMAGE_MODEL: z.string().default("fal-ai/nano-banana/edit"),
  FAL_VIDEO_MODEL: z.string().default("fal-ai/kling-video/v2.5-turbo/standard/image-to-video"),
  FAL_VIDEO_DURATION_SECONDS: z.coerce.number().int().min(5).max(8).default(5),
  FAL_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(5_000),
  FAL_MAX_WAIT_MS: z.coerce.number().int().positive().default(15 * 60_000),
  MEDIA_REUSE_TTL_HOURS: z.coerce.number().nonnegative().default(72),

  // --- Storage (S3-compatible / Cloudflare R2, else local disk) ---
  S3_BUCKET: opt(z.string()),
  S3_REGION: z.string().default("auto"),
  S3_ENDPOINT: opt(z.string().url()),
  S3_ACCESS_KEY_ID: optionalSecret,
  S3_SECRET_ACCESS_KEY: optionalSecret,
  S3_PUBLIC_BASE_URL: opt(z.string().url()),
  LOCAL_STORAGE_DIR: z.string().default("./storage"),

  // --- PDF ---
  CHROMIUM_EXECUTABLE_PATH: opt(z.string()),

  // --- Pipeline limits ---
  MAX_SAME_PRODUCT_SOURCES: z.coerce.number().int().min(1).max(8).default(4),
  MAX_COMPETITOR_SOURCES: z.coerce.number().int().min(0).max(6).default(3),
  SCRAPE_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(4),
  REVIEW_BATCH_SIZE: z.coerce.number().int().min(5).max(200).default(40),
  /** Review pages read per paginated store (each page ≈25 reviews; Hepsiburada pages cost ~10 Scrape.do credits). */
  REVIEW_MAX_PAGES: z.coerce.number().int().min(1).max(20).default(4),
  REVIEW_MAX_PER_SOURCE: z.coerce.number().int().min(10).max(500).default(120),
  MAX_REVIEWS_ANALYZED: z.coerce.number().int().min(10).max(1000).default(200),
  MAX_PAGE_TEXT_CHARS: z.coerce.number().int().min(2_000).max(200_000).default(24_000),
  ANALYSIS_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(2),

  // --- Cost controls ---
  MAX_ANALYSIS_COST_USD: z.coerce.number().positive().default(5),
  ESTIMATED_ANALYSIS_COST_USD: z.coerce.number().nonnegative().default(1),
  DEFAULT_MONTHLY_BUDGET_USD: z.coerce.number().nonnegative().default(50),
  INFRA_COST_PER_ANALYSIS_USD: z.coerce.number().nonnegative().default(0),

  // --- HTTP ---
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(60),
  ANALYSIS_CREATE_LIMIT_PER_HOUR: z.coerce.number().int().positive().default(20),
  URL_DENYLIST: z.string().default(""),
  // Resolve hostnames and reject private IPs (defense-in-depth; pages are fetched via Scrape.do).
  // Disable only where outbound DNS is unavailable (e.g. proxy-only sandboxes).
  URL_RESOLVE_DNS: bool.default(true),
  URL_ALLOWLIST: z.string().default(""),
});

export type Env = z.infer<typeof schema>;

function load(): Env {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return parsed.data;
}

export const env: Env = load();

export const integrations = {
  wiro: () => Boolean(env.WIRO_API_KEY),
  scrapedo: () => Boolean(env.SCRAPEDO_TOKEN),
  fal: () => Boolean(env.FAL_KEY),
  s3: () => Boolean(env.S3_BUCKET && env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY),
};
