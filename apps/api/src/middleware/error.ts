import type { Context } from "hono";
import { HttpError } from "../lib/errors";
import { withCorsHeaders } from "./cors";

export function errorHandler(err: Error, c: Context): Response {
  const origin = c.req.header("Origin");
  if (err instanceof HttpError) {
    return withCorsHeaders(c.json({ error: err.message, code: err.code, details: err.details }, err.status as 400), origin);
  }
  console.error(err);
  return withCorsHeaders(c.json({ error: "Internal Server Error" }, 500), origin);
}
