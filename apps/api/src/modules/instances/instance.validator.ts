import { z } from "zod";

export const createInstanceSchema = z.object({
  agentId: z.string().min(1),
  config: z.record(z.unknown()).optional(),
  channel: z.string().optional().nullable(),
  flowGraph: z.unknown().optional(), // snapshot override
  mode: z.enum(["create", "resume_or_create"]).optional(),
  sessionId: z.string().optional().nullable(),
});

export const controlInstanceSchema = z.object({
  action: z.enum(["pause", "resume", "terminate", "restart", "deactivate", "activate"]),
});

export type CreateInstanceInput = z.infer<typeof createInstanceSchema>;
export type ControlInstanceInput = z.infer<typeof controlInstanceSchema>;
