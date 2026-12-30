import { prisma } from "@/prisma/client";
import { NotFoundError } from "@/utils/errors";
import { moveMoney } from "@/lib/idempotency";

export class WalletService {
  public static async getWallet(userId: string) {
    const wallet = await prisma.wallet.findUnique({ where: { userId } });
    if (!wallet) throw new NotFoundError("Wallet not found");
    return wallet;
  }

  /** Add money to the main wallet (simulated external top-up). */
  public static async deposit(userId: string, amount: number, description = "Added money", key?: string) {
    const move = { userId, amount, from: "EXTERNAL", to: "MAIN_WALLET", transactionType: "DEPOSIT", description } as const;
    const { replayed } = await moveMoney(move, "wallet-deposit", key);
    return { wallet: await WalletService.getWallet(userId), replayed };
  }

  /** Send money out of the main wallet (simulated external payment). */
  public static async withdraw(userId: string, amount: number, description = "Sent money", key?: string) {
    const move = { userId, amount, from: "MAIN_WALLET", to: "EXTERNAL", transactionType: "WITHDRAWAL", description } as const;
    const { replayed } = await moveMoney(move, "wallet-withdraw", key);
    return { wallet: await WalletService.getWallet(userId), replayed };
  }
}
