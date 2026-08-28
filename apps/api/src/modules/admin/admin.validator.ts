import { z } from "zod";

export const adminUpdateUserRoleSchema = z.object({
  role: z.enum(["user", "developer", "admin"]),
});

export const adminTemplateDecisionSchema = z.object({
  status: z.enum(["live", "suspended", "draft"]),
});

export const adminPayoutSchema = z.object({
  developerId: z.string().min(1),
  period: z.string().regex(/^\d{4}-\d{2}$/),
});
