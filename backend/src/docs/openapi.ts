import { OpenAPIRegistry, OpenApiGeneratorV31 } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import {
  analysisResult,
  createAnalysisRequest,
  createAnalysisResponse,
  errorResponse,
  healthResponse,
  metricsResponse,
  progressEvent,
} from "../schemas/api.schema";

const registry = new OpenAPIRegistry();
const bearer = registry.registerComponent("securitySchemes", "ApiKey", {
  type: "http",
  scheme: "bearer",
  description: "User API key created with `npm run user:create`. Send `Authorization: Bearer aci_...`.",
});
const security = [{ [bearer.name]: [] }];
const err = (description: string) => ({ description, content: { "application/json": { schema: errorResponse } } });
const idParam = z.object({ id: z.string().uuid() });

registry.registerPath({
  method: "post",
  path: "/api/v1/analyses",
  summary: "Start an analysis",
  description: "Validates the URL (SSRF-safe), checks the user's budget and enqueues the job. Returns immediately with 202. Send an `Idempotency-Key` header to make retries safe.",
  security,
  request: {
    headers: z.object({ "Idempotency-Key": z.string().max(128).optional() }),
    body: { content: { "application/json": { schema: createAnalysisRequest } } },
  },
  responses: {
    202: { description: "Accepted", content: { "application/json": { schema: createAnalysisResponse } } },
    400: err("Invalid body or URL"),
    401: err("Missing/invalid API key"),
    402: err("Monthly budget exceeded"),
    429: err("Rate limited"),
    503: err("Queue unavailable"),
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/analyses/{id}",
  summary: "Get analysis status and (partial) results",
  description: "Sections are null until their stage completes. `partial` means some stages failed but completed results are kept.",
  security,
  request: { params: idParam },
  responses: { 200: { description: "Analysis", content: { "application/json": { schema: analysisResult } } }, 404: err("Not found or not yours") },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/analyses/{id}/events",
  summary: "Live progress (Server-Sent Events)",
  description:
    "text/event-stream. First event `snapshot` (current state), then `stage`, `warning`, `completed` or `failed` events whose `data` is a ProgressEvent JSON. Supports `Last-Event-ID` for resume. Heartbeat comments every 15 s. Stream closes after a terminal event. EventSource cannot send headers, so `?access_token=` is also accepted on this endpoint.",
  security,
  request: { params: idParam, query: z.object({ access_token: z.string().optional() }) },
  responses: { 200: { description: "SSE stream of ProgressEvent", content: { "text/event-stream": { schema: progressEvent } } }, 404: err("Not found") },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/analyses/{id}/report",
  summary: "Download the report",
  description: "PDF by default; `?format=html` for the HTML version. 409 while the report is not ready.",
  security,
  request: { params: idParam, query: z.object({ format: z.enum(["pdf", "html"]).optional() }) },
  responses: {
    200: { description: "Report file", content: { "application/pdf": { schema: z.string().openapi({ format: "binary" }) }, "text/html": { schema: z.string() } } },
    404: err("Not found"),
    409: err("Report not ready"),
  },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/analyses/{id}/media/{mediaId}/content",
  summary: "Download a generated media file (when not served from public object storage)",
  security,
  request: { params: z.object({ id: z.string().uuid(), mediaId: z.string().uuid() }) },
  responses: { 200: { description: "image/* or video/*" }, 404: err("Not found") },
});

registry.registerPath({
  method: "get",
  path: "/api/v1/analyses/{id}/metrics",
  summary: "Token, credit, cost and timing metrics",
  description: "Costs are tagged reported (returned by the provider for that call), estimated (provider price list) or unknown.",
  security,
  request: { params: idParam },
  responses: { 200: { description: "Metrics", content: { "application/json": { schema: metricsResponse } } }, 404: err("Not found") },
});

registry.registerPath({
  method: "post",
  path: "/api/v1/webhooks/fal",
  summary: "fal.ai queue webhook",
  description: "Called by fal only. Verifies the ED25519 signature (X-Fal-Webhook-* headers, JWKS) and ±300 s timestamp; idempotent per request_id.",
  request: { body: { content: { "application/json": { schema: z.object({ request_id: z.string(), gateway_request_id: z.string().optional(), status: z.enum(["OK", "ERROR"]), payload: z.unknown(), error: z.string().optional() }) } } } },
  responses: { 200: { description: "Accepted" }, 401: err("Invalid signature") },
});

registry.registerPath({
  method: "get",
  path: "/health",
  summary: "Health check",
  responses: { 200: { description: "Healthy", content: { "application/json": { schema: healthResponse } } }, 503: { description: "Degraded", content: { "application/json": { schema: healthResponse } } } },
});

export function buildOpenApiDocument() {
  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: "3.1.0",
    info: {
      title: "AI Commerce Intelligence API",
      version: "0.1.0",
      description:
        "Buyer purchase-decision reports and Seller sales kits built from live e-commerce data (Scrape.do), Wiro LLM analysis and fal.ai media generation. All evidence-bearing claims reference ids (S/L/R/Q/STAT) that resolve to sources, listings, reviews, questions or backend statistics in the same response.",
    },
    servers: [{ url: "/" }],
  });
}
