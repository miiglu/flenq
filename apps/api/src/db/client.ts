import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import type { D1Database } from "@cloudflare/workers-types";
import * as schema from "./schema";

export type ApiDb = DrizzleD1Database<typeof schema>;

export function createApiDb(d1: D1Database): ApiDb {
  return drizzle(d1, { schema });
}
