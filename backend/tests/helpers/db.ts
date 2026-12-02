import { getPrisma } from "../../src/config/database";
import { generateApiKey } from "../../src/middleware/auth.middleware";

export async function resetDb(): Promise<void> {
  const db = getPrisma();
  await db.$executeRawUnsafe(
    "TRUNCATE analysis_events, reports, media_assets, scrape_usage, llm_usage, insights, product_questions, reviews, product_listings, sources, analysis_jobs, products, users RESTART IDENTITY CASCADE",
  );
}

export async function createUser(email = `u${Math.random().toString(36).slice(2)}@test.local`, budget?: number) {
  const { key, hash, prefix } = generateApiKey();
  const user = await getPrisma().user.create({ data: { email, apiKeyHash: hash, apiKeyPrefix: prefix, monthlyBudgetUsd: budget ?? null } });
  return { user, key };
}
