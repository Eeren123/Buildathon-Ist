import { createHash, randomBytes } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { getPrisma } from "../config/database";
import { AppError } from "../utils/errors";

/**
 * API-key authentication. Keys look like `aci_<random>`; only a SHA-256 hash is stored.
 * Every analysis is owned by a user; ownership is enforced on every read.
 */
export interface AuthedUser {
  id: string;
  email: string;
  monthlyBudgetUsd: number | null;
}

declare module "express-serve-static-core" {
  interface Request {
    user?: AuthedUser;
    requestId?: string;
  }
}

export const hashApiKey = (key: string) => createHash("sha256").update(key).digest("hex");

export function generateApiKey(): { key: string; hash: string; prefix: string } {
  const key = `aci_${randomBytes(24).toString("base64url")}`;
  return { key, hash: hashApiKey(key), prefix: key.slice(0, 8) };
}

function extractKey(req: Request, allowQueryToken: boolean): string | null {
  const auth = req.header("authorization");
  if (auth?.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  const x = req.header("x-api-key");
  if (x) return x.trim();
  // EventSource cannot set headers; SSE endpoint alone accepts ?access_token=
  if (allowQueryToken && typeof req.query.access_token === "string") return req.query.access_token;
  return null;
}

export function requireAuth(opts: { allowQueryToken?: boolean } = {}) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const key = extractKey(req, opts.allowQueryToken ?? false);
      if (!key || !key.startsWith("aci_")) throw new AppError("UNAUTHORIZED", "A valid API key is required.", 401);
      const user = await getPrisma().user.findUnique({ where: { apiKeyHash: hashApiKey(key) } });
      if (!user) throw new AppError("UNAUTHORIZED", "A valid API key is required.", 401);
      req.user = { id: user.id, email: user.email, monthlyBudgetUsd: user.monthlyBudgetUsd === null ? null : Number(user.monthlyBudgetUsd) };
      next();
    } catch (err) {
      next(err);
    }
  };
}
