import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import type { D1Database } from "@cloudflare/workers-types";
import * as schema from "./schema";

export type EngineDb = DrizzleD1Database<typeof schema>;

/** Create a typed Drizzle client over the Worker's D1 binding. */
export function createEngineDb(d1: D1Database): EngineDb {
  return drizzle(d1, { schema });
}
