import { z } from "zod";

export const createSubscriptionSchema = z.object({
  templateId: z.string().optional().nullable(),
  planCode: z.string().optional().nullable(),
  amountMonthly: z.number().int().nonnegative(), // minor units
});

export type CreateSubscriptionInput = z.infer<typeof createSubscriptionSchema>;
