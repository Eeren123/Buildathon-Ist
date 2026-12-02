/**
 * Create a user and print a new API key (shown once; only its hash is stored).
 *   npm run user:create -- --email dev@example.com [--budget 50]
 */
import { disconnectPrisma, getPrisma } from "../src/config/database";
import { generateApiKey } from "../src/middleware/auth.middleware";

async function main() {
  const args = process.argv.slice(2);
  const get = (name: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const email = get("email");
  if (!email || !/^[^@\s]+@[^@\s]+$/.test(email)) throw new Error("Usage: npm run user:create -- --email you@example.com [--budget 50]");
  const budget = get("budget");
  const { key, hash, prefix } = generateApiKey();
  const db = getPrisma();
  const user = await db.user.upsert({
    where: { email },
    create: { email, apiKeyHash: hash, apiKeyPrefix: prefix, monthlyBudgetUsd: budget ? Number(budget) : null },
    update: { apiKeyHash: hash, apiKeyPrefix: prefix, ...(budget ? { monthlyBudgetUsd: Number(budget) } : {}) },
  });
  console.log(JSON.stringify({ userId: user.id, email: user.email, apiKey: key, note: "Store this key now; it cannot be shown again." }, null, 2));
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => disconnectPrisma());
