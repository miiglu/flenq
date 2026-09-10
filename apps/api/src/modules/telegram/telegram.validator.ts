import { z } from "zod";

export const createTelegramSchema = z.object({
  name: z.string().min(1).max(120),
  botToken: z.string().min(1).max(256),
  agentId: z.string().optional(),
});

export const connectTelegramSchema = z.object({
  agentId: z.string().min(1),
});

export const testTelegramSchema = z.object({
  chat: z.object({ sessionId: z.string().min(1) }),
  text: z.string().optional(),
});