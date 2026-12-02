/**
 * LIVE provider checks against the real Wiro / Scrape.do / fal.ai APIs.
 * Run with: LIVE_TESTS=1 NODE_USE_ENV_PROXY=1 npm run test:live
 * Catalog checks need no API keys; the others run only when the matching key is set.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { env } from "../../src/config/env";
import { FalClient } from "../../src/services/fal.service";
import { ScrapeDoClient } from "../../src/services/scrape.service";
import { WiroLlmClient } from "../../src/services/wiro.service";

const live = process.env.LIVE_TESTS === "1";
const d = live ? describe : describe.skip;

d("Wiro (live)", () => {
  const models = [...new Set([env.WIRO_MODEL_PRODUCT, env.WIRO_MODEL_CUSTOMER, env.WIRO_MODEL_MARKET, env.WIRO_MODEL_DECISION, env.WIRO_MODEL_PLANNER])];
  it.each(models)("configured model %s exists on the Direct LLM Gateway with json_schema support", async (model) => {
    const info = await new WiroLlmClient("catalog-needs-no-key").modelInfo(model);
    expect(info.modes).toContain("json_schema");
    expect(info.inputModalities).toContain("text");
  });

  (env.WIRO_API_KEY ? it : it.skip)("returns schema-valid JSON with reported usage cost", async () => {
    const cred = env.WIRO_API_SECRET ? `${env.WIRO_API_KEY}:${env.WIRO_API_SECRET}` : env.WIRO_API_KEY!;
    const r = await new WiroLlmClient(cred).generateJson({
      agentName: "live_test",
      model: env.WIRO_MODEL_PRODUCT,
      system: "Return the requested JSON.",
      user: "Give the capital of Türkiye.",
      schema: z.object({ capital: z.string() }),
      schemaName: "capital",
      maxOutputTokens: 300,
    });
    expect(r.data.capital.toLowerCase()).toContain("ankara");
    expect(r.usage.inputTokens).toBeGreaterThan(0);
    expect(r.usage.costSource).toMatch(/reported|estimated/);
  });
});

d("fal.ai (live)", () => {
  it.each([env.FAL_IMAGE_MODEL, env.FAL_VIDEO_MODEL])("configured model %s is active in the fal catalog", async (model) => {
    const res = await fetch(`${env.FAL_PLATFORM_BASE_URL}/models?endpoint_id=${encodeURIComponent(model)}`);
    const json = (await res.json()) as { models: { endpoint_id: string; metadata: { status: string } }[] };
    expect(json.models[0]).toMatchObject({ endpoint_id: model, metadata: { status: "active" } });
  });

  (env.FAL_KEY ? it : it.skip)("reads unit pricing with the API key", async () => {
    const p = await new FalClient(env.FAL_KEY!).unitPrice(env.FAL_IMAGE_MODEL);
    expect(p?.unitPrice).toBeGreaterThan(0);
  });
});

d("Scrape.do (live)", () => {
  (env.SCRAPEDO_TOKEN ? it : it.skip)("scrapes a public page and reports credits", async () => {
    const r = await new ScrapeDoClient(env.SCRAPEDO_TOKEN!).scrape("https://httpbin.co/anything", { escalate: false });
    expect(r.html.length).toBeGreaterThan(0);
    expect(r.attempts[0]!.creditsUsed).not.toBeNull();
  });
});
