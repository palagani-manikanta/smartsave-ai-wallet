import { prisma } from "@/prisma/client";

export class NotificationService {
  public static async getNotifications(userId: string, limit = 100) {
    return prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: limit,
    });
  }

  public static async markAllAsRead(userId: string) {
    return prisma.notification.updateMany({ where: { userId, read: false }, data: { read: true } });
  }

  public static async clearAll(userId: string) {
    return prisma.notification.deleteMany({ where: { userId } });
  }
}
