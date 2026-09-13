/**
 * Pure poll + watermark logic for the `PollTrigger` Durable Object
 * (docs/events-and-wait-v1.md §7). SQL builders are parameterized and column/table
 * identifiers allow-listed (no concatenation of user strings). Row comparison runs
 * in SQL (`WHERE wc > ?`) so only the delta crosses the wire for postgres/mysql.
 *
 * Semantics (v1):
 *  - First poll = BASELINE: the newest rows are read and the cursor set, nothing fires.
 *  - Later polls fire only rows whose watermark is strictly greater than the cursor.
 *  - Deletes cannot be detected by a watermark (rows vanish); the inspector tells the
 *    user Removed needs Webhook/Platform watching.
 *  - Watermark values compare numerically when all numbers (auto-increment ids),
 *    otherwise by string order (ISO timestamps sort correctly). Mixed types are a
 *    user error and are not detectable — the highest string wins.
 */
export type PollDialect = "postgres" | "mysql";

export interface PollConfig {
  /** Trigger key — also the `idFromName` scope of the PollTrigger DO. */
  id: string;
  /** Owner that scopes the BYOD connection resolution. */
  ownerId?: string;
  /** BYOD connection id (postgres/mysql). Platform/rest are unsupported for polling. */
  connection: string;
  /** Table to watch. */
  table: string;
  /** Monotonic column to watermark on; default `id`. */
  watermark?: string;
  /** Poll interval in whole seconds (min 10). */
  intervalSeconds: number;
  /** Parked flow instance to wake when rows change. */
  instanceId: string;
  /** Row-change interest from the inspector ("any"|"insert"|"update"|"delete"). */
  changeType?: "any" | "insert" | "update" | "delete";
}

export const DELTA_LIMIT = 1000;

/** Poll can only ever deliver NEW rows (watermark detects inserts, not edits or
 *  removals). A changeType of update/delete is a misconfiguration: fail fast at
 *  provision instead of silently labeling new rows as updates/deletes. */
export function validatePollChangeType(changeType: PollConfig["changeType"] | undefined): void {
  if (changeType === "update" || changeType === "delete") {
    throw new Error(
      `"poll" watching only detects added rows — there is no watermark signal for edits or removals. Use watch mode "Platform (managed)" or "Webhook (push)" to watch for ${changeType}.`,
    );
  }
}

export function nextAlarmAt(nowMs: number, intervalSeconds: number): number {
  return nowMs + Math.max(10, Math.floor(intervalSeconds)) * 1000;
}

export function watermarkColumn(cfg: Pick<PollConfig, "watermark">): string {
  return cfg.watermark?.trim() || "id";
}

/** Allow-list a SQL identifier (column/table) to prevent injection. */
export function ident(s: string, kind: "table" | "column"): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(s)) throw new Error(`Invalid ${kind} name: ${s}`);
  return `"${s}"`;
}

/** Newest-first read used to establish the baseline cursor (first poll). */
export function buildBaselineSql(table: string, watermark: string, limit = DELTA_LIMIT): { text: string; params: unknown[] } {
  return {
    text: `SELECT * FROM ${ident(table, "table")} ORDER BY ${ident(watermark, "column")} DESC LIMIT ${Math.min(limit, 2000)}`,
    params: [],
  };
}

/** Delta read: only rows strictly past `cursor`, oldest-new first. */
export function buildDeltaSql(dialect: PollDialect, table: string, watermark: string, limit: number, cursor: unknown): { text: string; params: unknown[] } {
  const ph = dialect === "postgres" ? "$1" : "?";
  return {
    text: `SELECT * FROM ${ident(table, "table")} WHERE ${ident(watermark, "column")} > ${ph} ORDER BY ${ident(watermark, "column")} ASC LIMIT ${Math.min(limit, 2000)}`,
    params: [cursor],
  };
}

/** Highest watermark value in `rows`, or `fallback` (first poll / empty). */
export function greatestCursor(rows: Array<Record<string, unknown>>, watermark: string, fallback: unknown): unknown {
  const vals = rows
    .map((r) => r[watermark])
    .filter((v): v is number | string => v != null && (typeof v === "number" || typeof v === "string"));
  if (!vals.length) return fallback;
  if (vals.every((v): v is number => typeof v === "number")) return Math.max(...(vals as number[]));
  return (vals as string[]).sort((a, b) => String(b).localeCompare(String(a)))[0];
}