# AI Commerce Intelligence — Backend

Collects **live** e-commerce data for a product URL (Scrape.do), analyses it with expert modules on
**Wiro**, and returns a **Seller** Sales Kit (market position, competitor analysis, purchase barriers, sales
opportunities, recommended title/description/FAQ answers, commercial advice) with a usage-scene image and a
5–8 s product video (**fal.ai**). The earlier buyer report mode was removed; all analyses are seller analyses. Every claim is linked to evidence; prices,
statistics and counts are computed by the backend, never by the LLM.

Frontend developer? Read **[docs/FRONTEND_INTEGRATION.md](docs/FRONTEND_INTEGRATION.md)**.

## Architecture
```
Client ──REST/SSE──▶ API (Express)            Worker (BullMQ)
                     ├ auth, rate limit,       ├ Analysis Orchestrator (checkpointed stages)
                     │ SSRF-safe URL check     │   1 validate URL
                     ├ budget check            │   2 Product Resolver   (JSON-LD → meta → HTML → Wiro, verbatim-checked)
                     └ enqueue ─▶ Redis ──────▶│   3 Source Planner     (Wiro plans queries → Scrape.do Google Search → Wiro classifies)
                                               │   4 Scrape Service     (Scrape.do: normal → render → super, credits recorded)
   SSE ◀─ Redis pub/sub + analysis_events ◀────│   5 Data Normalizer    (price/currency/stock, variant matching, de-dup, anonymize)
                                               │   6 Product ▸ Market  ∥  Customer Voice   (Wiro, JSON-schema outputs)
                                               │   7 Decision Agent     (Sales Strategist, seller schema)
                                               │   8 Validation Engine  (evidence grounding, copy check, confidence)
                                               ├ Media Pipeline (seller): fal image-edit → Wiro fidelity check → fal image-to-video
                                               │   (queue API + signed webhook / polling, reuse cache, copy to object storage)
                                               └ Report: HTML → PDF (Chromium) → S3/R2 or local disk
PostgreSQL (Prisma): users, analysis_jobs, products, sources, product_listings, reviews, product_questions,
insights, llm_usage, scrape_usage, media_assets, reports, analysis_events
```

### Verified provider integration (checked against official docs, 2026-12-02)
| Provider | What is used | Docs facts relied on |
|---|---|---|
| Wiro | Direct LLM Gateway `POST https://llm.wiro.ai/v1/chat/completions` | Bearer `KEY` / `KEY:SECRET`; `response_format` json_schema (per-model, discovered via `GET /v1/models/{id}`); `usage.cost` = billed USD; `completion_tokens_details.reasoning_tokens` |
| Scrape.do | `GET https://api.scrape.do/?token&url[&render][&super]`, `GET /plugin/google/search` | `Scrape.do-Request-Cost` header is authoritative; 1/5/10/25 base credits; 401/429/502 not billed; Google search `cache=false` for live data |
| fal.ai | Queue `POST https://queue.fal.run/{model}?fal_webhook=…`, status/result URLs, `GET api.fal.ai/v1/models/pricing` | `Authorization: Key …`; failed requests are `COMPLETED` + `error`; ED25519 webhook signature over `id\nuser\nts\nsha256(body)` with JWKS, ±300 s |

**Design decision — source discovery.** The Wiro gateway docs state it does *not* run provider-hosted web
search ("Wiro returns tool calls for your client to run"). Discovery is therefore a controlled orchestration:
Wiro produces the research plan (queries) → the backend executes them with Scrape.do's Google Search API →
Wiro classifies the candidates. Wiro can only select candidate ids that came from the live search, so no URL
can be invented. Pages are then fetched live through Scrape.do.

Default models (all configurable): Wiro `openai/gpt-5-4-mini` (product/customer/market/planner) and
`openai/gpt-5-4` (decision); fal `fal-ai/nano-banana/edit` (image edit, `image_urls[]`) and
`fal-ai/kling-video/v2.5-turbo/standard/image-to-video` (`duration` "5"). Their existence and input schemas were
verified from the live catalogs; `npm run test:live` re-checks them. Prices are read at runtime from the
providers' catalogs (never hard-coded).

## Folder structure
```
src/
  config/        env (zod-validated), database (Prisma + pg adapter), redis
  routes/ controllers/ middleware/   REST API, auth, rate limit, validation, security, errors
  orchestrator/  analysis.orchestrator (stages, checkpoints), media.pipeline, types
  agents/        product, customer, market, decision
  services/      wiro, scrape, fal (adapters) · extraction, product (resolver), source-planner,
                 normalizer, validation, media, report, storage, cost, evaluation, analysis-view
  schemas/       zod schemas for agent outputs and the public API (→ OpenAPI)
  prompts/       per-agent prompts + shared security/evidence rules
  queues/        BullMQ queues and workers
  repositories/  analysis, product, usage
  utils/         logger, currency, stats, cost-calculator, retry, url-guard, errors
prisma/          schema + migrations
tests/           unit · integration · e2e · evaluation · live · fixtures/helpers (mock adapters)
benchmark/       ground-truth format + evaluation runner output
docs/            openapi.json, FRONTEND_INTEGRATION.md
```

## Setup
Requirements: Node ≥ 20, PostgreSQL ≥ 14, Redis ≥ 6, Chromium (for PDF; `CHROMIUM_EXECUTABLE_PATH`).

```bash
cd backend
npm install
cp .env.example .env        # fill in API keys, DATABASE_URL, REDIS_URL
```
PostgreSQL (example):
```bash
createuser -P aci && createdb -O aci aci
```
Redis (example):
```bash
redis-server --daemonize yes
```
Migrations + client:
```bash
npx prisma migrate deploy && npx prisma generate
```
Create an API user (prints the key once):
```bash
npm run user:create -- --email you@example.com --budget 50
```
Run API and worker (two processes):
```bash
npm run dev
```
```bash
npm run dev:worker
```
Production: `npm run build`, then `npm start` and `npm run start:worker`.
Docs: `http://localhost:3000/docs` · OpenAPI: `/openapi.json` · Health: `/health`.

> Behind an HTTPS proxy that Node's built-in `fetch` does not pick up automatically (e.g. sandboxed
> environments), start the processes with `NODE_USE_ENV_PROXY=1` (Node ≥ 22.21). Where outbound DNS is
> unavailable, set `URL_RESOLVE_DNS=false` (the other SSRF checks remain active).

### API keys
| Variable | Where |
|---|---|
| `WIRO_API_KEY` (+ `WIRO_API_SECRET` for Signature projects) | wiro.ai → Dashboard → Projects |
| `SCRAPEDO_TOKEN` | scrape.do dashboard |
| `FAL_KEY` | fal.ai dashboard → Keys |
| `PUBLIC_BASE_URL` (https) | enables fal webhooks; without it the worker polls the fal queue |

Missing keys never cause fake data: the affected stage fails with `SERVICE_NOT_CONFIGURED`, and
`/health` shows which integrations are configured.

## Tests
```bash
npm test                 # unit + integration + e2e + evaluation (needs Postgres + Redis; uses DB aci_test, Redis db 15)
npm run test:unit
npm run test:e2e         # full seller pipeline on MOCK adapters (tests/helpers/mocks.ts)
LIVE_TESTS=1 NODE_USE_ENV_PROXY=1 npm run test:live   # real provider checks (catalog checks need no keys)
npm run typecheck
```
Mock adapters exist only under `tests/` and are never used at runtime.

## API endpoints
| Method | Path | Purpose |
|---|---|---|
| POST | `/api/v1/analyses` | start (202, `Idempotency-Key` supported) |
| GET | `/api/v1/analyses/:id` | status + (partial) results |
| GET | `/api/v1/analyses/:id/events` | SSE progress |
| GET | `/api/v1/analyses/:id/report` | PDF (`?format=html`) |
| GET | `/api/v1/analyses/:id/metrics` | tokens, credits, costs, durations |
| GET | `/api/v1/analyses/:id/media/:mediaId/content` | stored media file |
| POST | `/api/v1/webhooks/fal` | fal queue webhook (signature-verified) |
| GET | `/health` | DB/Redis status + configured integrations |

## Cost measurement
- **Wiro**: one `llm_usage` row per call (agent, model, input/output/reasoning tokens, latency, status).
  `cost_usd` = `usage.cost` from the response (`reported`); if absent, tokens × catalog price
  (`estimated`). Calls whose output fails schema validation are stored as `INVALID_OUTPUT`.
- **Scrape.do**: one `scrape_usage` row per request with credits from `Scrape.do-Request-Cost`.
  USD is only computed when `SCRAPEDO_USD_PER_CREDIT` is set (plan-dependent) and is tagged `estimated`.
- **fal**: per media asset, model unit price from the pricing API × units (`estimated`); reused media costs 0.
- **Total** = Wiro + Scrape.do + fal + `INFRA_COST_PER_ANALYSIS_USD`, stored on the analysis; per-agent and
  a per-user seller cost summary in `/metrics`. Costs are never mixed: each value carries
  `reported | estimated | unknown`.
- **Limits**: monthly per-user budget (402 before start), per-analysis cap (`MAX_ANALYSIS_COST_USD`, media is
  skipped once reached), per-user hourly creation limit.

## Error handling
| Scenario | Behaviour |
|---|---|
| Invalid / internal URL | 400 `INVALID_URL` / `URL_NOT_ALLOWED` (SSRF guard: scheme, port, credentials, private IPs, DNS) |
| Not a product page | `failed` with `PRODUCT_NOT_FOUND` |
| Variant unknown | warning `VARIANT_UNRESOLVED`; only conflict-free listings compared |
| Scrape.do timeout / 502 / 429 | bounded retries with exponential backoff + escalation; 401 stops |
| Second source missing | warning `INSUFFICIENT_SOURCES`, status `partial`, nothing fabricated |
| Missing price / stock | `null` / `unknown`, listing excluded from statistics with a reason |
| Wiro error / rate limit / invalid JSON | retries, one repair round, module → `failed`, others kept (`partial`) |
| fal image failure | video attempted from the original photo; analysis kept |
| fal video failure / timeout | `generating_media: failed`, report still generated |
| PDF failure | HTML report kept, warning `PDF_FAILED` |
| Redis down | POST returns 503; `/health` degraded |
| PostgreSQL down | 500 / `/health` 503; worker jobs retried by BullMQ |
Re-delivered jobs resume from stored checkpoints, so completed paid calls are not repeated.

## Security & privacy
API keys only server-side (`.env` is git-ignored); hashed user API keys; per-user ownership checks (404 for
foreign ids); helmet headers, CORS allowlist, 16 kB body limit, rate limits; scraped content is fenced as
untrusted data in every prompt (prompt-injection rules); reviewer names/profiles are never read, e-mails and
phone numbers are masked; secrets are redacted from logs; webhook signatures verified; PDF rendering has
network access blocked. Only public pages are fetched — login-protected pages are not scraped.

## AI evaluation
See [benchmark/README.md](benchmark/README.md). The 15-product Buildathon ground truth must be filled
in manually; **no accuracy results have been measured yet**.

## Known limitations
- No live end-to-end run with real keys has been performed yet (keys were not available); adapters are
  verified against the official docs, by contract tests, and by live catalog checks.
- Many stores load reviews via XHR; the system uses JSON-LD/microdata reviews and verbatim-verified text
  from the rendered page, so review counts depend on what the page exposes.
- Prices in different currencies are never converted; they are reported separately.
