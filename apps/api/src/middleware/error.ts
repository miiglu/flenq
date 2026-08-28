import type { Context } from "hono";
import { HttpError } from "../lib/errors";

export function errorHandler(err: Error, c: Context): Response {
  if (err instanceof HttpError) {
    return c.json({ error: err.message, code: err.code, details: err.details }, err.status as 400);
  }
  console.error(err);
  return c.json({ error: "Internal Server Error" }, 500);
}
