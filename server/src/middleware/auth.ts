import { Request, Response, NextFunction } from "express";
import { verifyToken } from "@clerk/backend";
import { UnauthorizedError } from "@/utils/errors";
import { logger } from "@/config/logger";
import { env, DEMO_TOKEN, DEMO_USER_ID } from "@/config/env";

export interface AuthRequest extends Request {
  userId?: string;
}

export const authMiddleware = async (req: AuthRequest, _res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return next(new UnauthorizedError("Authentication token is required"));
  }
  const token = authHeader.slice("Bearer ".length).trim();

  // Demo mode (DEMO_MODE=true): the fixed token "demo" acts as the shared demo user.
  // Off by default. Never turn it on for a deployment that holds real data.
  if (env.demoMode && token === DEMO_TOKEN) {
    req.userId = DEMO_USER_ID;
    return next();
  }

  if (!env.clerkSecretKey) {
    return next(new UnauthorizedError(env.demoMode ? "Use the demo sign-in" : "Sign-in is not configured on the server"));
  }

  try {
    const payload = await verifyToken(token, { secretKey: env.clerkSecretKey, clockSkewInMs: 10_000 });
    if (!payload?.sub) throw new Error("Token has no subject");
    req.userId = payload.sub;
    next();
  } catch (error) {
    logger.warn({ err: error instanceof Error ? error.message : error }, "Clerk token rejected");
    next(new UnauthorizedError("Your session has expired. Please sign in again."));
  }
};
