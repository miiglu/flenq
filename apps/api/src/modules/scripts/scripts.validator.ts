import { z } from "zod";

export const createScriptSchema = z.object({
  name: z.string().min(1).max(120),
  code: z.string().min(1).max(64 * 1024),
  timeoutMs: z.number().int().min(100).max(60000).optional(),
});

export const updateScriptSchema = createScriptSchema.partial();

export type CreateScriptInput = z.infer<typeof createScriptSchema>;
export type UpdateScriptInput = z.infer<typeof updateScriptSchema>;