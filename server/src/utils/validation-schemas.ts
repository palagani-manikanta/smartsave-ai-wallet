import { z } from "zod";

// Money: positive, at most 2 decimal places, below a sane upper bound.
export const money = z
  .number({ invalid_type_error: "Amount must be a number", required_error: "Amount is required" })
  .finite()
  .positive("Amount must be greater than zero")
  .max(1_000_000, "Amount is too large")
  .refine((n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6, "Amount can have at most 2 decimal places");

const description = z.string().trim().max(100, "Description is too long").optional();

export const syncUserSchema = z.object({
  firstName: z.string().trim().max(100).default(""),
  lastName: z.string().trim().max(100).default(""),
  email: z.string().trim().email("Invalid email address"),
  avatarUrl: z.string().url("Invalid avatar URL").max(2048).optional().nullable(),
});

export const amountSchema = z.object({ amount: money, description });

export const requestIdSchema = z.object({
  requestId: z.string().uuid("requestId must be a valid id"),
});

export const cancelSchema = z.object({
  requestId: z.string().uuid("requestId must be a valid id"),
  status: z.literal("REJECTED", {
    errorMap: () => ({ message: "Only cancelling (status REJECTED) is allowed. Approval comes from the document check." }),
  }),
  reasoning: z.string().max(300).optional(),
});

export const thresholdSchema = z.object({
  amount: z.number().finite().nonnegative("Threshold must be zero or more").max(1_000_000),
});

export const settingsSchema = z
  .object({
    biometricsEnabled: z.boolean().optional(),
    notificationsEnabled: z.boolean().optional(),
    strictModeEnabled: z.boolean().optional(),
    theme: z.enum(["dark", "light", "system"]).optional(),
    withdrawalThreshold: z.number().finite().nonnegative().max(1_000_000).optional(),
    endDate: z.string().datetime({ offset: true }).optional(),
  })
  .strict();

export const transactionQuerySchema = z.object({
  walletType: z.enum(["MAIN", "SAVINGS", "STRICT"]).optional(),
  type: z.string().max(30).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
