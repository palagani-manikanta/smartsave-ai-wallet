import { Response, NextFunction } from "express";
import { AuthRequest } from "@/middleware/auth";
import { SavingsService } from "@/services/savings.service";
import { idempotencyKeyOf, REPLAYED_HEADER } from "@/lib/idempotency";

export class SavingsController {
  public static async getSavings(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.userId!;
      const account = await SavingsService.getSavingsAccount(userId);
      res.status(200).json({
        status: "success",
        data: { account },
      });
    } catch (error) {
      next(error);
    }
  }

  public static async deposit(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.userId!;
      const { amount } = req.body;
      const { account, replayed } = await SavingsService.deposit(userId, amount, idempotencyKeyOf(req));
      if (replayed) res.setHeader(REPLAYED_HEADER, "true");
      res.status(200).json({
        status: "success",
        data: { account },
      });
    } catch (error) {
      next(error);
    }
  }

  public static async withdraw(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.userId!;
      const { amount } = req.body;
      const { account, replayed } = await SavingsService.withdraw(userId, amount, idempotencyKeyOf(req));
      if (replayed) res.setHeader(REPLAYED_HEADER, "true");
      res.status(200).json({
        status: "success",
        data: { account },
      });
    } catch (error) {
      next(error);
    }
  }
}
