import { Prisma } from "@prisma/client";
import { prisma } from "@/prisma/client";
import { ConflictError, NotFoundError, ValidationError } from "@/utils/errors";
import { DEMO_USER_ID } from "@/config/env";

/** Starting balances for the shared demo user. Real users start at zero. */
export const DEMO_START = { wallet: 1000, normalSavings: 0, strictSavings: 0 };

const profileInclude = {
  wallet: true,
  normalSavings: true,
  strictSavings: true,
  settings: true,
} satisfies Prisma.UserInclude;

export interface ProfileInput {
  firstName: string;
  lastName: string;
  email: string;
  avatarUrl?: string | null;
}

export class UserService {
  /**
   * Create or update the user and make sure all their accounts exist.
   * Runs in one database transaction, so a user never ends up half set up.
   */
  public static async syncUser(id: string, data: ProfileInput) {
    const isDemo = id === DEMO_USER_ID;
    const profile = isDemo
      ? { firstName: "Demo", lastName: "User", email: "demo@smartsave.local", avatarUrl: null }
      : data;

    try {
      return await prisma.$transaction(async (tx) => {
        await tx.user.upsert({
          where: { id },
          update: profile,
          create: { id, ...profile },
        });

        const endDate = new Date();
        endDate.setDate(endDate.getDate() + 30);

        // upsert with an empty update = "create if missing", without a read first.
        await tx.wallet.upsert({
          where: { userId: id },
          update: {},
          create: {
            userId: id,
            balance: isDemo ? DEMO_START.wallet : 0,
            cardNumber: `**** **** **** ${Math.floor(1000 + Math.random() * 9000)}`,
          },
        });
        await tx.normalSavings.upsert({
          where: { userId: id },
          update: {},
          create: { userId: id, balance: isDemo ? DEMO_START.normalSavings : 0 },
        });
        await tx.strictSavings.upsert({
          where: { userId: id },
          update: {},
          create: { userId: id, balance: isDemo ? DEMO_START.strictSavings : 0, endDate },
        });
        await tx.settings.upsert({ where: { userId: id }, update: {}, create: { userId: id } });

        return tx.user.findUniqueOrThrow({ where: { id }, include: profileInclude });
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        throw new ConflictError("This email is already linked to another account");
      }
      throw err;
    }
  }

  /** Demo mode only: reset the shared demo user to its starting balances and an empty history. */
  public static async resetDemoUser() {
    const id = DEMO_USER_ID;
    const endDate = new Date();
    endDate.setDate(endDate.getDate() + 30);
    await UserService.syncUser(id, { firstName: "Demo", lastName: "User", email: "demo@smartsave.local" });
    await prisma.$transaction([
      prisma.verificationRequest.deleteMany({ where: { userId: id } }),
      prisma.transaction.deleteMany({ where: { userId: id } }),
      prisma.notification.deleteMany({ where: { userId: id } }),
      prisma.wallet.update({ where: { userId: id }, data: { balance: DEMO_START.wallet } }),
      prisma.normalSavings.update({ where: { userId: id }, data: { balance: DEMO_START.normalSavings } }),
      prisma.strictSavings.update({
        where: { userId: id },
        data: { balance: DEMO_START.strictSavings, totalSaved: 0, startDate: new Date(), endDate },
      }),
    ]);
    return UserService.getUserProfile(id);
  }

  public static async getUserProfile(id: string) {
    const user = await prisma.user.findUnique({ where: { id }, include: profileInclude });
    if (!user) throw new NotFoundError("User profile not found");
    return user;
  }

  public static async updateSettings(
    userId: string,
    data: {
      biometricsEnabled?: boolean;
      notificationsEnabled?: boolean;
      strictModeEnabled?: boolean;
      theme?: "dark" | "light" | "system";
      withdrawalThreshold?: number;
      endDate?: string;
    }
  ) {
    const { withdrawalThreshold, endDate, ...prefs } = data;

    return prisma.$transaction(async (tx) => {
      const settings = await tx.settings.upsert({
        where: { userId },
        update: prefs,
        create: { userId, ...prefs },
      });

      if (withdrawalThreshold !== undefined || endDate !== undefined) {
        const strict = await tx.strictSavings.findUnique({ where: { userId } });
        if (strict) {
          const update: Prisma.StrictSavingsUpdateInput = {};
          if (withdrawalThreshold !== undefined) update.withdrawalThreshold = withdrawalThreshold;
          // The lock can only be made longer. Moving the end date earlier
          // (or changing it after the lock ended) would unlock the money
          // without a document.
          if (endDate !== undefined) {
            const next = new Date(endDate);
            if (new Date() >= strict.endDate) throw new ValidationError("The lock has already ended, so its end date cannot be changed.");
            if (next <= strict.endDate) throw new ValidationError("The lock end date can only be moved later, not earlier.");
            update.endDate = next;
          }
          if (Object.keys(update).length > 0) {
            await tx.strictSavings.update({ where: { userId }, data: update });
          }
        }
      }
      await tx.notification.create({
        data: { userId, type: "INFO", title: "Settings updated", message: "Your settings were saved." },
      });
      return settings;
    });
  }
}
