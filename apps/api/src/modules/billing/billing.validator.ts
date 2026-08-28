import { z } from "zod";

export const flutterwaveWebhookSchema = z.object({
  tx_ref: z.string().min(1),
  event: z.string().min(1), // e.g. charge.completed
  amount: z.number().int().nonnegative(), // minor units — caller converts from Flutterwave's float major to int minor before validation
  currency: z.string().min(3).max(3),
  status: z.enum(["successful", "completed", "failed", "pending"]).optional(),
  customer: z.object({ email: z.string().email().optional(), id: z.string().optional() }).optional(),
  // Flutterwave sends flw_ref, etc. — we capture tx_ref as idempotency key
  meta: z.record(z.unknown()).optional(),
});

export type FlutterwaveWebhookInput = z.infer<typeof flutterwaveWebhookSchema>;
