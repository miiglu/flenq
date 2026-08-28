import { z } from "zod";

export const createRecordSchema = z.object({
  kind: z.string().min(1),
  instanceId: z.string().optional().nullable(),
  sessionId: z.string().optional().nullable(),
  payload: z.unknown().optional(),
});
