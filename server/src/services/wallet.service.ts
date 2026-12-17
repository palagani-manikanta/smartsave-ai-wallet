import { prisma } from "@/prisma/client";
import { NotFoundError } from "@/utils/errors";
import { transfer } from "@/lib/services";

export class WalletService {
  public static async getWallet(userId: string) {
    const wallet = await prisma.wallet.findUnique({ where: { userId } });
    if (!wallet) throw new NotFoundError("Wallet not found");
    return wallet;
  }

  /** Add money to the main wallet (simulated external top-up). */
  public static async deposit(userId: string, amount: number, description = "Added money") {
    await transfer({ userId, amount, from: "EXTERNAL", to: "MAIN_WALLET", transactionType: "DEPOSIT", description });
    return WalletService.getWallet(userId);
  }

  /** Send money out of the main wallet (simulated external payment). */
  public static async withdraw(userId: string, amount: number, description = "Sent money") {
    await transfer({ userId, amount, from: "MAIN_WALLET", to: "EXTERNAL", transactionType: "WITHDRAWAL", description });
    return WalletService.getWallet(userId);
  }
}
