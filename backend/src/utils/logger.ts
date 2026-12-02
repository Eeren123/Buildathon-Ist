import pino from "pino";
import { env } from "../config/env";

/**
 * Structured JSON logger. Secrets are redacted defensively: API keys travel in
 * headers or (for Scrape.do) in the `token` query parameter, so both paths are
 * covered and URLs are scrubbed with `scrubUrl` before logging.
 */
export const logger = pino({
  level: env.NODE_ENV === "test" ? "silent" : env.LOG_LEVEL,
  base: { service: "aci-backend" },
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers['x-api-key']",
      "req.headers.cookie",
      "headers.authorization",
      "headers['x-api-key']",
      "*.apiKey",
      "*.token",
      "*.secret",
    ],
    censor: "[REDACTED]",
  },
});

export function scrubUrl(url: string): string {
  try {
    const u = new URL(url);
    for (const key of ["token", "key", "api_key", "apikey", "access_token"]) {
      if (u.searchParams.has(key)) u.searchParams.set(key, "[REDACTED]");
    }
    return u.toString();
  } catch {
    return "[unparseable-url]";
  }
}
