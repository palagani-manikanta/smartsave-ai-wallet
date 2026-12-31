// Idempotency-Key support for the simple money moves (add money, send money,
// savings in and out, lock in strict savings).
//
// The client sends the same key again when it retries the same action, for
// example after a timeout or a lost answer. The key becomes the wallet
// service's `reference`, which is unique in the database, so the money moves
// at most once per key. With a key the API may also retry the wallet call
// itself, which it must not do without one.
import type { Request } from "express";
import { prisma } from "@/prisma/client";
import { ConflictError, ServiceUnavailableError, ValidationError } from "@/utils/errors";
import { transfer, TransferInput, TransferUncertainError } from "@/lib/services";

export const IDEMPOTENCY_HEADER = "Idempotency-Key";
export const REPLAYED_HEADER = "Idempotent-Replayed";
export const IDEMPOTENCY_KEY_REUSED = "IDEMPOTENCY_KEY_REUSED";

const KEY_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

/** The key from the request, or undefined when none was sent. A malformed key is a 400. */
export function idempotencyKeyOf(req: Request): string | undefined {
  const key = req.get(IDEMPOTENCY_HEADER);
  if (key === undefined || key === "") return undefined;
  if (!KEY_PATTERN.test(key)) {
    throw new ValidationError(`${IDEMPOTENCY_HEADER} must be 8 to 64 letters, digits, - or _.`);
  }
  return key;
}

/** One action of one user. The action is part of it, so a key reused for another action cannot match. */
export const clientReference = (action: string, userId: string, key: string) => `client:${action}:${userId}:${key}`;

export interface MoveResult {
  /** True when this key was already used and no money moved this time. */
  replayed: boolean;
}

/**
 * Move money once per key. Without a key this is a plain single-attempt transfer.
 * A key sent again with a different amount is refused (409), because the
 * client most likely meant a new action and should get a new key.
 */
export async function moveMoney(
  input: Omit<TransferInput, "reference">,
  action: string,
  key: string | undefined,
): Promise<MoveResult> {
  if (!key) {
    await transfer(input);
    return { replayed: false };
  }
  let result;
  try {
    result = await transfer({ ...input, reference: clientReference(action, input.userId, key) });
  } catch (err) {
    if (err instanceof TransferUncertainError) {
      throw new ServiceUnavailableError(
        "The wallet service did not answer in time. It is safe to try again: the same request will not move money twice.",
      );
    }
    throw err;
  }
  if (result.duplicate) {
    const first = await prisma.transaction.findUnique({ where: { id: result.transactionId }, select: { amount: true } });
    if (!first || first.amount.toFixed(2) !== input.amount.toFixed(2)) {
      throw new ConflictError(
        `This ${IDEMPOTENCY_HEADER} was already used for a different amount. Send a new key for a new action.`,
        IDEMPOTENCY_KEY_REUSED,
      );
    }
  }
  return { replayed: result.duplicate };
}
