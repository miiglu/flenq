import { z } from "zod";

export const listJournalsQuerySchema = z.object({
  instance_id: z.string().min(1),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});
