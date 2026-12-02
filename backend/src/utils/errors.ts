/**
 * Application error taxonomy. `code` is stable and safe to show to clients;
 * `internal` carries details that are logged but never returned.
 */
export type ErrorCode =
  | "VALIDATION_ERROR"
  | "INVALID_URL"
  | "URL_NOT_ALLOWED"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "BUDGET_EXCEEDED"
  | "CONFLICT"
  | "PRODUCT_NOT_FOUND"
  | "VARIANT_UNRESOLVED"
  | "SERVICE_NOT_CONFIGURED"
  | "SCRAPE_TIMEOUT"
  | "SCRAPE_FAILED"
  | "SCRAPE_BLOCKED"
  | "SEARCH_FAILED"
  | "INSUFFICIENT_SOURCES"
  | "LLM_FAILED"
  | "LLM_INVALID_OUTPUT"
  | "LLM_RATE_LIMITED"
  | "MEDIA_IMAGE_FAILED"
  | "MEDIA_VIDEO_FAILED"
  | "PDF_FAILED"
  | "REPORT_NOT_READY"
  | "DEPENDENCY_UNAVAILABLE"
  | "WEBHOOK_INVALID"
  | "INTERNAL_ERROR";

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly httpStatus = 500,
    public readonly options: { retryable?: boolean; internal?: unknown; details?: unknown } = {},
  ) {
    super(message);
    this.name = "AppError";
  }

  get retryable(): boolean {
    return this.options.retryable ?? false;
  }
}

export function isRetryable(err: unknown): boolean {
  if (err instanceof AppError) return err.retryable;
  if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) return true;
  // Node fetch network failures surface as TypeError("fetch failed").
  if (err instanceof TypeError && /fetch failed/i.test(err.message)) return true;
  return false;
}

export function toErrorCode(err: unknown): ErrorCode {
  return err instanceof AppError ? err.code : "INTERNAL_ERROR";
}
