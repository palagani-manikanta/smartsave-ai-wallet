import { createHash } from "crypto";
import { Prisma } from "@prisma/client";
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

/** Bill totals are compared in cents so float noise cannot flip a decision. */
const cents = (n: number) => Math.round(n * 100);

type Decision = Pick<AiResult, "category" | "confidence" | "reason">;

/** Error code sent when a bill already backs another withdrawal. The request stays open. */
export const DOCUMENT_ALREADY_USED = "DOCUMENT_ALREADY_USED";

/** Category stored on withdrawals made after the lock end date. */
const LOCK_ENDED = "Lock ended";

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
   * Step 1 of a strict withdrawal.
   * - While the lock is running: create a request that needs a document.
   * - After the lock end date: the money is no longer locked, so it is paid
   *   out straight away (still with an idempotency reference).
   * The withdrawal threshold is stored but does not skip the document check.
   */
  public static async initiateWithdrawal(userId: string, amount: number) {
    const strict = await StrictSavingsService.getStrictAccount(userId);
    if (Number(strict.balance) < amount) {
      throw new ConflictError(`Not enough money in strict savings. Available: ${fmt(Number(strict.balance))}`);
    }

    const now = new Date();
    if (strict.endDate <= now) {
      return StrictSavingsService.withdrawUnlocked(userId, amount, now);
    }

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
    const documentHash = createHash("sha256").update(file.buffer).digest("hex");
    const claimed = await StrictSavingsService.claim(requestId, userId, now, {
      status: "VERIFYING",
      documentName: file.originalname.slice(0, 200),
      documentSize: file.size,
      mimeType: file.mimetype,
      documentHash,
    });

    if (claimed === 0) {
      await StrictSavingsService.explainUnclaimable(userId, requestId, now);
    }

    const request = await prisma.verificationRequest.findUniqueOrThrow({ where: { id: requestId } });
    const amount = Number(request.amount);

    let ocr: OcrResult;
    let ai: AiResult;
    try {
      ocr = await readDocument(file, amount);
      const problem = ocr.success ? StrictSavingsService.checkBillTotal(ocr, amount) : null;
      ai = !ocr.success
        ? {
            approved: false,
            essential: false,
            category: "Unreadable",
            confidence: 0,
            reason: "No readable text was found in the document, so the expense could not be checked.",
            model: "none",
          }
        : problem
          ? { approved: false, essential: false, category: "Amount mismatch", confidence: 1, reason: problem, model: "none" }
          : await classifyExpense(ocr, amount);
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

  /**
   * Move a request into VERIFYING with a conditional update, so only one
   * caller can work on it. Returns how many rows were claimed (0 or 1).
   */
  private static async claim(
    requestId: string,
    userId: string,
    now: Date,
    data: Prisma.VerificationRequestUpdateManyMutationInput
  ): Promise<number> {
    try {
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
        data,
      });
      return claimed.count;
    } catch (err) {
      // The partial unique index on (userId, documentHash) for VERIFYING/APPROVED rows.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        throw new ConflictError(
          "This document was already used for another withdrawal. Please upload a different bill.",
          DOCUMENT_ALREADY_USED
        );
      }
      throw err;
    }
  }

  /**
   * The bill must show a total, and the total must cover the amount asked for.
   * Returns the reason to refuse, or null if the amount is fine.
   */
  private static checkBillTotal(ocr: OcrResult, amount: number): string | null {
    // Older OCR builds do not send amountFound; then fields.amount may be a default, so skip the check.
    if (ocr.amountFound === undefined) return null;
    if (!ocr.amountFound) {
      return "No total amount was found on the document. Please upload a bill that shows the amount due.";
    }
    const billTotal = Number(ocr.fields?.amount);
    if (!Number.isFinite(billTotal)) {
      return "The total on the document could not be read. Please upload a clearer bill.";
    }
    if (cents(billTotal) < cents(amount)) {
      return `The bill total (${fmt(billTotal)}) is less than the amount you asked for (${fmt(amount)}).`;
    }
    return null;
  }

  /**
   * Withdrawal after the lock end date. No document is needed. If a previous
   * attempt for the same amount failed half way, reuse that request so the
   * payout keeps the same idempotency reference and cannot happen twice.
   */
  private static async withdrawUnlocked(userId: string, amount: number, now: Date) {
    const decision: Decision = {
      category: LOCK_ENDED,
      confidence: 1,
      reason: "The lock end date has passed, so no document is needed.",
    };

    const previous = await prisma.verificationRequest.findFirst({
      where: { userId, status: "PENDING_VERIFICATION", category: LOCK_ENDED, amount, expiresAt: { gt: now } },
      orderBy: { createdAt: "asc" },
    });
    let requestId: string | null = null;
    if (previous && (await StrictSavingsService.claim(previous.id, userId, now, { status: "VERIFYING" })) === 1) {
      requestId = previous.id;
    }
    if (!requestId) {
      const created = await prisma.verificationRequest.create({
        data: {
          userId,
          amount,
          status: "VERIFYING",
          category: LOCK_ENDED,
          expiresAt: new Date(now.getTime() + REQUEST_TTL_MS),
        },
      });
      requestId = created.id;
    }

    const request = await StrictSavingsService.approve(userId, requestId, amount, decision, null);
    return {
      status: request.status as "APPROVED" | "REJECTED",
      requestId,
      amount,
      expiresAt: request.expiresAt,
      message:
        request.status === "APPROVED"
          ? `${fmt(amount)} moved to your wallet. The lock has ended, so no document was needed.`
          : request.reasoning ?? "The withdrawal was refused.",
    };
  }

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

  private static async approve(
    userId: string,
    requestId: string,
    amount: number,
    ai: Decision,
    classification: "ESSENTIAL" | null = "ESSENTIAL"
  ) {
    let transactionId: string;
    try {
      const result = await transfer({
        userId,
        amount,
        from: "STRICT_SAVINGS",
        to: "MAIN_WALLET",
        transactionType: "WITHDRAWAL",
        description: (classification ? `Verified withdrawal: ${ai.category}` : "Withdrawal after the lock ended").slice(0, 200),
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
          classification,
          category: ai.category,
          confidence: ai.confidence,
          reasoning: ai.reason,
        },
      }),
      prisma.transaction.updateMany({ where: { id: transactionId }, data: { classification } }),
      prisma.notification.create({
        data: {
          userId,
          type: "SUCCESS",
          title: "Withdrawal approved",
          message: classification
            ? `${fmt(amount)} moved from strict savings to your wallet. Reason: ${ai.category}.`
            : `${fmt(amount)} moved from strict savings to your wallet. The lock has ended.`,
        },
      }),
    ]);
    return request;
  }

  private static async reject(userId: string, requestId: string, amount: number, reason: string, ai: Decision) {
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
