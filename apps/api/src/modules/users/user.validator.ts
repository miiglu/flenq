import { z } from "zod";

export const createUserSchema = z.object({
  id: z.string().optional(),
  email: z.string().email(),
  name: z.string().optional().nullable(),
  role: z.enum(["user", "developer", "admin"]).optional(),
  niche: z.string().optional().nullable(),
});

export const updateUserSchema = z.object({
  name: z.string().optional().nullable(),
  role: z.enum(["user", "developer", "admin"]).optional(),
  niche: z.string().optional().nullable(),
});
