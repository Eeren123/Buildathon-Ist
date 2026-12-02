import assert from "node:assert/strict";
import test from "node:test";
import { getAnalysis, startAnalysis } from "../server/analysis-proxy.mjs";

const config = { backendOrigin: "http://127.0.0.1:3000", apiKey: "fixture-server-token" };
const productUrl = "https://shop.example/product";

function request(body, extraHeaders = {}) {
  return new Request("http://127.0.0.1:4173/api/v1/analyses", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...extraHeaders },
    body: JSON.stringify(body),
  });
}

test("the bridge forwards a seller request with server credentials and idempotency", async () => {
  const responseBody = {
    analysisId: "e5647855-62a9-4abe-b380-f74de9a0206d",
    status: "queued",
    eventsUrl: "/api/v1/analyses/e5647855-62a9-4abe-b380-f74de9a0206d/events",
    resultUrl: "/api/v1/analyses/e5647855-62a9-4abe-b380-f74de9a0206d",
  };

  const response = await startAnalysis(
    request({ productUrl, role: "buyer" }, { "Idempotency-Key": "submission-1", Authorization: "Bearer client-value" }),
    config,
    async (url, options) => {
      assert.equal(String(url), "http://127.0.0.1:3000/api/v1/analyses");
      assert.equal(options.method, "POST");
      assert.equal(options.headers.get("Authorization"), "Bearer fixture-server-token");
      assert.equal(options.headers.get("Idempotency-Key"), "submission-1");
      assert.equal(options.redirect, "error");
      assert.deepEqual(JSON.parse(options.body), { productUrl, role: "seller", language: "tr", currency: "TRY" });
      return Response.json(responseBody, { status: 202 });
    },
  );

  assert.equal(response.status, 202);
  assert.equal(response.headers.has("Authorization"), false);
  assert.deepEqual(await response.json(), responseBody);
});

test("invalid link input is rejected before contacting the backend", async () => {
  const response = await startAnalysis(
    request({ productUrl: "AirPods Pro" }),
    config,
    async () => assert.fail("the backend should not receive a name"),
  );
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, "INVALID_URL");
});

test("the bridge preserves the backend rate limit response and retry time", async () => {
  const response = await startAnalysis(request({ productUrl }), config, async () =>
    Response.json(
      { error: { code: "RATE_LIMITED", message: "Yoğunluk nedeniyle bekleyin." } },
      { status: 429, headers: { "Retry-After": "15" } },
    ),
  );

  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Retry-After"), "15");
  assert.equal((await response.json()).error.code, "RATE_LIMITED");
});

test("missing server credentials and backend network failure return safe errors", async () => {
  const missing = await startAnalysis(request({ productUrl }), { ...config, apiKey: "" },
    async () => assert.fail("the request needs server credentials"));
  const offline = await startAnalysis(request({ productUrl }), config, async () => {
    throw new Error("private upstream error detail");
  });

  for (const response of [missing, offline]) {
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, "BACKEND_UNAVAILABLE");
  }
});

test("the bridge reads progress from the authenticated analysis endpoint", async () => {
  const analysisId = "e5647855-62a9-4abe-b380-f74de9a0206d";
  const path = `/api/v1/analyses/${analysisId}`;
  const snapshot = { analysisId, status: "collecting_data", progress: 32 };
  const response = await getAnalysis(
    new Request(`http://127.0.0.1:4173${path}`),
    analysisId,
    config,
    async (url, options) => {
      assert.equal(String(url), `http://127.0.0.1:3000${path}`);
      assert.equal(options.method, "GET");
      assert.equal(options.headers.get("Authorization"), "Bearer fixture-server-token");
      return Response.json(snapshot);
    },
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), snapshot);
});
