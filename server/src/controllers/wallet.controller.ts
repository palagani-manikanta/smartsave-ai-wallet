import { Response, NextFunction } from "express";
import { AuthRequest } from "@/middleware/auth";
import { WalletService } from "@/services/wallet.service";
import { idempotencyKeyOf, REPLAYED_HEADER } from "@/lib/idempotency";

export class WalletController {
  public static async getWallet(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.userId!;
      const wallet = await WalletService.getWallet(userId);
      res.status(200).json({
        status: "success",
        data: { wallet },
      });
    } catch (error) {
      next(error);
    }
  }

  public static async deposit(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.userId!;
      const { amount, description } = req.body;
      const { wallet, replayed } = await WalletService.deposit(userId, amount, description, idempotencyKeyOf(req));
      if (replayed) res.setHeader(REPLAYED_HEADER, "true");
      res.status(200).json({
        status: "success",
        data: { wallet },
      });
    } catch (error) {
      next(error);
    }
  }

  public static async withdraw(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.userId!;
      const { amount, description } = req.body;
      const { wallet, replayed } = await WalletService.withdraw(userId, amount, description, idempotencyKeyOf(req));
      if (replayed) res.setHeader(REPLAYED_HEADER, "true");
      res.status(200).json({
        status: "success",
        data: { wallet },
      });
    } catch (error) {
      next(error);
    }
  }
}
