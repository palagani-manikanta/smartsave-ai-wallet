import { prisma } from "@/prisma/client";
import { NotFoundError } from "@/utils/errors";
import { transfer } from "@/lib/services";

export class SavingsService {
  public static async getSavingsAccount(userId: string) {
    const account = await prisma.normalSavings.findUnique({ where: { userId } });
    if (!account) throw new NotFoundError("Savings account not found");
    return account;
  }

  /** Main wallet -> normal savings. */
  public static async deposit(userId: string, amount: number) {
    await transfer({ userId, amount, from: "MAIN_WALLET", to: "NORMAL_SAVINGS", transactionType: "TRANSFER" });
    return SavingsService.getSavingsAccount(userId);
  }

  /** Normal savings -> main wallet. Normal savings can be withdrawn any time. */
  public static async withdraw(userId: string, amount: number) {
    await transfer({ userId, amount, from: "NORMAL_SAVINGS", to: "MAIN_WALLET", transactionType: "TRANSFER" });
    return SavingsService.getSavingsAccount(userId);
  }
}
