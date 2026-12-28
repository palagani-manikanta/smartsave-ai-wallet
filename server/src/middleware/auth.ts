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

  if (!env.clerkSecretKey && !env.clerkJwtKey) {
    return next(new UnauthorizedError(env.demoMode ? "Use the demo sign-in" : "Sign-in is not configured on the server"));
  }

  try {
    const payload = await verifyToken(token, {
      // With the PEM key the check is local; otherwise Clerk's public keys are fetched (and cached).
      ...(env.clerkJwtKey ? { jwtKey: env.clerkJwtKey } : { secretKey: env.clerkSecretKey }),
      ...(env.clerkAuthorizedParties.length ? { authorizedParties: env.clerkAuthorizedParties } : {}),
      clockSkewInMs: 10_000,
    });
    if (!payload?.sub) throw new Error("Token has no subject");
    req.userId = payload.sub;
    next();
  } catch (error) {
    // The reason (expired, wrong key, wrong site...) goes to the log, not to the client.
    logger.warn(`Clerk token rejected: ${error instanceof Error ? error.message : String(error)}`);
    next(new UnauthorizedError("Your session has expired. Please sign in again."));
  }
};
