import { z } from "zod";

export const createTemplateSchema = z.object({
  agentId: z.string().min(1),
  niche: z.string().min(1).max(80),
  version: z.string().min(1).max(20),
  priceMonthly: z.number().int().nonnegative(), // minor units
});

export const updateTemplateStatusSchema = z.object({
  status: z.enum(["draft", "pending", "live", "suspended"]),
});

export type CreateTemplateInput = z.infer<typeof createTemplateSchema>;
