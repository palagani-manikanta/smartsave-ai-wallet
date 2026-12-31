import { createHash } from "crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/prisma/client";
import { logger } from "@/config/logger";
import { ConflictError, NotFoundError, ServiceUnavailableError } from "@/utils/errors";
import { AiResult, OcrResult, TransferUncertainError, classifyExpense, readDocument, transfer } from "@/lib/services";
import { sleep } from "@/lib/http";
import { IDEMPOTENCY_HEADER, IDEMPOTENCY_KEY_REUSED, moveMoney } from "@/lib/idempotency";
import { env } from "@/config/env";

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

/** Error code sent when open withdrawal requests plus a new one would be more than the strict balance. */
export const OPEN_WITHDRAWALS_EXCEED_BALANCE = "OPEN_WITHDRAWALS_EXCEED_BALANCE";

/** Answer to "start a strict withdrawal". */
export interface WithdrawalStart {
  status: "PENDING_VERIFICATION" | "APPROVED" | "REJECTED";
  requestId: string;
  amount: number;
  expiresAt: Date;
  message: string;
  /** True when this answers a repeated Idempotency-Key and nothing new was started. */
  replayed: boolean;
}

/** Category stored on withdrawals made after the lock end date. */
const LOCK_ENDED = "Lock ended";

export class StrictSavingsService {
  public static async getStrictAccount(userId: string) {
    const account = await prisma.strictSavings.findUnique({ where: { userId } });
    if (!account) throw new NotFoundError("Strict savings account not found");
    return account;
  }

  /** Main wallet -> strict savings. */
  public static async deposit(userId: string, amount: number, key?: string) {
    const move = { userId, amount, from: "MAIN_WALLET", to: "STRICT_SAVINGS", transactionType: "TRANSFER" } as const;
    const { replayed } = await moveMoney(move, "strict-deposit", key);
    return { account: await StrictSavingsService.getStrictAccount(userId), replayed };
  }

  /**
   * Step 1 of a strict withdrawal.
   * - While the lock is running: create a request that needs a document.
   * - After the lock end date: the money is no longer locked, so it is paid
   *   out straight away (still with an idempotency reference).
   * The withdrawal threshold is stored but does not skip the document check.
   */
  public static async initiateWithdrawal(userId: string, amount: number, key?: string): Promise<WithdrawalStart> {
    await StrictSavingsService.settlePaidRequests(userId);
    // A repeat of a withdrawal that was already started is answered before the
    // balance check: after a payout the balance is lower and the check would fail.
    if (key) {
      const existing = await StrictSavingsService.findByKey(userId, key);
      if (existing) return StrictSavingsService.replayStart(userId, existing, amount);
    }
    const strict = await StrictSavingsService.getStrictAccount(userId);
    if (Number(strict.balance) < amount) {
      throw new ConflictError(`Not enough money in strict savings. Available: ${fmt(Number(strict.balance))}`);
    }

    const now = new Date();
    if (strict.endDate <= now) {
      return StrictSavingsService.withdrawUnlocked(userId, amount, now, key);
    }

    let replayOf: Prisma.VerificationRequestGetPayload<object> | null = null;
    const request = await prisma.$transaction(async (tx) => {
      // Lock this user's strict savings row, so two withdrawals started at the
      // same time cannot both pass the check below.
      const [row] = await tx.$queryRaw<{ balance: Prisma.Decimal }[]>`
        SELECT balance FROM "StrictSavings" WHERE "userId" = ${userId} FOR UPDATE`;
      if (!row) throw new NotFoundError("Strict savings account not found");

      // The same key sent twice at once: the second one waited for the lock
      // above and now finds the request the first one made.
      if (key) {
        replayOf = await tx.verificationRequest.findUnique({ where: { userId_idempotencyKey: { userId, idempotencyKey: key } } });
        if (replayOf) return replayOf;
      }

      // Tidy up this user's requests that timed out.
      await tx.verificationRequest.updateMany({
        where: { userId, status: "PENDING_VERIFICATION", expiresAt: { lte: now } },
        data: { status: "EXPIRED" },
      });

      // Open requests already claim part of the balance. Only one of them can
      // be paid if they add up to more, so refuse now instead of at upload time.
      const open = await tx.verificationRequest.aggregate({
        where: StrictSavingsService.openWhere(userId, now),
        _sum: { amount: true },
      });
      const reserved = Number(open._sum.amount ?? 0);
      const balance = Number(row.balance);
      if (cents(reserved) + cents(amount) > cents(balance)) {
        throw new ConflictError(
          `You already have open withdrawals for ${fmt(reserved)} and strict savings holds ${fmt(balance)}, ` +
            `so ${fmt(amount)} more cannot be started. Upload a bill for the open withdrawal or cancel it first.`,
          OPEN_WITHDRAWALS_EXCEED_BALANCE
        );
      }

      // No notification here: the app goes straight to the upload page, and
      // the result (approved or blocked) makes its own notification.
      return tx.verificationRequest.create({
        data: {
          userId,
          amount,
          status: "PENDING_VERIFICATION",
          expiresAt: new Date(now.getTime() + REQUEST_TTL_MS),
          idempotencyKey: key ?? null,
        },
      });
    });
    if (replayOf) return StrictSavingsService.replayStart(userId, replayOf, amount);

    return {
      status: "PENDING_VERIFICATION" as const,
      requestId: request.id,
      amount,
      expiresAt: request.expiresAt,
      message: "Upload a bill or receipt to continue.",
      replayed: false,
    };
  }

  private static findByKey(userId: string, key: string) {
    return prisma.verificationRequest.findUnique({ where: { userId_idempotencyKey: { userId, idempotencyKey: key } } });
  }

  /**
   * Answer a repeated "start withdrawal" with the request the first one made.
   * - Open request: return it, so the app goes to the same upload page.
   * - Decided request: return the decision. No new request, no second payout.
   * - Lock-ended payout that did not finish: finish it with the same payout reference.
   * - Cancelled or expired: 409, so the client makes a new key for a new withdrawal.
   */
  private static async replayStart(
    userId: string,
    existing: Prisma.VerificationRequestGetPayload<object>,
    amount: number
  ): Promise<WithdrawalStart> {
    if (cents(Number(existing.amount)) !== cents(amount)) {
      throw new ConflictError(
        `This ${IDEMPOTENCY_HEADER} was already used for a withdrawal of ${fmt(Number(existing.amount))}. Send a new key for a new withdrawal.`,
        IDEMPOTENCY_KEY_REUSED
      );
    }
    const now = new Date();
    const base = { requestId: existing.id, amount, expiresAt: existing.expiresAt, replayed: true };
    const lockEnded = existing.category === LOCK_ENDED;

    if (existing.status === "APPROVED") {
      return {
        ...base,
        status: "APPROVED",
        message: lockEnded
          ? `${fmt(amount)} moved to your wallet. The lock has ended, so no document was needed.`
          : `This withdrawal was already approved and ${fmt(amount)} moved to your wallet.`,
      };
    }
    if (existing.status === "REJECTED") {
      return { ...base, status: "REJECTED", message: existing.reasoning ?? "The withdrawal was refused." };
    }

    const open = existing.expiresAt > now;
    if (lockEnded && (existing.status === "PENDING_VERIFICATION" || existing.status === "VERIFYING")) {
      // The first attempt's payout failed (PENDING) or is still running (VERIFYING).
      if ((await StrictSavingsService.claim(existing.id, userId, now, { status: "VERIFYING" })) === 1) {
        return StrictSavingsService.payUnlocked(userId, existing.id, amount);
      }
      if (existing.status === "VERIFYING" || open) {
        throw new ServiceUnavailableError(
          "This withdrawal is still being processed. It is safe to try again: it will not be paid twice."
        );
      }
    } else if (existing.status === "VERIFYING" || (open && existing.status === "PENDING_VERIFICATION")) {
      // Still open, or a bill for it is being checked right now.
      return { ...base, status: "PENDING_VERIFICATION", message: "Upload a bill or receipt to continue." };
    }

    throw new ConflictError(
      `This withdrawal is ${existing.status === "CANCELLED" ? "cancelled" : "no longer open"}. Please start a new one.`
    );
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
    // An earlier upload for this request may already have been paid out even
    // though the API did not hear back in time (wallet timeout). Then that
    // decision stands and this document is not needed.
    const settled = await StrictSavingsService.settleIfPaid(userId, requestId);
    if (settled) return StrictSavingsService.alreadyPaidResult(settled);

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

    // Same check again: a payout from an earlier attempt may have finished
    // while this document was being read. Never mark a paid request as blocked.
    if (!ai.approved) {
      const paid = await StrictSavingsService.settleIfPaid(userId, requestId);
      if (paid) return { ...StrictSavingsService.alreadyPaidResult(paid), ocr };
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

  /**
   * Requests still waiting for a bill, newest first, so the app can offer to
   * finish or cancel them (for example after a page reload).
   */
  public static async openRequests(userId: string) {
    const rows = await prisma.verificationRequest.findMany({
      where: {
        userId,
        status: "PENDING_VERIFICATION",
        expiresAt: { gt: new Date() },
        // Lock-ended payouts that failed are retried by starting the withdrawal again, not with a bill.
        OR: [{ category: null }, { category: { not: LOCK_ENDED } }],
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, amount: true, status: true, expiresAt: true, createdAt: true },
      take: 20,
    });
    return rows.map((r) => ({ ...r, amount: Number(r.amount) }));
  }

  public static async updateThreshold(userId: string, amount: number) {
    await StrictSavingsService.getStrictAccount(userId);
    return prisma.strictSavings.update({ where: { userId }, data: { withdrawalThreshold: amount } });
  }

  /**
   * Repair requests whose payout went through although the API never saw the
   * answer (for example the wallet service replied after the API's timeout):
   * the money moved, so the request must say APPROVED, not pending or expired.
   * Also expires requests stuck in VERIFYING after their end time with no payout.
   */
  public static async settlePaidRequests(userId: string) {
    const now = new Date();
    const open = await prisma.verificationRequest.findMany({
      where: { userId, status: { in: ["PENDING_VERIFICATION", "VERIFYING", "EXPIRED"] }, category: { not: null } },
      select: { id: true },
    });
    for (const { id } of open) {
      await StrictSavingsService.settleIfPaid(userId, id);
    }
    await prisma.verificationRequest.updateMany({
      where: {
        userId,
        status: "VERIFYING",
        expiresAt: { lte: now },
        updatedAt: { lt: new Date(now.getTime() - STALE_VERIFYING_MS) },
      },
      data: { status: "EXPIRED" },
    });
  }

  // ── internals ──────────────────────────────────────────────────

  /** Requests that may still be paid out: waiting for a bill, or being checked. */
  private static openWhere(userId: string, now: Date): Prisma.VerificationRequestWhereInput {
    return {
      userId,
      OR: [{ status: "PENDING_VERIFICATION", expiresAt: { gt: now } }, { status: "VERIFYING" }],
    };
  }

  /**
   * If the payout for this request exists and the request is not marked
   * APPROVED yet, mark it (once) and return it. Otherwise return null.
   */
  private static async settleIfPaid(userId: string, requestId: string) {
    const payout = await prisma.transaction.findFirst({
      where: { userId, reference: withdrawalReference(requestId), status: "COMPLETED" },
      select: { id: true },
    });
    if (!payout) return null;

    return prisma.$transaction(async (tx) => {
      const request = await tx.verificationRequest.findFirst({ where: { id: requestId, userId } });
      // Already approved: nothing to settle (a new upload then gets the usual 409).
      if (!request || request.status === "APPROVED") return null;
      const updated = await tx.verificationRequest.updateMany({
        where: { id: requestId, status: { in: ["PENDING_VERIFICATION", "VERIFYING", "EXPIRED", "REJECTED"] } },
        data: { status: "APPROVED" },
      });
      if (updated.count === 0) return tx.verificationRequest.findUniqueOrThrow({ where: { id: requestId } });
      const amount = Number(request.amount);
      const lockEnded = request.category === LOCK_ENDED;
      await tx.transaction.updateMany({ where: { id: payout.id }, data: { classification: request.classification } });
      await tx.notification.create({
        data: {
          userId,
          type: "SUCCESS",
          title: "Withdrawal approved",
          message: lockEnded
            ? `${fmt(amount)} moved from strict savings to your wallet. The lock has ended.`
            : `${fmt(amount)} moved from strict savings to your wallet. Reason: ${request.category ?? "verified"}.`,
        },
      });
      logger.info({ requestId }, "Withdrawal was already paid out; marked approved");
      return tx.verificationRequest.findUniqueOrThrow({ where: { id: requestId } });
    });
  }

  /** Response for an upload to a request whose payout had already happened. */
  private static alreadyPaidResult(request: { status: string; category: string | null; confidence: number | null }) {
    const ai: AiResult = {
      approved: true,
      essential: true,
      category: request.category ?? "Verified",
      confidence: request.confidence ?? 1,
      reason: "An earlier upload for this withdrawal was approved and the money has already moved. This document was not needed.",
      model: "none",
    };
    const ocr: OcrResult = { success: true, rawText: "", confidence: 0, pages: 0, fields: { merchant: "", date: null, amount: "" } };
    return { request, ocr, ai, decision: "APPROVED" as const };
  }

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
  private static async withdrawUnlocked(userId: string, amount: number, now: Date, key?: string): Promise<WithdrawalStart> {
    let requestId: string | null = null;
    // Without a key, reuse an earlier failed attempt for the same amount. With
    // a key, the key itself links the attempts (see replayStart).
    if (!key) {
      const previous = await prisma.verificationRequest.findFirst({
        where: { userId, status: "PENDING_VERIFICATION", category: LOCK_ENDED, amount, idempotencyKey: null, expiresAt: { gt: now } },
        orderBy: { createdAt: "asc" },
      });
      if (previous && (await StrictSavingsService.claim(previous.id, userId, now, { status: "VERIFYING" })) === 1) {
        requestId = previous.id;
      }
    }
    if (!requestId) {
      try {
        const created = await prisma.verificationRequest.create({
          data: {
            userId,
            amount,
            status: "VERIFYING",
            category: LOCK_ENDED,
            expiresAt: new Date(now.getTime() + REQUEST_TTL_MS),
            idempotencyKey: key ?? null,
          },
        });
        requestId = created.id;
      } catch (err) {
        // The same key sent twice at once: the other call made the request first.
        if (key && err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
          const existing = await StrictSavingsService.findByKey(userId, key);
          if (existing) return StrictSavingsService.replayStart(userId, existing, amount);
        }
        throw err;
      }
    }
    return StrictSavingsService.payUnlocked(userId, requestId, amount);
  }

  /** Pay out a claimed (VERIFYING) lock-ended request. */
  private static async payUnlocked(userId: string, requestId: string, amount: number): Promise<WithdrawalStart> {
    const decision: Decision = {
      category: LOCK_ENDED,
      confidence: 1,
      reason: "The lock end date has passed, so no document is needed.",
    };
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
      replayed: false,
    };
  }

  private static async explainUnclaimable(userId: string, requestId: string, now: Date): Promise<never> {
    const existing = await prisma.verificationRequest.findFirst({ where: { id: requestId, userId } });
    if (!existing) throw new NotFoundError("Withdrawal request not found");
    if (existing.status === "PENDING_VERIFICATION" && existing.expiresAt <= now) {
      if (await StrictSavingsService.settleIfPaid(userId, requestId)) {
        throw new ConflictError("This withdrawal was already approved and paid out.");
      }
      await prisma.verificationRequest.updateMany({ where: { id: requestId, status: "PENDING_VERIFICATION" }, data: { status: "EXPIRED" } });
      throw new ConflictError("This withdrawal request has expired. Please start a new one.");
    }
    if (existing.status === "VERIFYING") throw new ConflictError("This document is already being checked.");
    throw new ConflictError(`This request is already ${existing.status.toLowerCase().replace("_", " ")}.`);
  }

  /** Wait until the wallet service can no longer commit this payout, then return its transaction id, if any. */
  private static async payoutAfterDeadline(userId: string, requestId: string, deadlineMs: number): Promise<string | null> {
    const wait = deadlineMs + env.transferDeadlineGraceMs - Date.now();
    if (wait > 0) await sleep(wait);
    const payout = await prisma.transaction.findFirst({
      where: { userId, reference: withdrawalReference(requestId), status: "COMPLETED" },
      select: { id: true },
    });
    return payout?.id ?? null;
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
    // Save the decision first, so if the payout succeeds but its answer is
    // lost, settleIfPaid can still finish the request with the right reason.
    await prisma.verificationRequest.updateMany({
      where: { id: requestId, status: "VERIFYING" },
      data: { classification, category: ai.category, confidence: ai.confidence, reasoning: ai.reason },
    });

    let transactionId: string | null = null;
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
      if (err instanceof TransferUncertainError) {
        // No answer from the wallet service. Wait until it can no longer
        // commit this payout, then look it up, so the user gets a true answer.
        transactionId = await StrictSavingsService.payoutAfterDeadline(userId, requestId, err.deadlineMs);
      }
      if (!transactionId) {
        await StrictSavingsService.release(requestId);
        if (err instanceof TransferUncertainError) {
          throw new ServiceUnavailableError("The wallet service did not answer in time. No money was moved. Please try again.");
        }
        if (err instanceof ServiceUnavailableError) throw err;
        logger.error({ err, requestId }, "Approved withdrawal could not be paid out");
        throw new ServiceUnavailableError("The document was approved but the payout failed. No money was moved. Please try again.");
      }
      logger.warn({ requestId }, "Wallet service answered late, but the payout went through");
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
