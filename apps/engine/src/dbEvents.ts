/**
 * Database trail writer (docs/observability-v1.md). One `db_events` row per
 * platform-DB action — fire-and-forget, never throws, same contract as
 * `recordRun`: observability must never block the operation it observes.
 * Reads go through `/internal/database/events` (token-gated) which the API
 * proxies with the owner force-filtered.
 */
import type { EngineDb } from "./db/client";
import { dbEvents } from "./db/schema";

export interface DbEventRecord {
  ownerId?: string | null;
  /** Connection scope: "platform" or a platform connection id. */
  connection?: string | null;
  /** query | sql | create_table | drop_table | insert_row | delete_row */
  action: string;
  tableName?: string | null;
  ok?: boolean;
  error?: string | null;
}

/** Insert a trail row. Never throws; callers `void` it. */
export function recordDbEvent(db: EngineDb, evt: DbEventRecord): void {
  void (async () => {
    try {
      await db
        .insert(dbEvents)
        .values({
          ownerId: evt.ownerId ?? null,
          connection: evt.connection || "platform",
          action: evt.action,
          tableName: evt.tableName ?? null,
          ok: evt.ok === false ? 0 : 1,
          error: evt.error ?? null,
          at: new Date().toISOString(),
        })
        .run();
    } catch {
      // Trail must never break the database operation.
    }
  })();
}
