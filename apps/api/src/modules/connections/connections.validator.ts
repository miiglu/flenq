import { z } from "zod";

export const createConnectionSchema = z.object({
  name: z.string().min(1),
  type: z.enum(["platform", "postgres", "mysql", "rest", "d1", "oauth", "telegram"]),
  config: z.unknown().optional(),
  scope: z.string().optional(),
});
