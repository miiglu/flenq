import { z } from "zod";

export const createUserFlowSchema = z.object({
  name: z.string().min(1).max(120),
  kind: z.enum(["custom_block", "callable"]),
  description: z.string().max(500).optional().nullable(),
  icon: z.string().optional().nullable(),
  graph: z.unknown().optional(), // FlowGraph JSON
  inputs: z.array(z.unknown()).optional(),
  outputs: z.array(z.unknown()).optional(),
  params: z.array(z.unknown()).optional(),
  published: z.boolean().optional(),
});

export const updateUserFlowSchema = createUserFlowSchema.partial();

export type CreateUserFlowInput = z.infer<typeof createUserFlowSchema>;
export type UpdateUserFlowInput = z.infer<typeof updateUserFlowSchema>;
