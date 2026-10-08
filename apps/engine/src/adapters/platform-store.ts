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

/** 10 GB per platform database — product limit, enforced in the DataStore DO. */
export const DEFAULT_QUOTA_BYTES = 10 * 1024 * 1024 * 1024;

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
export type StoreResult = { id?: string; affected?: number; storedRow?: Record<string, unknown> };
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
  sql.exec(
    `CREATE TABLE IF NOT EXISTS data_tables (
      owner_id TEXT NOT NULL,
      table_name TEXT NOT NULL,
      columns_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (owner_id, table_name)
    )`,
  );
  sql.exec(`CREATE INDEX IF NOT EXISTS idx_records_owner_table ON data_records(owner_id, table_name)`);
}

export async function platformStoreSql(sql: SqlLike, req: StoreReq): Promise<StoreResult> {
  const quotaCap = req.quotaBytes ?? DEFAULT_QUOTA_BYTES;
  const { clause, params } = buildPlatformWhere(req.ownerId, req.tableName, req.where);

  if (req.operation === "insert") {
    const values = { ...(req.values ?? {}) } as Record<string, unknown>;
    const checked = applyRowConstraints(sql, req.ownerId, req.tableName, values);
    if (!checked.ok) throw new Error(checked.error);
    const json = JSON.stringify(checked.values);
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
    return { id: id != null ? String(id) : undefined, affected: 1, storedRow: checked.values };
  }

  const existing = sql
    .exec(`SELECT id, record_json FROM data_records WHERE ${clause} LIMIT 1`, ...params)
    .toArray() as Array<{ id: unknown; record_json: string }>;
  if (!existing.length) return { affected: 0 };

  if (req.operation === "delete") {
    sql.exec("DELETE FROM data_records WHERE id = ?", existing[0].id);
    addQuota(sql, req.ownerId, -byteLength(existing[0].record_json));
    return { affected: 1, storedRow: JSON.parse(existing[0].record_json) as Record<string, unknown> };
  }

  // update: merge values into the stored JSON, apply column constraints to the
  // merged row (uniqueness excludes the row itself), then re-check quota delta.
  const prev = JSON.parse(existing[0].record_json) as Record<string, unknown>;
  const mergedRow = { ...prev, ...(req.values as Record<string, unknown>) };
  const checked = applyRowConstraints(sql, req.ownerId, req.tableName, mergedRow, existing[0].id);
  if (!checked.ok) throw new Error(checked.error);
  const merged = JSON.stringify(checked.values);
  const newSize = byteLength(merged);
  enforceQuota(sql, req.ownerId, quotaCap, newSize - byteLength(existing[0].record_json));
  sql.exec(
    "UPDATE data_records SET record_json = ?, updated_at = datetime('now') WHERE id = ?",
    merged,
    existing[0].id,
  );
  addQuota(sql, req.ownerId, newSize - byteLength(existing[0].record_json));
  return { affected: 1, storedRow: checked.values };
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

// ── table definitions + schema browser (Database section) ───────────────────

export const TABLE_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
export const TABLE_COLUMN_TYPES = ["text", "number", "boolean", "datetime", "json"] as const;
export type TableColumnType = (typeof TABLE_COLUMN_TYPES)[number];

export interface TableColumn {
  name: string;
  type: TableColumnType;
  /** NOT NULL — enforced at write time (flow + Database UI). */
  required?: boolean;
  /** PRIMARY KEY — implies required + unique, uniqueness enforced at write time. */
  primary?: boolean;
  /** UNIQUE — uniqueness enforced at write time. */
  unique?: boolean;
  /** Literal default value applied when a row omits this column. */
  default?: unknown;
  /** Indexed — creates a SQLite json_extract index for fast WHERE filtering. */
  indexed?: boolean;
}
export interface TableInfo {
  name: string;
  defined: boolean;
  columns: TableColumn[];
  rowCount: number;
}
export interface TableRowRecord {
  id: string;
  data: Record<string, unknown>;
  createdAt?: string;
}
export interface TableRowPage {
  rows: TableRowRecord[];
  total: number;
}

/** Validate a table/column identifier. Always allow-listed — never interpolated raw. */
export function validateTableName(name: unknown): string {
  if (typeof name !== "string" || !TABLE_NAME_RE.test(name)) {
    throw new Error("Invalid name: use letters, digits and underscore, starting with a letter or underscore (max 64 chars)");
  }
  return name;
}

/** Validate a column list (allow-listed names, known types, no duplicates). */
export function validateColumns(input: unknown): TableColumn[] {
  if (!Array.isArray(input) || input.length > 64) throw new Error("columns must be an array of at most 64 entries");
  const seen = new Set<string>();
  const columns: TableColumn[] = [];
  for (const raw of input) {
    const c = (raw ?? {}) as Record<string, unknown>;
    const name = validateTableName(typeof c.name === "string" ? c.name.trim() : "");
    if (seen.has(name)) throw new Error(`Duplicate column name: ${name}`);
    seen.add(name);
    const type = (typeof c.type === "string" ? c.type : "text") as TableColumnType;
    if (!TABLE_COLUMN_TYPES.includes(type)) throw new Error(`Invalid column type: ${type}`);
    const primary = c.primary === true;
    const unique = primary || c.unique === true;
    const required = primary || c.required === true;
    const indexed = c.indexed === true;
    const entry: TableColumn = { name, type, required };
    if (primary) entry.primary = true;
    if (unique) entry.unique = true;
    if (indexed) entry.indexed = true;
    if (c.default !== undefined) entry.default = c.default;
    columns.push(entry);
  }
  return columns;
}

function indexName(tableName: string, columnName: string): string {
  return `idx_${tableName}_${columnName}`;
}

function syncColumnIndexes(sql: SqlLike, tableName: string, columns: TableColumn[]): void {
  for (const col of columns) {
    const name = indexName(tableName, col.name);
    if (col.indexed) {
      // Expression index on the JSON field, scoped by owner_id+table_name for the common filtered query
      sql.exec(`CREATE INDEX IF NOT EXISTS "${name}" ON data_records(owner_id, table_name, json_extract(record_json, '$.${col.name}'))`);
    } else {
      // Remove index if it was previously created and user unchecked it (also handles re-definition)
      try {
        sql.exec(`DROP INDEX IF EXISTS "${name}"`);
      } catch {
        // older SQLite without IF EXISTS on DROP INDEX - ignore
      }
    }
  }
}

const isEmptyValue = (v: unknown): boolean =>
  v === null || v === undefined || v === "" || (typeof v === "string" && v.trim() === "");

/** Load a table's defined columns (null when the table has no schema definition). */
function loadTableColumns(sql: SqlLike, ownerId: string, tableName: string): TableColumn[] | null {
  const rows = sql
    .exec("SELECT columns_json FROM data_tables WHERE owner_id = ? AND table_name = ?", ownerId, tableName)
    .toArray() as Array<{ columns_json: string }>;
  return rows.length ? (JSON.parse(rows[0].columns_json) as TableColumn[]) : null;
}

/** Does any other row in `tableName` already carry `value` in `column`? */
function columnValueTaken(
  sql: SqlLike,
  ownerId: string,
  tableName: string,
  column: string,
  value: unknown,
  excludeId?: unknown,
): boolean {
  const rows = (
    excludeId === undefined
      ? sql
          .exec(
            `SELECT id FROM data_records WHERE owner_id = ? AND table_name = ? AND json_extract(record_json, '$.${column}') = ? LIMIT 1`,
            ownerId,
            tableName,
            value,
          )
          .toArray()
      : sql
          .exec(
            `SELECT id FROM data_records WHERE owner_id = ? AND table_name = ? AND json_extract(record_json, '$.${column}') = ? AND id <> ? LIMIT 1`,
            ownerId,
            tableName,
            value,
            excludeId,
          )
          .toArray()
  ) as Array<{ id: unknown }>;
  return rows.length > 0;
}

/**
 * Apply column constraints (NOT NULL, UNIQUE, PRIMARY KEY, DEFAULT) to the
 * effective values BEFORE the row is written. `values` is the candidate row
 * for an insert, or the full merged row for an update (excludeId set only on
 * update, so uniqueness never sees the row itself). Returns the constrained
 * values. No-op for tables without a schema definition (inferred tables stay
 * free-form — backward compatible with flow-written records).
 */
function applyRowConstraints(
  sql: SqlLike,
  ownerId: string,
  tableName: string,
  values: Record<string, unknown>,
  excludeId?: unknown,
): { ok: true; values: Record<string, unknown> } | { ok: false; error: string } {
  const columns = loadTableColumns(sql, ownerId, tableName);
  if (!columns) return { ok: true, values };
  for (const col of columns) {
    const raw = values[col.name];
    const present = raw !== undefined && !isEmptyValue(raw);
    if (!present && col.default !== undefined) {
      values[col.name] = col.default;
    } else if (col.required && !present) {
      return { ok: false, error: `Column "${col.name}" is required (NOT NULL)${col.primary ? " and is the PRIMARY KEY" : ""}` };
    }
    if ((col.unique || col.primary) && values[col.name] !== undefined && !isEmptyValue(values[col.name])) {
      if (columnValueTaken(sql, ownerId, tableName, col.name, values[col.name], excludeId)) {
        return { ok: false, error: `Column "${col.name}" must be unique — value already exists${col.primary ? " (PRIMARY KEY)" : ""}` };
      }
    }
  }
  return { ok: true, values };
}

/** Best-effort column inference from a sample of rows (for unstructured tables). */
export function inferColumns(rows: readonly unknown[]): TableColumn[] {
  const seen = new Map<string, TableColumnType>();
  for (const row of rows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    for (const [k, v] of Object.entries(row as Record<string, unknown>)) {
      if (!seen.has(k)) seen.set(k, typeOfValue(v));
    }
  }
  return [...seen.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([name, type]) => ({ name, type }));
}

function typeOfValue(v: unknown): TableColumnType {
  if (typeof v === "number") return "number";
  if (typeof v === "boolean") return "boolean";
  if (v === null || v === undefined) return "text";
  if (Array.isArray(v) || typeof v === "object") return "json";
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}(T| )/.test(v)) return "datetime";
  return "text";
}

/** Every distinct platform table for the owner: explicit definitions + tables
 *  written by flows that were never defined (marked `defined: false`). */
export function listTablesSql(sql: SqlLike, ownerId: string): { tables: TableInfo[] } {
  ensureSchemaSql(sql);
  const defs = sql
    .exec("SELECT table_name, columns_json FROM data_tables WHERE owner_id = ?", ownerId)
    .toArray() as Array<{ table_name: string; columns_json: string }>;
  const counts = sql
    .exec("SELECT table_name, COUNT(*) AS c FROM data_records WHERE owner_id = ? GROUP BY table_name", ownerId)
    .toArray() as Array<{ table_name: string; c: number }>;
  const byName = new Map(counts.map((r) => [r.table_name, Number(r.c)]));
  const tables: TableInfo[] = defs.map((d) => ({
    name: d.table_name,
    defined: true,
    columns: JSON.parse(d.columns_json) as TableColumn[],
    rowCount: byName.get(d.table_name) ?? 0,
  }));
  for (const [name, rowCount] of byName) {
    if (!tables.some((t) => t.name === name)) tables.push({ name, defined: false, columns: [], rowCount });
  }
  tables.sort((a, b) => a.name.localeCompare(b.name));
  return { tables };
}

/** Quota snapshot + totals for one platform database (rail Database card). */
export function usageSql(sql: SqlLike, ownerId: string): { bytesUsed: number; quotaBytes: number; tables: number; rows: number } {
  ensureSchemaSql(sql);
  const bytes = currentQuota(sql, ownerId);
  const t = sql
    .exec(
      "SELECT COUNT(*) AS c FROM (SELECT table_name FROM data_tables WHERE owner_id = ? UNION SELECT DISTINCT table_name FROM data_records WHERE owner_id = ?)",
      ownerId,
      ownerId,
    )
    .toArray() as Array<{ c: number }>;
  const r = sql.exec("SELECT COUNT(*) AS c FROM data_records WHERE owner_id = ?", ownerId).toArray() as Array<{ c: number }>;
  return { bytesUsed: bytes, quotaBytes: DEFAULT_QUOTA_BYTES, tables: Number(t[0]?.c ?? 0), rows: Number(r[0]?.c ?? 0) };
}

/** Table metadata + row count; null only when the table is neither defined nor used. */
export function getTableSql(sql: SqlLike, ownerId: string, tableName: string): TableInfo | null {
  ensureSchemaSql(sql);
  const def = sql
    .exec("SELECT table_name, columns_json FROM data_tables WHERE owner_id = ? AND table_name = ?", ownerId, tableName)
    .toArray() as Array<{ table_name: string; columns_json: string }>;
  const cnt = sql
    .exec("SELECT COUNT(*) AS c FROM data_records WHERE owner_id = ? AND table_name = ?", ownerId, tableName)
    .toArray() as unknown as Array<{ c: number }>;
  const rowCount = Number((cnt[0] as { c?: number })?.c ?? 0);
  if (!def.length && rowCount === 0) return null;
  return {
    name: tableName,
    defined: def.length > 0,
    columns: def.length ? (JSON.parse(def[0].columns_json) as TableColumn[]) : [],
    rowCount,
  };
}

/** Create (or re-define) a typed platform table. Idempotent — an existing
 *  definition is overwritten; stored rows are left untouched. */
export function createTableSql(sql: SqlLike, ownerId: string, tableName: string, columns: unknown): TableInfo {
  ensureSchemaSql(sql);
  const name = validateTableName(tableName);
  const cols = validateColumns(columns);
  // capture previous indexed columns to clean up removed indexes on re-definition
  const prev = (() => {
    try {
      const r = sql
        .exec("SELECT columns_json FROM data_tables WHERE owner_id = ? AND table_name = ?", ownerId, name)
        .toArray() as Array<{ columns_json: string }>;
      return r.length ? (JSON.parse(r[0].columns_json) as TableColumn[]) : [];
    } catch {
      return [];
    }
  })();
  sql.exec(
    `INSERT INTO data_tables (owner_id, table_name, columns_json) VALUES (?, ?, ?)
     ON CONFLICT(owner_id, table_name) DO UPDATE SET columns_json = excluded.columns_json, updated_at = datetime('now')`,
    ownerId,
    name,
    JSON.stringify(cols),
  );
  // sync indexes: create for newly indexed, drop for un-indexed or removed columns
  const nextByName = new Map(cols.map((c) => [c.name, c]));
  for (const p of prev) {
    if (p.indexed && !nextByName.get(p.name)?.indexed) {
      try {
        sql.exec(`DROP INDEX IF EXISTS "${indexName(name, p.name)}"`);
      } catch {}
    }
  }
  syncColumnIndexes(sql, name, cols);
  const created = getTableSql(sql, ownerId, name);
  if (!created) throw new Error("table create failed");
  return created;
}

/** Drop a table — removes its definition and every stored row, restoring quota. */
export function dropTableSql(sql: SqlLike, ownerId: string, tableName: string): { ok: true; removed: number } {
  ensureSchemaSql(sql);
  const name = validateTableName(tableName);
  // drop per-column indexes for this table (best-effort)
  const prev = (() => {
    try {
      const r = sql
        .exec("SELECT columns_json FROM data_tables WHERE owner_id = ? AND table_name = ?", ownerId, name)
        .toArray() as Array<{ columns_json: string }>;
      return r.length ? (JSON.parse(r[0].columns_json) as TableColumn[]) : [];
    } catch {
      return [];
    }
  })();
  for (const c of prev) {
    if (c.indexed) {
      try {
        sql.exec(`DROP INDEX IF EXISTS "${indexName(name, c.name)}"`);
      } catch {}
    }
  }
  sql.exec("DELETE FROM data_tables WHERE owner_id = ? AND table_name = ?", ownerId, name);
  const rows = sql
    .exec("SELECT record_json FROM data_records WHERE owner_id = ? AND table_name = ?", ownerId, name)
    .toArray() as Array<{ record_json: string }>;
  sql.exec("DELETE FROM data_records WHERE owner_id = ? AND table_name = ?", ownerId, name);
  const freed = rows.reduce((s, r) => s + byteLength(r.record_json), 0);
  addQuota(sql, ownerId, -freed);
  return { ok: true, removed: rows.length };
}

/** Page of rows for the schema browser, newest first. */
export function listRowsSql(
  sql: SqlLike,
  ownerId: string,
  tableName: string,
  limit = 20,
  offset = 0,
): TableRowPage {
  ensureSchemaSql(sql);
  const total = Number(
    (
      sql
        .exec("SELECT COUNT(*) AS c FROM data_records WHERE owner_id = ? AND table_name = ?", ownerId, tableName)
        .toArray()[0] as { c?: number }
    )?.c ?? 0,
  );
  const rows = sql
    .exec(
      "SELECT id, record_json, created_at FROM data_records WHERE owner_id = ? AND table_name = ? ORDER BY id DESC LIMIT ? OFFSET ?",
      ownerId,
      tableName,
      Math.min(Math.max(Math.trunc(limit), 1), 1000),
      Math.max(Math.trunc(offset), 0),
    )
    .toArray() as Array<{ id: number; record_json: string; created_at: string | null }>;
  return {
    total,
    rows: rows.map((r) => ({
      id: String(r.id),
      data: JSON.parse(r.record_json) as Record<string, unknown>,
      createdAt: r.created_at ?? undefined,
    })),
  };
}

/** Delete one row by id; decrements quota by the exact freed byte size. */
export function deleteRowSql(
  sql: SqlLike,
  ownerId: string,
  tableName: string,
  rowId: string | number,
): { affected: number } {
  ensureSchemaSql(sql);
  const id = typeof rowId === "string" ? Number(rowId) : rowId;
  if (!Number.isInteger(id) || id < 0) throw new Error(`Invalid row id: ${rowId}`);
  const found = sql
    .exec("SELECT record_json FROM data_records WHERE owner_id = ? AND table_name = ? AND id = ?", ownerId, tableName, id)
    .toArray() as Array<{ record_json: string }>;
  if (!found.length) return { affected: 0 };
  sql.exec("DELETE FROM data_records WHERE owner_id = ? AND table_name = ? AND id = ?", ownerId, tableName, id);
  addQuota(sql, ownerId, -byteLength(found[0].record_json));
  return { affected: 1 };
}

// ── SQL console (proper SQL, scoped per owner) ───────────────────────────

function stripQuotes(s: string): string {
  const t = s.trim();
  if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"')) || (t.startsWith("`") && t.endsWith("`"))) {
    return t.slice(1, -1).replace(/''/g, "'").replace(/""/g, '"');
  }
  return t;
}

function parseSqlValue(raw: string): unknown {
  const t = raw.trim();
  if (/^NULL$/i.test(t)) return null;
  if (/^TRUE$/i.test(t)) return true;
  if (/^FALSE$/i.test(t)) return false;
  if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) {
    return stripQuotes(t);
  }
  if (t.startsWith("{") || t.startsWith("[")) {
    try {
      return JSON.parse(t);
    } catch {
      return stripQuotes(t);
    }
  }
  const n = Number(t);
  if (!Number.isNaN(n) && t !== "") return n;
  return stripQuotes(t);
}

function sqlTypeToColumnType(t: string): TableColumnType {
  const u = t.toUpperCase();
  if (["TEXT", "VARCHAR", "CHAR", "CLOB"].some((k) => u.includes(k))) return "text";
  if (["INT", "INTEGER", "NUMBER", "REAL", "FLOAT", "DOUBLE", "NUMERIC", "DECIMAL"].some((k) => u.includes(k))) return "number";
  if (["BOOL", "BOOLEAN"].some((k) => u.includes(k))) return "boolean";
  if (["DATETIME", "DATE", "TIMESTAMP", "TIME"].some((k) => u.includes(k))) return "datetime";
  if (["JSON"].some((k) => u.includes(k))) return "json";
  return "text";
}

function splitTopLevel(s: string, sep = ","): string[] {
  const out: string[] = [];
  let cur = "";
  let depth = 0;
  let inS = false;
  let inD = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "'" && !inD) {
      if (s[i + 1] === "'") {
        cur += "''";
        i++;
        continue;
      }
      inS = !inS;
    } else if (ch === '"' && !inS) {
      inD = !inD;
    }
    if (!inS && !inD) {
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      else if (ch === sep && depth === 0) {
        out.push(cur.trim());
        cur = "";
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function parseCreateTableColumns(defs: string): TableColumn[] {
  const parts = splitTopLevel(defs, ",");
  const cols: TableColumn[] = [];
  for (const part of parts) {
    const p = part.trim();
    if (!p) continue;
    // table-level constraints: INDEX(col), UNIQUE(col), PRIMARY KEY(col) — handle as indexed/unique
    const idxM = p.match(/^INDEX\s*\(\s*["`']?(\w+)["`']?\s*\)$/i);
    if (idxM) {
      const c = cols.find((x) => x.name === idxM[1]);
      if (c) c.indexed = true;
      continue;
    }
    const uniqM = p.match(/^UNIQUE\s*\(\s*["`']?(\w+)["`']?\s*\)$/i);
    if (uniqM) {
      const c = cols.find((x) => x.name === uniqM[1]);
      if (c) c.unique = true;
      continue;
    }
    // normal column
    const m = p.match(/^["`']?(\w+)["`']?\s+(\w+)(.*)$/s);
    if (!m) continue;
    const name = m[1];
    const typeRaw = m[2];
    const rest = (m[3] ?? "").toUpperCase();
    const type = sqlTypeToColumnType(typeRaw);
    const primary = /PRIMARY\s+KEY/.test(rest);
    const unique = primary || /UNIQUE/.test(rest);
    const required = primary || /NOT\s+NULL/.test(rest);
    const indexed = /INDEXED/.test(rest) || /\bINDEX\b/.test(rest);
    let def: unknown = undefined;
    const defM = p.match(/DEFAULT\s+(.+)$/i);
    if (defM) {
      let raw = defM[1].trim().replace(/,.*$/, "").trim();
      // strip trailing constraint keywords after default value
      raw = raw.replace(/\s+(PRIMARY|UNIQUE|NOT|INDEXED|INDEX).*/i, "").trim();
      def = parseSqlValue(raw);
    }
    const col: TableColumn = { name, type, required };
    if (primary) col.primary = true;
    if (unique) col.unique = true;
    if (indexed) col.indexed = true;
    if (def !== undefined) col.default = def;
    cols.push(col);
  }
  return cols;
}

function parseWhereToJson(where: string | undefined): string | undefined {
  if (!where) return undefined;
  const w = where.trim();
  if (!w) return undefined;
  if (w.startsWith("{")) return w;
  // simple AND of col = value
  const obj: Record<string, unknown> = {};
  const conds = w.split(/\s+AND\s+/i);
  for (const c of conds) {
    const m = c.trim().match(/^["`']?(\w+)["`']?\s*=\s*(.+)$/);
    if (!m) throw new Error(`Unsupported WHERE condition: ${c} (only col = value AND ... supported)`);
    const k = m[1];
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw new Error(`Invalid filter field: ${k}`);
    obj[k] = parseSqlValue(m[2].trim());
  }
  return JSON.stringify(obj);
}

function parseColumnsList(s: string): string | undefined {
  const t = s.trim();
  if (t === "*") return undefined;
  return t;
}

/** Execute one SQL statement from the console, scoped to `ownerId`. Supports a
 *  small production-grade dialect for logical tables stored as JSON:
 *  CREATE TABLE, DROP TABLE, CREATE INDEX, DROP INDEX, INSERT, SELECT, UPDATE, DELETE.
 *  All operations are owner-scoped and quota-aware; raw sql.exec is never exposed. */
export async function executeSqlConsole(
  sql: SqlLike,
  ownerId: string,
  rawSql: string,
): Promise<{ ok: true; result?: unknown; rows?: unknown[]; columns?: string[] } | { ok: false; error: string }> {
  ensureSchemaSql(sql);
  let s = rawSql.trim();
  if (!s) return { ok: false, error: "Empty SQL" };
  // single statement only
  s = s.replace(/;\s*$/, "").trim();
  if (s.includes(";")) return { ok: false, error: "Only one statement per execution (remove extra ';')" };

  try {
    // CREATE TABLE
    if (/^CREATE\s+TABLE/i.test(s)) {
      const m = s.match(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`']?(\w+)["`']?\s*\((.*)\)\s*$/is);
      if (!m) throw new Error("Invalid CREATE TABLE syntax. Example: CREATE TABLE leads (chat_id TEXT PRIMARY KEY, status TEXT DEFAULT 'open' INDEXED)");
      const table = validateTableName(m[1]);
      const cols = parseCreateTableColumns(m[2]);
      if (!cols.length) throw new Error("CREATE TABLE needs at least one column");
      const info = createTableSql(sql, ownerId, table, cols);
      return { ok: true, result: info };
    }
    // DROP TABLE
    if (/^DROP\s+TABLE/i.test(s)) {
      const m = s.match(/^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?["`']?(\w+)["`']?\s*$/i);
      if (!m) throw new Error("Invalid DROP TABLE syntax. Example: DROP TABLE leads");
      const table = validateTableName(m[1]);
      const res = dropTableSql(sql, ownerId, table);
      return { ok: true, result: res };
    }
    // CREATE INDEX
    if (/^CREATE\s+INDEX/i.test(s)) {
      const m = s.match(/^CREATE\s+INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"?(\w+)"?\s+)?ON\s+["`']?(\w+)["`']?\s*\(\s*["`']?(\w+)["`']?\s*\)/i);
      if (!m) throw new Error("Invalid CREATE INDEX syntax. Example: CREATE INDEX idx_leads_status ON leads(status) or CREATE INDEX ON leads(status)");
      const table = validateTableName(m[2]);
      const col = validateTableName(m[3]);
      const info = getTableSql(sql, ownerId, table);
      if (!info || !info.defined) throw new Error(`Table not found: ${table} (create it first)`);
      const cols = info.columns.map((c) => (c.name === col ? { ...c, indexed: true } : c));
      if (!cols.some((c) => c.name === col)) throw new Error(`Column not found: ${col}`);
      const updated = createTableSql(sql, ownerId, table, cols);
      return { ok: true, result: updated };
    }
    // DROP INDEX
    if (/^DROP\s+INDEX/i.test(s)) {
      // supports DROP INDEX idx_name  or DROP INDEX ON table(col) or DROP INDEX idx_table_col
      const onM = s.match(/^DROP\s+INDEX\s+(?:IF\s+EXISTS\s+)?ON\s+["`']?(\w+)["`']?\s*\(\s*["`']?(\w+)["`']?\s*\)/i);
      if (onM) {
        const table = validateTableName(onM[1]);
        const col = validateTableName(onM[2]);
        const info = getTableSql(sql, ownerId, table);
        if (!info || !info.defined) throw new Error(`Table not found: ${table}`);
        const cols = info.columns.map((c) => (c.name === col ? { ...c, indexed: undefined } : c));
        const updated = createTableSql(sql, ownerId, table, cols.map(({ indexed, ...rest }) => (indexed ? { ...rest, indexed } : rest)));
        // also drop the physical index
        try {
          sql.exec(`DROP INDEX IF EXISTS "${indexName(table, col)}"`);
        } catch {}
        return { ok: true, result: updated };
      }
      const m = s.match(/^DROP\s+INDEX\s+(?:IF\s+EXISTS\s+)?["`']?(\w+)["`']?\s*$/i);
      if (!m) throw new Error("Invalid DROP INDEX syntax. Example: DROP INDEX idx_leads_status or DROP INDEX ON leads(status)");
      const idx = m[1];
      // idx_table_col format
      const parts = idx.replace(/^idx_/, "").split("_");
      if (parts.length >= 2) {
        const col = parts.pop() as string;
        const table = parts.join("_");
        try {
          validateTableName(table);
          validateTableName(col);
          const info = getTableSql(sql, ownerId, table);
          if (info?.defined) {
            const cols = info.columns.map((c) => (c.name === col ? { ...c, indexed: undefined } : c));
            createTableSql(
              sql,
              ownerId,
              table,
              cols.map(({ indexed, ...rest }) => (indexed ? { ...rest, indexed: true } : rest)),
            );
          }
        } catch {}
      }
      try {
        sql.exec(`DROP INDEX IF EXISTS "${idx}"`);
      } catch {}
      return { ok: true, result: { dropped: idx } };
    }
    // SELECT
    if (/^SELECT\s+/i.test(s)) {
      const m = s.match(/^SELECT\s+(.+?)\s+FROM\s+["`']?(\w+)["`']?(?:\s+WHERE\s+(.+?))?(?:\s+LIMIT\s+(\d+))?\s*$/is);
      if (!m) throw new Error("Invalid SELECT syntax. Example: SELECT * FROM leads WHERE status = 'open' LIMIT 50");
      const colsRaw = m[1].trim();
      const table = validateTableName(m[2]);
      const whereRaw = m[3]?.trim();
      const limit = m[4] ? Number(m[4]) : 50;
      const where = parseWhereToJson(whereRaw);
      const columns = parseColumnsList(colsRaw);
      const res = await platformQuerySql(sql, { ownerId, tableName: table, where, columns, limit });
      return { ok: true, rows: res.rows as unknown[], columns: columns ? columns.split(",").map((c) => c.trim()) : undefined };
    }
    // INSERT
    if (/^INSERT\s+INTO/i.test(s)) {
      const m = s.match(/^INSERT\s+INTO\s+["`']?(\w+)["`']?\s*(?:\(\s*([^)]+)\s*\))?\s*VALUES\s*\(\s*(.*)\s*\)\s*$/is);
      if (!m) throw new Error("Invalid INSERT syntax. Example: INSERT INTO leads (chat_id, status) VALUES ('tg:1', 'open') or INSERT INTO leads VALUES ('{\"chat_id\":\"tg:1\"}')");
      const table = validateTableName(m[1]);
      const colsPart = m[2]?.trim();
      const valsPart = m[3].trim();
      let values: Record<string, unknown>;
      if (colsPart) {
        const cols = splitTopLevel(colsPart, ",").map((c) => validateTableName(stripQuotes(c.trim())));
        const vals = splitTopLevel(valsPart, ",");
        if (cols.length !== vals.length) throw new Error(`Column count (${cols.length}) != value count (${vals.length})`);
        values = {};
        for (let i = 0; i < cols.length; i++) values[cols[i]] = parseSqlValue(vals[i]);
      } else {
        // single JSON value form: VALUES ('{...}')
        const v = parseSqlValue(valsPart);
        if (v && typeof v === "object" && !Array.isArray(v)) values = v as Record<string, unknown>;
        else throw new Error("INSERT without column list expects a single JSON object value, e.g. VALUES ('{\"chat_id\":\"tg:1\"}')");
      }
      const res = await platformStoreSql(sql, { ownerId, tableName: table, operation: "insert", values });
      return { ok: true, result: res };
    }
    // UPDATE
    if (/^UPDATE\s+/i.test(s)) {
      const m = s.match(/^UPDATE\s+["`']?(\w+)["`']?\s+SET\s+(.+?)(?:\s+WHERE\s+(.+?))?\s*$/is);
      if (!m) throw new Error("Invalid UPDATE syntax. Example: UPDATE leads SET status = 'closed' WHERE chat_id = 'tg:1'");
      const table = validateTableName(m[1]);
      const setRaw = m[2].trim();
      const whereRaw = m[3]?.trim();
      const values: Record<string, unknown> = {};
      for (const pair of splitTopLevel(setRaw, ",")) {
        const pm = pair.trim().match(/^["`']?(\w+)["`']?\s*=\s*(.+)$/);
        if (!pm) throw new Error(`Invalid SET clause: ${pair}`);
        values[validateTableName(pm[1])] = parseSqlValue(pm[2].trim());
      }
      const where = parseWhereToJson(whereRaw);
      const res = await platformStoreSql(sql, { ownerId, tableName: table, operation: "update", where, values });
      return { ok: true, result: res };
    }
    // DELETE
    if (/^DELETE\s+FROM/i.test(s)) {
      const m = s.match(/^DELETE\s+FROM\s+["`']?(\w+)["`']?(?:\s+WHERE\s+(.+?))?\s*$/is);
      if (!m) throw new Error("Invalid DELETE syntax. Example: DELETE FROM leads WHERE chat_id = 'tg:1'");
      const table = validateTableName(m[1]);
      const whereRaw = m[2]?.trim();
      if (!whereRaw) throw new Error("DELETE requires a WHERE clause (use id or field = value) for safety");
      const where = parseWhereToJson(whereRaw);
      const res = await platformStoreSql(sql, { ownerId, tableName: table, operation: "delete", where });
      return { ok: true, result: res };
    }

    return { ok: false, error: "Unsupported SQL. Supported: CREATE TABLE, DROP TABLE, CREATE INDEX, DROP INDEX, SELECT, INSERT, UPDATE, DELETE" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
