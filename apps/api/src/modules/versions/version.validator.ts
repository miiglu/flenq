import { z } from "zod";

export const createVersionSchema = z.object({
  snapshot: z.unknown().optional(),
  summary: z.string().max(300).optional(),
});

export const updateVersionSchema = z.object({
  summary: z.string().max(300).optional().nullable(),
  pinned: z.boolean().optional(),
});

export type CreateVersionInput = z.infer<typeof createVersionSchema>;
export type UpdateVersionInput = z.infer<typeof updateVersionSchema>;