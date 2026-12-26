import { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import multer from "multer";
import { Prisma } from "@prisma/client";
import { AppError, ValidationError } from "@/utils/errors";
import { logger } from "@/config/logger";

export const errorMiddleware = (err: Error, _req: Request, res: Response, _next: NextFunction): void => {
  if (err instanceof ZodError) {
    const errors: Record<string, string[]> = {};
    for (const issue of err.issues) {
      const field = issue.path.join(".") || "body";
      (errors[field] ??= []).push(issue.message);
    }
    res.status(400).json({ status: "fail", message: Object.values(errors)[0]?.[0] ?? "Validation failed", errors });
    return;
  }

  if (err instanceof multer.MulterError) {
    const message = err.code === "LIMIT_FILE_SIZE" ? "File is larger than 10 MB" : err.message;
    res.status(400).json({ status: "fail", message });
    return;
  }

  // Malformed JSON body from express.json()
  if ((err as { type?: string }).type === "entity.parse.failed") {
    res.status(400).json({ status: "fail", message: "Request body is not valid JSON" });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
    res.status(404).json({ status: "fail", message: "Not found" });
    return;
  }

  if (err instanceof AppError) {
    if (err.statusCode >= 500) logger.error({ message: err.message, status: err.statusCode });
    res.status(err.statusCode).json({
      status: err.statusCode >= 500 ? "error" : "fail",
      message: err.message,
      ...(err.code ? { code: err.code } : {}),
      ...(err instanceof ValidationError && err.errors ? { errors: err.errors } : {}),
    });
    return;
  }

  logger.error({ err }, "Unhandled application error");
  res.status(500).json({ status: "error", message: "Internal server error. Please try again later." });
};
