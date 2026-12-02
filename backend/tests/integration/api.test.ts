import http from "node:http";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { disconnectPrisma, getPrisma } from "../../src/config/database";
import { closeRedis, createRedis, getRedis } from "../../src/config/redis";
import { closeAnalysisQueue, enqueueAnalysis, getAnalysisQueue } from "../../src/queues/analysis.queue";
import { closeMediaQueue, enqueueMediaPoll, enqueueMediaStart, getMediaQueue } from "../../src/queues/media.queue";
import { FalWebhookVerifier } from "../../src/services/fal.service";
import { ORIGIN_URL } from "../fixtures/pages";
import { createUser, resetDb } from "../helpers/db";
import { buildHarness } from "../helpers/harness";

const enqueued: string[] = [];
const harness = buildHarness();
const app = createApp({
  db: getPrisma(),
  redis: getRedis,
  createSubscriber: () => createRedis("test-sub"),
  enqueueAnalysis: async (id) => void enqueued.push(id),
  webhookVerifier: new FalWebhookVerifier(async () => Response.json({ keys: [] })),
  mediaPipeline: harness.pipeline,
});

beforeAll(async () => {
  await getRedis().flushdb();
});
beforeEach(async () => {
  enqueued.length = 0;
  await resetDb();
});
afterAll(async () => {
  await closeAnalysisQueue();
  await closeMediaQueue();
  await closeRedis();
  await disconnectPrisma();
});

describe("POST /api/v1/analyses", () => {
  it("requires an API key", async () => {
    const r = await request(app).post("/api/v1/analyses").send({ productUrl: ORIGIN_URL });
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe("UNAUTHORIZED");
  });

  it("returns 202 with an analysis id and enqueues the job", async () => {
    const { key } = await createUser();
    const r = await request(app).post("/api/v1/analyses").set("Authorization", `Bearer ${key}`).send({ role: "seller", productUrl: ORIGIN_URL, currency: "TRY" });
    expect(r.status).toBe(202);
    expect(r.body).toMatchObject({ status: "queued", analysisId: expect.any(String), eventsUrl: expect.stringContaining("/events") });
    expect(r.headers.location).toBe(`/api/v1/analyses/${r.body.analysisId}`);
    expect(enqueued).toEqual([r.body.analysisId]);
  });

  it("defaults to a seller analysis when role is omitted", async () => {
    const { key } = await createUser();
    const r = await request(app).post("/api/v1/analyses").set("Authorization", `Bearer ${key}`).send({ productUrl: ORIGIN_URL });
    expect(r.status).toBe(202);
    const job = await getPrisma().analysisJob.findUniqueOrThrow({ where: { id: r.body.analysisId } });
    expect(job.role).toBe("seller");
  });

  it("is idempotent with Idempotency-Key", async () => {
    const { key } = await createUser();
    const send = () => request(app).post("/api/v1/analyses").set("Authorization", `Bearer ${key}`).set("Idempotency-Key", "k-1").send({ productUrl: ORIGIN_URL });
    const [a, b] = [await send(), await send()];
    expect(a.body.analysisId).toBe(b.body.analysisId);
    expect(enqueued).toHaveLength(1);
  });

  it.each([
    [{ role: "buyer", productUrl: ORIGIN_URL }, "VALIDATION_ERROR"], // buyer mode was removed
    [{ role: "admin", productUrl: ORIGIN_URL }, "VALIDATION_ERROR"],
    [{}, "VALIDATION_ERROR"],
    [{ productUrl: ORIGIN_URL, extra: 1 }, "VALIDATION_ERROR"],
    [{ productUrl: "http://127.0.0.1:8080/admin" }, "URL_NOT_ALLOWED"],
    [{ productUrl: "file:///etc/passwd" }, "INVALID_URL"],
  ])("rejects invalid input %j", async (body, code) => {
    const { key } = await createUser();
    const r = await request(app).post("/api/v1/analyses").set("Authorization", `Bearer ${key}`).send(body);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe(code);
    expect(enqueued).toHaveLength(0);
  });

  it("enforces the monthly budget", async () => {
    const { key, user } = await createUser(undefined, 1.5);
    await getPrisma().analysisJob.create({ data: { userId: user.id, role: "seller", productUrl: ORIGIN_URL, status: "completed", totalCostUsd: 1.2 } });
    const r = await request(app).post("/api/v1/analyses").set("Authorization", `Bearer ${key}`).send({ productUrl: ORIGIN_URL });
    expect(r.status).toBe(402);
    expect(r.body.error.code).toBe("BUDGET_EXCEEDED");
  });

  it("rejects oversized bodies", async () => {
    const { key } = await createUser();
    const r = await request(app).post("/api/v1/analyses").set("Authorization", `Bearer ${key}`).send({ productUrl: `${ORIGIN_URL}?q=${"a".repeat(20_000)}` });
    expect(r.status).toBe(413);
  });
});

describe("GET endpoints", () => {
  it("returns a full result after a pipeline run and hides it from other users", async () => {
    const { key, user } = await createUser();
    const other = await createUser();
    const job = await harness.repo.create({ userId: user.id, role: "seller", productUrl: ORIGIN_URL, language: "tr", currency: null, idempotencyKey: null });
    await harness.runToEnd(job.id);

    const r = await request(app).get(`/api/v1/analyses/${job.id}`).set("Authorization", `Bearer ${key}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ analysisId: job.id, role: "seller", status: "completed", progress: 100 });
    for (const k of ["product", "sources", "listings", "marketAnalysis", "customerInsights", "decision", "media", "report", "metrics"]) expect(r.body).toHaveProperty(k);
    // review/question evidence links back to the page it came from (fixtures: R1,R2,Q1 on origin S1; R3,R4 on store B S2)
    expect(r.body.evidenceSources).toEqual({ R1: "S1", R2: "S1", R3: "S2", R4: "S2", Q1: "S1" });

    const forbidden = await request(app).get(`/api/v1/analyses/${job.id}`).set("Authorization", `Bearer ${other.key}`);
    expect(forbidden.status).toBe(404);

    const metrics = await request(app).get(`/api/v1/analyses/${job.id}/metrics`).set("Authorization", `Bearer ${key}`);
    expect(metrics.status).toBe(200);
    expect(metrics.body.cost.byAgent.decision_seller.calls).toBe(1);
    expect(metrics.body.scrapeRequests.length).toBeGreaterThan(0);
    expect(metrics.body.mediaGenerations.map((m: { type: string }) => m.type).sort()).toEqual(["image", "video"]);
    expect(metrics.body.roleCostSummary).toMatchObject({ role: "seller", analyses: 1 });

    const pdf = await request(app).get(`/api/v1/analyses/${job.id}/report`).set("Authorization", `Bearer ${key}`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    expect(pdf.status).toBe(200);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe("%PDF");

    const html = await request(app).get(`/api/v1/analyses/${job.id}/report?format=html`).set("Authorization", `Bearer ${key}`);
    expect(html.status).toBe(200);
    expect(html.headers["content-security-policy"]).toContain("default-src 'none'");

    const media = r.body.media.find((m: { mediaType: string }) => m.mediaType === "image");
    const file = await request(app).get(media.mediaUrl).set("Authorization", `Bearer ${key}`);
    expect(file.status).toBe(200);
    expect(file.headers["content-type"]).toBe("image/png");
  });

  it("returns 409 for a report that is not ready and 404 for bad ids", async () => {
    const { key, user } = await createUser();
    const job = await harness.repo.create({ userId: user.id, role: "seller", productUrl: ORIGIN_URL, language: "tr", currency: null, idempotencyKey: null });
    const r = await request(app).get(`/api/v1/analyses/${job.id}/report`).set("Authorization", `Bearer ${key}`);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("REPORT_NOT_READY");
    expect((await request(app).get("/api/v1/analyses/not-a-uuid").set("Authorization", `Bearer ${key}`)).status).toBe(404);
  });
});

describe("GET /api/v1/analyses/:id/events (SSE)", () => {
  it("streams snapshot + replayed + live events and closes on completion", async () => {
    const { key, user } = await createUser();
    const job = await harness.repo.create({ userId: user.id, role: "seller", productUrl: ORIGIN_URL, language: "tr", currency: null, idempotencyKey: null });
    const server = app.listen(0);
    const port = (server.address() as { port: number }).port;
    const body = await new Promise<string>((resolve, reject) => {
      http
        .get(`http://127.0.0.1:${port}/api/v1/analyses/${job.id}/events?access_token=${key}`, (res) => {
          expect(res.headers["content-type"]).toContain("text/event-stream");
          let data = "";
          res.on("data", (c) => (data += c));
          res.on("end", () => resolve(data));
          // start the pipeline once the stream is open: events arrive live via Redis pub/sub
          setTimeout(() => void harness.runToEnd(job.id).catch(reject), 100);
        })
        .on("error", reject);
    });
    server.close();
    expect(body).toMatch(/^event: snapshot/m);
    expect(body).toContain("event: stage");
    expect(body).toContain('"stage":"collecting_data"');
    expect(body).toMatch(/event: completed\ndata: .*"status":"completed"/);
    const ids = [...body.matchAll(/^id: (\d+)$/gm)].map((m) => Number(m[1]));
    expect(ids).toEqual([...ids].sort((a, b) => a - b)); // ordered, no duplicates
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("POST /api/v1/webhooks/fal", () => {
  it("rejects unsigned webhooks", async () => {
    const r = await request(app).post("/api/v1/webhooks/fal").set("content-type", "application/json").send('{"request_id":"x","status":"OK","payload":{}}');
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe("WEBHOOK_INVALID");
  });
});

describe("GET /health and docs", () => {
  it("reports infrastructure status and which integrations have keys", async () => {
    const r = await request(app).get("/health");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: "ok", checks: { database: "ok", redis: "ok" }, integrations: { wiro: false, scrapedo: false, fal: false } });
  });
  it("serves the OpenAPI document", async () => {
    const r = await request(app).get("/openapi.json");
    expect(r.status).toBe(200);
    expect(Object.keys(r.body.paths)).toEqual(expect.arrayContaining(["/api/v1/analyses", "/api/v1/analyses/{id}", "/api/v1/analyses/{id}/events", "/api/v1/webhooks/fal", "/health"]));
  });
});

describe("BullMQ queue", () => {
  it("deduplicates jobs by analysis id", async () => {
    const q = getAnalysisQueue();
    await q.obliterate({ force: true });
    await enqueueAnalysis("11111111-1111-4111-8111-111111111111");
    await enqueueAnalysis("11111111-1111-4111-8111-111111111111");
    expect(await q.getJobCounts("waiting", "delayed", "active")).toMatchObject({ waiting: 1 });
    await q.obliterate({ force: true });
  });
});

describe("BullMQ media queue", () => {
  const req = { analysisId: "22222222-2222-4222-8222-222222222222", productImageUrl: "https://x.example.com/a.png", productName: "p", imagePrompt: "i", videoPrompt: "v" };
  it("enqueues poll jobs as kind=poll even when built from a start job's data (live-run regression)", async () => {
    const q = getMediaQueue();
    await q.obliterate({ force: true });
    const startData = { ...req, kind: "start" as const }; // what the worker passes on
    await enqueueMediaPoll(startData, "asset-1", "image", 1, 0);
    await enqueueMediaPoll(startData, "asset-1", "image", 1, 0); // same attempt number must still be queued
    const jobs = await q.getJobs(["waiting", "delayed"]);
    expect(jobs).toHaveLength(2);
    expect(jobs.every((j) => j.data.kind === "poll" && (j.data as { assetId: string }).assetId === "asset-1")).toBe(true);
    await enqueueMediaStart({ ...req, kind: "poll", assetId: "x" } as never);
    const start = (await q.getJobs(["waiting"])).find((j) => j.name === "start")!;
    expect(start.data).toEqual({ ...req, kind: "start" });
    await q.obliterate({ force: true });
  });
});
