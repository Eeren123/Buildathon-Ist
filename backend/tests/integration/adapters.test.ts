import { generateKeyPairSync, createHash, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { FalClient, FalWebhookVerifier } from "../../src/services/fal.service";
import { ScrapeDoClient } from "../../src/services/scrape.service";
import { toStrictJsonSchema, WiroLlmClient } from "../../src/services/wiro.service";

/** Adapter contract tests: the real adapters against a fake HTTP layer (request shapes match the verified docs). */

type Call = { url: string; init?: RequestInit };
function fakeFetch(responder: (url: string, init: RequestInit | undefined, n: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return responder(String(input), init, calls.length);
  }) as typeof fetch;
  return { fn, calls };
}

const PRODUCT_HTML = `<html><head><script type="application/ld+json">{"@type":"Product","name":"Acme X12","offers":{"price":"10","priceCurrency":"TRY"}}</script></head><body><h1>Acme X12</h1>${"x".repeat(900)}</body></html>`;

describe("ScrapeDoClient", () => {
  it("uses the documented API shape and reads cost headers", async () => {
    const f = fakeFetch(() => new Response(PRODUCT_HTML, { status: 200, headers: { "Scrape.do-Request-Cost": "1", "Scrape.do-Initial-Status-Code": "200", "Scrape.do-Resolved-Url": "https://shop.example.com/x12?ref=1" } }));
    const c = new ScrapeDoClient("TOKEN", f.fn, "https://api.scrape.do");
    const r = await c.scrape("https://shop.example.com/x12");
    const u = new URL(f.calls[0]!.url);
    expect(u.origin + u.pathname).toBe("https://api.scrape.do/");
    expect(u.searchParams.get("token")).toBe("TOKEN");
    expect(u.searchParams.get("url")).toBe("https://shop.example.com/x12");
    expect(u.searchParams.has("render")).toBe(false); // economical first
    expect(u.searchParams.has("super")).toBe(false);
    expect(r).toMatchObject({ method: "normal", resolvedUrl: "https://shop.example.com/x12?ref=1" });
    expect(r.attempts[0]).toMatchObject({ creditsUsed: 1, httpStatus: 200, ok: true });
  });

  it("escalates to render only when the page lacks product content", async () => {
    const f = fakeFetch((url) => {
      const rendered = new URL(url).searchParams.get("render") === "true";
      return new Response(rendered ? PRODUCT_HTML : "<html><body>loading…</body></html>", { status: 200, headers: { "Scrape.do-Request-Cost": rendered ? "5" : "1" } });
    });
    const c = new ScrapeDoClient("T", f.fn);
    const r = await c.scrape("https://spa.example.com/p/1", { needsContent: (h) => h.includes("ld+json") });
    expect(r.method).toBe("render");
    expect(r.attempts.map((a) => [a.method, a.creditsUsed])).toEqual([
      ["normal", 1],
      ["render", 5],
    ]);
  });

  it("does not retry or escalate on 401 (no credits / bad token)", async () => {
    const f = fakeFetch(() => new Response("no credits", { status: 401 }));
    await expect(new ScrapeDoClient("T", f.fn).scrape("https://a.example.com/p")).rejects.toMatchObject({ httpStatus: 401 });
    expect(f.calls).toHaveLength(1);
  });

  it("retries 502 then succeeds", async () => {
    const f = fakeFetch((_u, _i, n) => (n === 1 ? new Response("fail", { status: 502 }) : new Response(PRODUCT_HTML, { status: 200, headers: { "Scrape.do-Request-Cost": "1" } })));
    const r = await new ScrapeDoClient("T", f.fn).scrape("https://a.example.com/p");
    expect(f.calls).toHaveLength(2);
    expect(r.method).toBe("normal");
  }, 20_000);

  it("stops escalating on a target 404", async () => {
    const f = fakeFetch(() => new Response("not found", { status: 404, headers: { "Scrape.do-Request-Cost": "1" } }));
    await expect(new ScrapeDoClient("T", f.fn).scrape("https://a.example.com/gone")).rejects.toMatchObject({ code: "SCRAPE_BLOCKED" });
    expect(f.calls).toHaveLength(1);
  });

  it("searches Google live (cache=false) through the plugin endpoint", async () => {
    const f = fakeFetch(() => Response.json({ organic_results: [{ position: 1, title: "A", link: "https://s.example.com/a", snippet: "s", source: "s" }, { title: "no link" }] }, { headers: { "Scrape.do-Request-Cost": "10" } }));
    const r = await new ScrapeDoClient("T", f.fn).search("acme x12");
    const u = new URL(f.calls[0]!.url);
    expect(u.pathname).toBe("/plugin/google/search");
    expect(u.searchParams.get("q")).toBe("acme x12");
    expect(u.searchParams.get("cache")).toBe("false");
    expect(r.results).toHaveLength(1);
    expect(r.attempt.creditsUsed).toBe(10);
  });
});

describe("Google redirect resolution", () => {
  it("replaces goto links with destinations and drops unresolved ones", async () => {
    const f = fakeFetch((url) => {
      const u = new URL(url);
      if (u.pathname === "/plugin/google/search")
        return Response.json({ organic_results: [
          { position: 1, title: "A", link: "https://www.google.com.tr/goto?url=CAES1" },
          { position: 2, title: "B", link: "https://www.google.com.tr/goto?url=BAD" },
          { position: 3, title: "C", link: "https://direct.example.com/p" },
        ] });
      const target = u.searchParams.get("url")!;
      return target.endsWith("CAES1") ? Response.json({ destination: "https://store.example.com/x", credits_used: 0 }) : new Response("{}", { status: 502 });
    });
    const r = await new ScrapeDoClient("T", f.fn).search("q");
    expect(r.results.map((x) => x.link)).toEqual(["https://store.example.com/x", "https://direct.example.com/p"]);
    const gotoCall = f.calls.find((c) => c.url.includes("/plugin/google/goto"))!;
    expect(new URL(gotoCall.url).searchParams.get("url")).toBe("https://www.google.com.tr/goto?url=CAES1");
  });
});

describe("WiroLlmClient", () => {
  const schema = z.object({ answer: z.string(), score: z.number().nullable() });
  const modelInfo = (modes: string[]) =>
    Response.json({ id: "openai/gpt-5-4-mini", capabilities: { structured_output_modes: modes, strict_json_schema: true, input_modalities: ["text", "image"] }, pricing: { prompt: "0.00000075", completion: "0.0000045" } });

  it("sends a strict json_schema request with Bearer auth and records reported cost", async () => {
    const f = fakeFetch((url) =>
      url.endsWith("/models/openai/gpt-5-4-mini")
        ? modelInfo(["json_object", "json_schema"])
        : Response.json({ choices: [{ message: { content: '{"answer":"ok","score":null}' }, finish_reason: "stop" }], usage: { prompt_tokens: 120, completion_tokens: 30, completion_tokens_details: { reasoning_tokens: 7 }, cost: 0.00042 } }),
    );
    const usages: unknown[] = [];
    const c = new WiroLlmClient("KEY:SECRET", f.fn, "https://llm.wiro.ai/v1");
    const r = await c.generateJson({ agentName: "t", model: "openai/gpt-5-4-mini", system: "s", user: "u", schema, schemaName: "x", onUsage: (u) => void usages.push(u) });
    expect(r.data).toEqual({ answer: "ok", score: null });
    const call = f.calls[1]!;
    expect(call.url).toBe("https://llm.wiro.ai/v1/chat/completions");
    expect((call.init!.headers as Record<string, string>).Authorization).toBe("Bearer KEY:SECRET");
    const body = JSON.parse(String(call.init!.body));
    expect(body.response_format).toMatchObject({ type: "json_schema", json_schema: { name: "x", strict: true } });
    expect(body.response_format.json_schema.schema).toMatchObject({ additionalProperties: false, required: ["answer", "score"] });
    expect(r.usage).toMatchObject({ inputTokens: 120, outputTokens: 30, reasoningTokens: 7, costUsd: 0.00042, costSource: "reported", status: "success" });
    expect(usages).toHaveLength(1);
  });

  it("falls back to an estimated cost from catalog pricing when usage.cost is absent", async () => {
    const f = fakeFetch((url) =>
      url.includes("/models/") ? modelInfo(["json_schema"]) : Response.json({ choices: [{ message: { content: '{"answer":"a","score":1}' } }], usage: { prompt_tokens: 1_000_000, completion_tokens: 0 } }),
    );
    const r = await new WiroLlmClient("K", f.fn).generateJson({ agentName: "t", model: "openai/gpt-5-4-mini", system: "s", user: "u", schema, schemaName: "x" });
    expect(r.usage).toMatchObject({ costUsd: 0.75, costSource: "estimated" });
  });

  it("uses json_object + inline schema when json_schema is not declared, and repairs invalid output once", async () => {
    let n = 0;
    const f = fakeFetch((url) => {
      if (url.includes("/models/")) return modelInfo(["json_object"]);
      n += 1;
      const content = n === 1 ? '{"answer": 5}' : '{"answer":"fixed","score":2}';
      return Response.json({ choices: [{ message: { content } }], usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.000001 } });
    });
    const r = await new WiroLlmClient("K", f.fn).generateJson({ agentName: "t", model: "openai/gpt-5-4-mini", system: "s", user: "u", schema, schemaName: "x" });
    expect(r.data.answer).toBe("fixed");
    const first = JSON.parse(String(f.calls[1]!.init!.body));
    expect(first.response_format).toEqual({ type: "json_object" });
    expect(first.messages[0].content).toContain("JSON Schema");
    const second = JSON.parse(String(f.calls[2]!.init!.body));
    expect(second.messages.at(-1).content).toMatch(/previous answer was invalid/);
  });

  it("surfaces 429 as a retryable rate-limit error and logs failed usage", async () => {
    const usages: { status: string }[] = [];
    const f = fakeFetch((url) => (url.includes("/models/") ? modelInfo(["json_schema"]) : new Response("{}", { status: 429 })));
    await expect(
      new WiroLlmClient("K", f.fn).generateJson({ agentName: "t", model: "openai/gpt-5-4-mini", system: "s", user: "u", schema, schemaName: "x", onUsage: (u) => void usages.push(u) }),
    ).rejects.toMatchObject({ code: "LLM_RATE_LIMITED" });
    expect(usages.length).toBe(3); // first try + 2 retries, each recorded
    expect(usages.every((u) => u.status === "error")).toBe(true);
  }, 30_000);

  it("sends images as image_url parts", async () => {
    const f = fakeFetch((url) => (url.includes("/models/") ? modelInfo(["json_schema"]) : Response.json({ choices: [{ message: { content: '{"answer":"a","score":null}' } }], usage: {} })));
    await new WiroLlmClient("K", f.fn).generateJson({ agentName: "t", model: "openai/gpt-5-4-mini", system: "s", user: "u", schema, schemaName: "x", images: ["https://a/1.png"] });
    const body = JSON.parse(String(f.calls[1]!.init!.body));
    expect(body.messages[1].content).toEqual([{ type: "text", text: "u" }, { type: "image_url", image_url: { url: "https://a/1.png" } }]);
  });

  it("produces strict JSON schemas recursively", () => {
    const js = toStrictJsonSchema(z.object({ a: z.object({ b: z.string().nullable() }), c: z.array(z.object({ d: z.number() })) })) as Record<string, any>;
    expect(js.required).toEqual(["a", "c"]);
    expect(js.properties.a.additionalProperties).toBe(false);
    expect(js.properties.c.items.required).toEqual(["d"]);
  });
});

describe("FalClient", () => {
  it("submits to the queue with Key auth and the fal_webhook parameter", async () => {
    const f = fakeFetch(() => Response.json({ request_id: "r-1", status: "IN_QUEUE", status_url: "https://queue.fal.run/fal-ai/nano-banana/requests/r-1/status", response_url: "https://queue.fal.run/fal-ai/nano-banana/requests/r-1" }));
    const r = await new FalClient("FALKEY", f.fn).submit("fal-ai/nano-banana/edit", { prompt: "p", image_urls: ["https://x/y.png"] }, "https://api.example.com/api/v1/webhooks/fal");
    expect(f.calls[0]!.url).toBe("https://queue.fal.run/fal-ai/nano-banana/edit?fal_webhook=https%3A%2F%2Fapi.example.com%2Fapi%2Fv1%2Fwebhooks%2Ffal");
    expect((f.calls[0]!.init!.headers as Record<string, string>).Authorization).toBe("Key FALKEY");
    expect(r).toEqual({ requestId: "r-1", statusUrl: "https://queue.fal.run/fal-ai/nano-banana/requests/r-1/status", responseUrl: "https://queue.fal.run/fal-ai/nano-banana/requests/r-1" });
  });

  it("reports failed requests that end as COMPLETED with an error", async () => {
    const f = fakeFetch(() => Response.json({ status: "COMPLETED", request_id: "r", error: "boom", error_type: "internal_error" }));
    const s = await new FalClient("K", f.fn).status("https://queue.fal.run/a/b/requests/r/status");
    expect(s).toMatchObject({ status: "COMPLETED", error: "boom", errorType: "internal_error" });
  });

  it("refuses to call non-fal status URLs", async () => {
    const f = fakeFetch(() => Response.json({}));
    await expect(new FalClient("K", f.fn).status("https://evil.example.com/status")).rejects.toBeTruthy();
    expect(f.calls).toHaveLength(0);
  });

  it("reads unit prices from the platform pricing API", async () => {
    const f = fakeFetch(() => Response.json({ prices: [{ endpoint_id: "fal-ai/x", unit_price: 0.039, unit: "image", currency: "USD" }], has_more: false }));
    expect(await new FalClient("K", f.fn).unitPrice("fal-ai/x")).toEqual({ unitPrice: 0.039, unit: "image", currency: "USD" });
    expect(f.calls[0]!.url).toBe("https://api.fal.ai/v1/models/pricing?endpoint_id=fal-ai%2Fx");
  });
});

describe("FalWebhookVerifier (ED25519 + JWKS)", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const x = publicKey.export({ format: "jwk" }).x as string;
  const jwks = fakeFetch(() => Response.json({ keys: [{ kty: "OKP", crv: "Ed25519", x }] }));
  const now = 1_800_000_000_000;
  const verifier = new FalWebhookVerifier(jwks.fn, "https://rest.fal.ai/.well-known/jwks.json", () => now);

  const signed = (body: string, ts = Math.floor(now / 1000)) => {
    const msg = `req-1\nuser-1\n${ts}\n${createHash("sha256").update(body).digest("hex")}`;
    return {
      "x-fal-webhook-request-id": "req-1",
      "x-fal-webhook-user-id": "user-1",
      "x-fal-webhook-timestamp": String(ts),
      "x-fal-webhook-signature": sign(null, Buffer.from(msg), privateKey).toString("hex"),
    };
  };

  it("accepts a correctly signed body", async () => {
    const body = '{"request_id":"req-1","status":"OK","payload":{}}';
    expect(await verifier.verify(signed(body), Buffer.from(body))).toBe(true);
  });
  it("rejects a tampered body", async () => {
    const body = '{"request_id":"req-1","status":"OK","payload":{}}';
    expect(await verifier.verify(signed(body), Buffer.from(body.replace("OK", "ERROR")))).toBe(false);
  });
  it("rejects stale timestamps (replay) and missing headers", async () => {
    const body = "{}";
    expect(await verifier.verify(signed(body, Math.floor(now / 1000) - 301), Buffer.from(body))).toBe(false);
    expect(await verifier.verify({}, Buffer.from(body))).toBe(false);
  });
});
