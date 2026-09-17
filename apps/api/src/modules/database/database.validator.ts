import { z } from "@hono/zod-openapi";

export const tableColumnTypeSchema = z.enum(["text", "number", "boolean", "datetime", "json"]);

export const tableColumnSchema = z.object({
  name: z.string().min(1).max(64),
  type: tableColumnTypeSchema.default("text"),
  required: z.boolean().optional(),
  primary: z.boolean().optional(),
  unique: z.boolean().optional(),
  default: z.unknown().optional(),
});

export const createTableSchema = z.object({
  name: z.string().min(1).max(64),
  columns: z.array(tableColumnSchema).max(64).default([]),
});

export const insertRowSchema = z.object({
  values: z.record(z.unknown()).default({}),
});

export const listRowsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(1000).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});