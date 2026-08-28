import { z } from "zod";
export const marketplaceQuerySchema = z.object({
  developerId: z.string().optional(),
  templateId: z.string().optional(),
});
