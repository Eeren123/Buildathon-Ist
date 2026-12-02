import type { PrismaClient } from "../../generated/prisma/client";
import { env } from "../config/env";
import { AppError } from "../utils/errors";

/**
 * Budget gate: an analysis may start only if this month's recorded spend plus the
 * configured per-analysis estimate stays within the user's monthly budget.
 */
export async function assertWithinBudget(db: PrismaClient, user: { id: string; monthlyBudgetUsd: number | null }): Promise<void> {
  const budget = user.monthlyBudgetUsd ?? env.DEFAULT_MONTHLY_BUDGET_USD;
  if (budget <= 0) return; // 0 = unlimited
  const start = new Date();
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  const agg = await db.analysisJob.aggregate({ where: { userId: user.id, createdAt: { gte: start } }, _sum: { totalCostUsd: true } });
  // In-flight analyses have no total yet: reserve the estimate for each of them.
  const inFlight = await db.analysisJob.count({ where: { userId: user.id, createdAt: { gte: start }, totalCostUsd: null } });
  const committed = Number(agg._sum.totalCostUsd ?? 0) + inFlight * env.ESTIMATED_ANALYSIS_COST_USD;
  if (committed + env.ESTIMATED_ANALYSIS_COST_USD > budget) {
    throw new AppError("BUDGET_EXCEEDED", `Monthly budget of ${budget} USD would be exceeded (committed ≈ ${committed.toFixed(2)} USD).`, 402);
  }
}

export async function roleCostSummary(db: PrismaClient, userId: string, role: "buyer" | "seller") {
  const agg = await db.analysisJob.aggregate({
    where: { userId, role, status: { in: ["completed", "partial", "failed"] }, totalCostUsd: { not: null } },
    _sum: { totalCostUsd: true },
    _count: true,
  });
  const total = Number(agg._sum.totalCostUsd ?? 0);
  return { role, analyses: agg._count, totalUsd: Math.round(total * 1e6) / 1e6, averageUsd: agg._count ? Math.round((total / agg._count) * 1e6) / 1e6 : 0 };
}
