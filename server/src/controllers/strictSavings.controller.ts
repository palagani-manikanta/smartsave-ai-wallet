import { Response, NextFunction } from "express";
import { AuthRequest } from "@/middleware/auth";
import { StrictSavingsService } from "@/services/strictSavings.service";
import { idempotencyKeyOf, REPLAYED_HEADER } from "@/lib/idempotency";
import { ValidationError } from "@/utils/errors";
import { requestIdSchema } from "@/utils/validation-schemas";

export class StrictSavingsController {
  public static async getStrict(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      await StrictSavingsService.settlePaidRequests(req.userId!);
      const [account, openWithdrawals] = await Promise.all([
        StrictSavingsService.getStrictAccount(req.userId!),
        StrictSavingsService.openRequests(req.userId!),
      ]);
      res.status(200).json({ status: "success", data: { account, openWithdrawals } });
    } catch (error) {
      next(error);
    }
  }

  public static async deposit(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const { account, replayed } = await StrictSavingsService.deposit(req.userId!, req.body.amount, idempotencyKeyOf(req));
      if (replayed) res.setHeader(REPLAYED_HEADER, "true");
      res.status(200).json({ status: "success", data: { account } });
    } catch (error) {
      next(error);
    }
  }

  public static async withdraw(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const { replayed, ...result } = await StrictSavingsService.initiateWithdrawal(req.userId!, req.body.amount, idempotencyKeyOf(req));
      if (replayed) res.setHeader(REPLAYED_HEADER, "true");
      res.status(200).json({ status: "success", data: result });
    } catch (error) {
      next(error);
    }
  }

  /** Upload a document for a pending request. The server reads it, classifies it and decides. */
  public static async uploadProof(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const { requestId } = requestIdSchema.parse(req.body ?? {});
      if (!req.file) throw new ValidationError("Please attach a bill or receipt");
      if (req.file.size === 0) throw new ValidationError("The file is empty");

      const result = await StrictSavingsService.verifyWithDocument(req.userId!, requestId, req.file);
      res.status(200).json({ status: "success", data: result });
    } catch (error) {
      next(error);
    }
  }

  /** Cancel a pending request. Approval is never accepted from the client. */
  public static async decideRequest(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const request = await StrictSavingsService.cancel(req.userId!, req.body.requestId);
      res.status(200).json({ status: "success", data: { request } });
    } catch (error) {
      next(error);
    }
  }

  public static async updateThreshold(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const account = await StrictSavingsService.updateThreshold(req.userId!, req.body.amount);
      res.status(200).json({ status: "success", data: { account } });
    } catch (error) {
      next(error);
    }
  }
}
