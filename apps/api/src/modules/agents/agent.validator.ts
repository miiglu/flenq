import { z } from "zod";

export const createAgentSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional().nullable(),
  flowGraph: z.unknown().optional(), // FlowGraph JSON
  defaultConfig: z.record(z.unknown()).optional(),
  published: z.boolean().optional(),
});

export const updateAgentSchema = createAgentSchema.partial();

export type CreateAgentInput = z.infer<typeof createAgentSchema>;
export type UpdateAgentInput = z.infer<typeof updateAgentSchema>;
