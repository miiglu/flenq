import { z } from "zod";

export const createInstanceSchema = z.object({
  agentId: z.string().min(1),
  config: z.record(z.unknown()).optional(),
  channel: z.string().optional().nullable(),
  flowGraph: z.unknown().optional(), // snapshot override
});

export type CreateInstanceInput = z.infer<typeof createInstanceSchema>;
