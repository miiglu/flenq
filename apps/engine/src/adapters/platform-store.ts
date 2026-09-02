/**
 * Platform (managed) data storage logic, factored into pure functions over a
 * minimal `SqlLike` surface so the exact same code runs inside the per-owner
 * `DataStore` Durable Object (DO SQLite) and is unit-testable without a Worker.
 *
 * The DO is addressed per owner/run scope (storage architecture §7.10): each
 * owner's data lives in its own isolated SQLite instance, so platform storage
 * scales and is isolated without a shared D1. The schema is created lazily by
 * `ensureSchemaSql`.
 */

export interface SqlCursor {
  toArray(): Array<Record<string, unknown>>;
}
export interface SqlLike {
  exec(query: string, ...params: unknown[]): SqlCursor;
}

export const DEFAULT_QUOTA_BYTES = 10 * 1024 * 1024;

export interface StoreReq {
  ownerId: string;
  /** Logical database/project id for per-project sharding (10 GiB per database). When omitted, shards per owner for backward compat. */
  databaseId?: string;
  tableName: string;
  operation: "insert" | "update" | "delete";
  values?: unknown;
  where?: string;
  quotaBytes?: number;
}
export interface QueryReq {
  ownerId: string;
  databaseId?: string;
  tableName: string;
  where?: string;
  limit?: number;
  columns?: string;
}
export type StoreResult = { id?: string; affected?: number };
export type QueryResult = { rows: unknown[] };

/** A platform data watch: when `tableName` changes for the owner, wake `instanceId`
 *  (docs/events-and-wait-v1.md §7 — trigger_data_change "Platform (managed)" mode).
 *  `changeType "any"` fires on insert/update/delete; specific types filter. */
export interface DataWatch {
  tableName: string;
  instanceId: string;
  changeType: "any" | "insert" | "update" | "delete";
}

/** A `data_change` InboundEvent to emit for one watched instance. */
export interface WatchEvent {
  instanceId: string;
  payload: Record<string, unknown>;
}

/** Pure: which watched instances should hear about a successful store operation?
 *  Mirrors the PollTrigger event payload shape ({table, connection, kind, count, row, rows}). */
export function planWatchEvents(
  watches: DataWatch[],
  tableName: string,
  operation: "insert" | "update" | "delete",
  row: Record<string, unknown> | null,
): WatchEvent[] {
  const events: WatchEvent[] = [];
  for (const watch of watches) {
    if (watch.tableName !== tableName) continue;
    if (watch.changeType !== "any" && watch.changeType !== operation) continue;
    events.push({
      instanceId: watch.instanceId,
      payload: {
        table: tableName,
        connection: "platform",
        kind: operation,
        count: 1,
        row,
        rows: row ? [row] : [],
      },
    });
  }
  return events;
}

function byteLength(s: string): number {
  return new TextEncoder().encode(s).byteLength;
}

/**
 * Build a parameterized WHERE: `owner_id = ? AND table_name = ?` plus an
 * optional equality filter. `where` is a record id or a JSON object of
 * equality filters; values are bound params and field names are allow-listed
 * (so `json_extract(record_json, '$.field')` can't be injection-targeted).
 */
export function buildPlatformWhere(
  ownerId: string,
  tableName: string,
  where: string | undefined,
): { clause: string; params: unknown[] } {
  const params: unknown[] = [ownerId, tableName];
  const parts = ["owner_id = ?", "table_name = ?"];
  if (where) {
    if (/^\d+$/.test(where.trim())) {
      parts.push("id = ?");
      params.push(Number(where.trim()));
    } else {
      let obj: Record<string, unknown>;
      try {
        obj = JSON.parse(where);
      } catch {
        throw new Error(
          "`where` must be a JSON object of equality filters (e.g. {\"status\":\"open\"}) or a record id in platform mode",
        );
      }
      if (typeof obj !== "object" || Array.isArray(obj)) throw new Error("`where` must be an object");
      for (const [k, v] of Object.entries(obj)) {
        if (k === "id") {
          parts.push("id = ?");
          params.push(Number(v));
        } else {
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw new Error(`Invalid filter field: ${k}`);
          parts.push(`json_extract(record_json, '$.${k}') = ?`);
          params.push(v);
        }
      }
    }
  }
  return { clause: parts.join(" AND "), params };
}

function currentQuota(sql: SqlLike, ownerId: string): number {
  const rows = sql.exec("SELECT bytes_used FROM data_quota WHERE owner_id = ?", ownerId).toArray();
  return (rows[0]?.bytes_used as number) ?? 0;
}
function setQuota(sql: SqlLike, ownerId: string, bytes: number): void {
  sql.exec(
    "INSERT INTO data_quota (owner_id, bytes_used) VALUES (?, ?) ON CONFLICT(owner_id) DO UPDATE SET bytes_used = excluded.bytes_used",
    ownerId,
    bytes,
  );
}
function enforceQuota(sql: SqlLike, ownerId: string, cap: number, add: number): void {
  const used = currentQuota(sql, ownerId);
  if (used + add > cap) {
    throw new Error(`Platform data quota exceeded for ${ownerId}: ${used + add} > ${cap} bytes`);
  }
}
function addQuota(sql: SqlLike, ownerId: string, delta: number): void {
  setQuota(sql, ownerId, Math.max(0, currentQuota(sql, ownerId) + delta));
}

export function ensureSchemaSql(sql: SqlLike): void {
  sql.exec(
    `CREATE TABLE IF NOT EXISTS data_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id TEXT NOT NULL,
      table_name TEXT NOT NULL,
      record_json TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )`,
  );
  sql.exec(
    `CREATE TABLE IF NOT EXISTS data_quota (
      owner_id TEXT PRIMARY KEY,
      bytes_used INTEGER NOT NULL DEFAULT 0
    )`,
  );
  sql.exec(`CREATE INDEX IF NOT EXISTS idx_records_owner_table ON data_records(owner_id, table_name)`);
}

export async function platformStoreSql(sql: SqlLike, req: StoreReq): Promise<StoreResult> {
  const quotaCap = req.quotaBytes ?? DEFAULT_QUOTA_BYTES;
  const { clause, params } = buildPlatformWhere(req.ownerId, req.tableName, req.where);

  if (req.operation === "insert") {
    const json = JSON.stringify(req.values ?? {});
    const size = byteLength(json);
    enforceQuota(sql, req.ownerId, quotaCap, size);
    const res = sql.exec(
      "INSERT INTO data_records (owner_id, table_name, record_json) VALUES (?, ?, ?) RETURNING id",
      req.ownerId,
      req.tableName,
      json,
    ).toArray();
    const id = res[0]?.id;
    addQuota(sql, req.ownerId, size);
    return { id: id != null ? String(id) : undefined, affected: 1 };
  }

  const existing = sql
    .exec(`SELECT id, record_json FROM data_records WHERE ${clause} LIMIT 1`, ...params)
    .toArray() as Array<{ id: unknown; record_json: string }>;
  if (!existing.length) return { affected: 0 };

  if (req.operation === "delete") {
    sql.exec("DELETE FROM data_records WHERE id = ?", existing[0].id);
    addQuota(sql, req.ownerId, -byteLength(existing[0].record_json));
    return { affected: 1 };
  }

  // update: merge values into the stored JSON, re-check quota on the delta.
  const prev = JSON.parse(existing[0].record_json);
  const merged = JSON.stringify({ ...prev, ...(req.values as Record<string, unknown>) });
  const newSize = byteLength(merged);
  enforceQuota(sql, req.ownerId, quotaCap, newSize - byteLength(existing[0].record_json));
  sql.exec(
    "UPDATE data_records SET record_json = ?, updated_at = datetime('now') WHERE id = ?",
    merged,
    existing[0].id,
  );
  addQuota(sql, req.ownerId, newSize - byteLength(existing[0].record_json));
  return { affected: 1 };
}

export async function platformQuerySql(sql: SqlLike, req: QueryReq): Promise<QueryResult> {
  const { clause, params } = buildPlatformWhere(req.ownerId, req.tableName, req.where);
  const limit = Math.min(req.limit ?? 50, 1000);
  const rows = sql
    .exec(`SELECT record_json FROM data_records WHERE ${clause} LIMIT ?`, ...params, limit)
    .toArray() as Array<{ record_json: string }>;
  const parsed = rows.map((r) => JSON.parse(r.record_json));
  if (req.columns) {
    const cols = String(req.columns).split(",").map((c) => c.trim()).filter(Boolean);
    return { rows: parsed.map((row) => Object.fromEntries(cols.map((c) => [c, (row as Record<string, unknown>)[c]]))) };
  }
  return { rows: parsed };
}
