import { z } from "zod";

export const createSecretSchema = z.object({
  name: z.string().min(1),
  value: z.string().min(1),
  connectionId: z.string().optional().nullable(),
  scope: z.string().optional().nullable(),
});
