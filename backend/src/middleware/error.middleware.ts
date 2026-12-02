import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { AppError } from "../utils/errors";
import { logger } from "../utils/logger";

/** Central error handler: logs real causes, returns safe messages (never keys or stack traces). */
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (res.headersSent) return;
  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Request validation failed.",
        requestId: req.requestId,
        details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
    });
    return;
  }
  if (err instanceof AppError) {
    if (err.httpStatus >= 500) logger.error({ requestId: req.requestId, code: err.code, internal: err.options.internal }, err.message);
    res.status(err.httpStatus).json({ error: { code: err.code, message: err.message, requestId: req.requestId } });
    return;
  }
  const status = (err as { status?: number; statusCode?: number })?.status ?? (err as { statusCode?: number })?.statusCode;
  if (status === 413) {
    res.status(413).json({ error: { code: "VALIDATION_ERROR", message: "Request body too large.", requestId: req.requestId } });
    return;
  }
  if (status === 400 && (err as { type?: string }).type === "entity.parse.failed") {
    res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Malformed JSON body.", requestId: req.requestId } });
    return;
  }
  logger.error({ requestId: req.requestId, err }, "unhandled error");
  res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred.", requestId: req.requestId } });
}

export function notFound(req: Request, res: Response): void {
  res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found.", requestId: req.requestId } });
}
