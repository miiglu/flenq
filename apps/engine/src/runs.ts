/**
 * Run spine writer (docs/observability-v1.md Phase 2). One `runs` row per
 * finished run — fire-and-forget, never throws, same contract as journaling:
 * observability must never break a run. Reads go through `/internal/runs`
 * (token-gated) which the API proxies with the owner force-filtered.
 */
import type { EngineDb } from "./db/client";
import { runs } from "./db/schema";

export interface RunRecord {
  instanceId: string;
  agentId?: string | null;
  ownerId?: string | null;
  status: "success" | "error";
  error?: string | null;
  failedNode?: string | null;
  /** Failed attempts that were retried across all nodes of this run. */
  retries?: number;
  turn: number;
  durationMs: number;
  startedAt: string;
}

/** Insert a finished-run row. Never throws; callers `void` it. */
export function recordRun(db: EngineDb, run: RunRecord): void {
  void (async () => {
    try {
      await db
        .insert(runs)
        .values({
          instanceId: run.instanceId,
          agentId: run.agentId ?? null,
          ownerId: run.ownerId ?? null,
          status: run.status,
          error: run.error ?? null,
          failedNode: run.failedNode ?? null,
          retries: run.retries ?? 0,
          turn: run.turn,
          durationMs: run.durationMs,
          startedAt: run.startedAt,
        })
        .run();
    } catch {
      // Run-spine recording must never break the run.
    }
  })();
}
