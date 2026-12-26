import { Response, NextFunction } from "express";
import { AuthRequest } from "@/middleware/auth";
import { TransactionService } from "@/services/transaction.service";
import { transactionQuerySchema } from "@/utils/validation-schemas";

export class TransactionController {
  public static async getTransactions(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const filters = transactionQuerySchema.parse(req.query);
      const transactions = await TransactionService.getTransactions(req.userId!, filters);
      res.status(200).json({ status: "success", data: { transactions } });
    } catch (error) {
      next(error);
    }
  }
}
