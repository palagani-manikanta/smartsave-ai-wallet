import { Router, Response, NextFunction } from "express";
import { authMiddleware, AuthRequest } from "@/middleware/auth";
import { env, DEMO_USER_ID } from "@/config/env";
import { UserService } from "@/services/user.service";
import { NotFoundError } from "@/utils/errors";

const router = Router();

/**
 * Demo mode only: put the shared demo user back to its starting state
 * (balances, lock date, no history). Visitors share one demo account, so
 * this lets each of them start clean. Returns 404 when demo mode is off.
 */
router.post("/reset", authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    if (!env.demoMode || req.userId !== DEMO_USER_ID) throw new NotFoundError("Not found");
    const profile = await UserService.resetDemoUser();
    res.status(200).json({ status: "success", data: { profile } });
  } catch (error) {
    next(error);
  }
});

export default router;
