import { z } from "@hono/zod-openapi";

export const tableColumnTypeSchema = z.enum(["text", "number", "boolean", "datetime", "json"]);

export const tableColumnSchema = z.object({
  name: z.string().min(1).max(64),
  type: tableColumnTypeSchema.default("text"),
  required: z.boolean().optional(),
  primary: z.boolean().optional(),
  unique: z.boolean().optional(),
  default: z.unknown().optional(),
  indexed: z.boolean().optional(),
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

export const queryConsoleSchema = z.object({
  table: z.string().min(1).max(64),
  where: z.union([z.string(), z.record(z.unknown())]).optional(),
  columns: z.string().max(1024).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(50),
});

export const sqlConsoleSchema = z.object({
  sql: z.string().min(1).max(10000),
});