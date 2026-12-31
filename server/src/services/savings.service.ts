import { prisma } from "@/prisma/client";
import { NotFoundError } from "@/utils/errors";
import { moveMoney } from "@/lib/idempotency";

export class SavingsService {
  public static async getSavingsAccount(userId: string) {
    const account = await prisma.normalSavings.findUnique({ where: { userId } });
    if (!account) throw new NotFoundError("Savings account not found");
    return account;
  }

  /** Main wallet -> normal savings. */
  public static async deposit(userId: string, amount: number, key?: string) {
    const move = { userId, amount, from: "MAIN_WALLET", to: "NORMAL_SAVINGS", transactionType: "TRANSFER" } as const;
    const { replayed } = await moveMoney(move, "savings-deposit", key);
    return { account: await SavingsService.getSavingsAccount(userId), replayed };
  }

  /** Normal savings -> main wallet. Normal savings can be withdrawn any time. */
  public static async withdraw(userId: string, amount: number, key?: string) {
    const move = { userId, amount, from: "NORMAL_SAVINGS", to: "MAIN_WALLET", transactionType: "TRANSFER" } as const;
    const { replayed } = await moveMoney(move, "savings-withdraw", key);
    return { account: await SavingsService.getSavingsAccount(userId), replayed };
  }
}
