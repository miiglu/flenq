import { createEngineDb, type EngineDb } from "./db/client";
import { journals } from "./db/schema";

/**
 * Journal a platform-level failure as an error row so the D1 journals table
 * holds ONE history: workflow node results, run lifecycle, and now trigger /
 * cron / dormant failures (the ones that previously lived only in console
 * logs). This is the read model the Phase 2 dashboard will query.
 *
 * Never throws — journaling must not break the caller it is reporting.
 */
export async function journalFailure(
  db: EngineDb,
  opts: {
    instanceId: string;
    nodeId: string;
    turn?: number;
    error: string;
    extra?: Record<string, unknown>;
  },
): Promise<void> {
  try {
    await db
      .insert(journals)
      .values({
        instanceId: opts.instanceId,
        nodeId: opts.nodeId,
        success: 0,
        status: "error",
        error: opts.error.slice(0, 2000),
        turn: opts.turn ?? 0,
        outputJson: JSON.stringify(opts.extra ?? {}),
      })
      .run();
  } catch {
    // Journaling must never break the caller.
  }
}

/** Convenience: engine D1 handle for journalFailure. */
export function engineJournalDb(env: { DB: D1Database }): EngineDb {
  return createEngineDb(env.DB);
}
