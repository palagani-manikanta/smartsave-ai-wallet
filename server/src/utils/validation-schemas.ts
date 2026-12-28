import { z } from "zod";

// Money: positive, at most 2 decimal places, below a sane upper bound.
export const money = z
  .number({ error: (issue) => (issue.input === undefined ? "Amount is required" : "Amount must be a number") })
  .positive("Amount must be greater than zero")
  .max(1_000_000, "Amount is too large")
  .refine((n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6, "Amount can have at most 2 decimal places");

const description = z.string().trim().max(100, "Description is too long").optional();

export const syncUserSchema = z.object({
  firstName: z.string().trim().max(100).default(""),
  lastName: z.string().trim().max(100).default(""),
  // Empty when the Clerk account has no email (for example a phone sign-up).
  email: z.string().trim().max(320).pipe(z.union([z.literal(""), z.email("Invalid email address")])).default(""),
  avatarUrl: z.url("Invalid avatar URL").max(2048).optional().nullable(),
});

export const amountSchema = z.object({ amount: money, description });

export const requestIdSchema = z.object({
  requestId: z.uuid("requestId must be a valid id"),
});

export const cancelSchema = z.object({
  requestId: z.uuid("requestId must be a valid id"),
  status: z.literal("REJECTED", {
    error: "Only cancelling (status REJECTED) is allowed. Approval comes from the document check.",
  }),
  reasoning: z.string().max(300).optional(),
});

export const thresholdSchema = z.object({
  amount: z.number().nonnegative("Threshold must be zero or more").max(1_000_000),
});

export const settingsSchema = z.strictObject({
    biometricsEnabled: z.boolean().optional(),
    notificationsEnabled: z.boolean().optional(),
    strictModeEnabled: z.boolean().optional(),
    theme: z.enum(["dark", "light", "system"]).optional(),
    withdrawalThreshold: z.number().nonnegative().max(1_000_000).optional(),
    endDate: z.iso.datetime({ offset: true }).optional(),
});

export const transactionQuerySchema = z.object({
  walletType: z.enum(["MAIN", "SAVINGS", "STRICT"]).optional(),
  type: z.string().max(30).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
