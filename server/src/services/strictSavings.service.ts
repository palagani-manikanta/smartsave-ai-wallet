import { prisma } from "@/prisma/client";
import { logger } from "@/config/logger";
import { ConflictError, NotFoundError, ServiceUnavailableError } from "@/utils/errors";
import { AiResult, OcrResult, classifyExpense, readDocument, transfer } from "@/lib/services";

/** How long a withdrawal request waits for a document. */
const REQUEST_TTL_MS = 30 * 60 * 1000;
/** A request stuck in VERIFYING this long (e.g. the API restarted mid-check) can be picked up again. */
const STALE_VERIFYING_MS = 5 * 60 * 1000;

export interface UploadedDocument {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
}

/** The idempotency key for the money movement of one withdrawal request. */
export const withdrawalReference = (requestId: string) => `strict-withdrawal:${requestId}`;

const fmt = (n: number) => `$${n.toFixed(2)}`;

export class StrictSavingsService {
  public static async getStrictAccount(userId: string) {
    const account = await prisma.strictSavings.findUnique({ where: { userId } });
    if (!account) throw new NotFoundError("Strict savings account not found");
    return account;
  }

  /** Main wallet -> strict savings. */
  public static async deposit(userId: string, amount: number) {
    await transfer({ userId, amount, from: "MAIN_WALLET", to: "STRICT_SAVINGS", transactionType: "TRANSFER" });
    return StrictSavingsService.getStrictAccount(userId);
  }

  /**
   * Step 1 of a strict withdrawal: create a request that needs a document.
   * Every strict withdrawal needs a verified document; there is no auto-approval.
   */
  public static async initiateWithdrawal(userId: string, amount: number) {
    const strict = await StrictSavingsService.getStrictAccount(userId);
    if (Number(strict.balance) < amount) {
      throw new ConflictError(`Not enough money in strict savings. Available: ${fmt(Number(strict.balance))}`);
    }

    const now = new Date();
    const [, request] = await prisma.$transaction([
      // Tidy up this user's requests that timed out.
      prisma.verificationRequest.updateMany({
        where: { userId, status: "PENDING_VERIFICATION", expiresAt: { lte: now } },
        data: { status: "EXPIRED" },
      }),
      prisma.verificationRequest.create({
        data: { userId, amount, status: "PENDING_VERIFICATION", expiresAt: new Date(now.getTime() + REQUEST_TTL_MS) },
      }),
      prisma.notification.create({
        data: {
          userId,
          type: "INFO",
          title: "Document needed",
          message: `To withdraw ${fmt(amount)} from strict savings, upload a bill or receipt for an essential expense.`,
        },
      }),
    ]);

    return {
      status: "PENDING_VERIFICATION" as const,
      requestId: request.id,
      amount,
      expiresAt: request.expiresAt,
      message: "Upload a bill or receipt to continue.",
    };
  }

  /**
   * Step 2: read the document, classify it, and decide. The server makes the
   * decision; the client never chooses the outcome.
   *
   * Safety:
   * - The request is claimed with a conditional update, so two uploads for
   *   the same request cannot both be processed.
   * - The money moves with an idempotency reference, so a retry after a
   *   timeout can never pay out twice.
   * - If OCR, AI or the wallet service is down, no money moves and the
   *   request goes back to PENDING_VERIFICATION so the user can try again.
   */
  public static async verifyWithDocument(userId: string, requestId: string, file: UploadedDocument) {
    const now = new Date();
    const claimed = await prisma.verificationRequest.updateMany({
      where: {
        id: requestId,
        userId,
        expiresAt: { gt: now },
        OR: [
          { status: "PENDING_VERIFICATION" },
          { status: "VERIFYING", updatedAt: { lt: new Date(now.getTime() - STALE_VERIFYING_MS) } },
        ],
      },
      data: { status: "VERIFYING", documentName: file.originalname.slice(0, 200), documentSize: file.size, mimeType: file.mimetype },
    });

    if (claimed.count === 0) {
      await StrictSavingsService.explainUnclaimable(userId, requestId, now);
    }

    const request = await prisma.verificationRequest.findUniqueOrThrow({ where: { id: requestId } });
    const amount = Number(request.amount);

    let ocr: OcrResult;
    let ai: AiResult;
    try {
      ocr = await readDocument(file, amount);
      ai = ocr.success
        ? await classifyExpense(ocr, amount)
        : {
            approved: false,
            essential: false,
            category: "Unreadable",
            confidence: 0,
            reason: "No readable text was found in the document, so the expense could not be checked.",
            model: "none",
          };
    } catch (err) {
      await StrictSavingsService.release(requestId);
      throw err;
    }

    const decided = ai.approved
      ? await StrictSavingsService.approve(userId, requestId, amount, ai)
      : await StrictSavingsService.reject(userId, requestId, amount, ai.reason, ai);

    return { request: decided, ocr, ai, decision: decided.status };
  }

  /** Step 2 (alternative): the user cancels their own pending request. */
  public static async cancel(userId: string, requestId: string) {
    const result = await prisma.verificationRequest.updateMany({
      where: { id: requestId, userId, status: "PENDING_VERIFICATION" },
      data: { status: "CANCELLED", reasoning: "Cancelled by user." },
    });
    if (result.count === 0) {
      const existing = await prisma.verificationRequest.findFirst({ where: { id: requestId, userId } });
      if (!existing) throw new NotFoundError("Withdrawal request not found");
      throw new ConflictError(`This request is already ${existing.status.toLowerCase().replace("_", " ")}`);
    }
    return prisma.verificationRequest.findUniqueOrThrow({ where: { id: requestId } });
  }

  public static async updateThreshold(userId: string, amount: number) {
    await StrictSavingsService.getStrictAccount(userId);
    return prisma.strictSavings.update({ where: { userId }, data: { withdrawalThreshold: amount } });
  }

  // ── internals ──────────────────────────────────────────────────

  private static async explainUnclaimable(userId: string, requestId: string, now: Date): Promise<never> {
    const existing = await prisma.verificationRequest.findFirst({ where: { id: requestId, userId } });
    if (!existing) throw new NotFoundError("Withdrawal request not found");
    if (existing.status === "PENDING_VERIFICATION" && existing.expiresAt <= now) {
      await prisma.verificationRequest.updateMany({ where: { id: requestId, status: "PENDING_VERIFICATION" }, data: { status: "EXPIRED" } });
      throw new ConflictError("This withdrawal request has expired. Please start a new one.");
    }
    if (existing.status === "VERIFYING") throw new ConflictError("This document is already being checked.");
    throw new ConflictError(`This request is already ${existing.status.toLowerCase().replace("_", " ")}.`);
  }

  private static async release(requestId: string) {
    await prisma.verificationRequest.updateMany({
      where: { id: requestId, status: "VERIFYING" },
      data: { status: "PENDING_VERIFICATION" },
    });
  }

  private static async approve(userId: string, requestId: string, amount: number, ai: AiResult) {
    let transactionId: string;
    try {
      const result = await transfer({
        userId,
        amount,
        from: "STRICT_SAVINGS",
        to: "MAIN_WALLET",
        transactionType: "WITHDRAWAL",
        description: `Verified withdrawal: ${ai.category}`.slice(0, 200),
        reference: withdrawalReference(requestId),
      });
      transactionId = result.transactionId;
    } catch (err) {
      if (err instanceof ConflictError) {
        // Balance dropped since the request was made.
        return StrictSavingsService.reject(userId, requestId, amount, err.message, ai);
      }
      await StrictSavingsService.release(requestId);
      if (err instanceof ServiceUnavailableError) throw err;
      logger.error({ err, requestId }, "Approved withdrawal could not be paid out");
      throw new ServiceUnavailableError("The document was approved but the payout failed. No money was moved. Please try again.");
    }

    const [request] = await prisma.$transaction([
      prisma.verificationRequest.update({
        where: { id: requestId },
        data: {
          status: "APPROVED",
          classification: "ESSENTIAL",
          category: ai.category,
          confidence: ai.confidence,
          reasoning: ai.reason,
        },
      }),
      prisma.transaction.updateMany({ where: { id: transactionId }, data: { classification: "ESSENTIAL" } }),
      prisma.notification.create({
        data: {
          userId,
          type: "SUCCESS",
          title: "Withdrawal approved",
          message: `${fmt(amount)} moved from strict savings to your wallet. Reason: ${ai.category}.`,
        },
      }),
    ]);
    return request;
  }

  private static async reject(userId: string, requestId: string, amount: number, reason: string, ai: AiResult) {
    const [request] = await prisma.$transaction([
      prisma.verificationRequest.update({
        where: { id: requestId },
        data: {
          status: "REJECTED",
          classification: "NON_ESSENTIAL",
          category: ai.category,
          confidence: ai.confidence,
          reasoning: reason,
        },
      }),
      prisma.transaction.create({
        data: {
          userId,
          type: "WITHDRAWAL",
          direction: "DEBIT",
          amount,
          description: `Strict withdrawal blocked: ${ai.category}`.slice(0, 200),
          status: "FAILED",
          walletType: "STRICT",
          classification: "NON_ESSENTIAL",
        },
      }),
      prisma.notification.create({
        data: {
          userId,
          type: "ERROR",
          title: "Withdrawal blocked",
          message: `${fmt(amount)} stays in strict savings. ${reason}`.slice(0, 500),
        },
      }),
    ]);
    return request;
  }
}
