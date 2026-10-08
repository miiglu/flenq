/**
 * Managed (platform) + BYOD `DataAdapter` — backs the `data_store` block
 * (spec §3.4 / §5.7). The engine's `DataAdapter` interface lives in
 * `@flenq/engine`; this is the production implementation wired in `workflow.ts`.
 *
 * Modes:
 *  - `platform` (managed, default): D1 `data_records` table in this Worker's
 *    own DB. Isolation is logical (`owner_id` + `table_name`); all queries are
 *    parameterized; **no raw SQL** is ever executed. Per-owner quota enforced.
 *  - `rest` / `postgres` / `mysql` (BYOD): connect **directly** to the user's own
 *    database/service using credentials from the `SecretsResolver` (no Hyperdrive
 *    needed — Hyperdrive is only an optional platform-side pooling optimization).
 */
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import { and, eq, sql, type SQL } from "drizzle-orm";
import type { D1Database, Fetcher } from "@cloudflare/workers-types";
import { createLogger } from "@flenq/shared";
import type { DataAdapter } from "@flenq/engine";
import type { DataStoreBinding } from "../env";

/** Minimal shape we use from a mysql2 promise connection. */
type MySqlConn = {
  execute(sql: string, params: unknown[]): Promise<[unknown, unknown]>;
  end(): Promise<void>;
};
import * as schema from "../db/schema";
import { dataRecords, dataQuota } from "../db/schema";

/** 10 GB per platform database — product limit, enforced in the DataStore DO. */
const DEFAULT_QUOTA_BYTES = 10 * 1024 * 1024 * 1024;

export const resolversLog = createLogger({ service: "engine" });

/** Failure from the API secret bridge. Carries the HTTP status + body so callers
 *  can distinguish permanent (4xx) from transient (5xx/network) failures. */
export class ResolverError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: string,
  ) {
    super(message);
    this.name = "ResolverError";
  }
}

export interface ConnectionSecret {
  type: string;
  config?: Record<string, unknown>;
  credentials?: Record<string, unknown>;
}

/** Resolves a connection id -> its type + credentials at run time (spec §3.4). */
export type SecretsResolver = (connectionId: string, ownerId?: string) => Promise<ConnectionSecret | null>;

export interface DataAdapterOptions {
  /** Per-owner Durable Object for platform (managed) storage. Takes precedence
   *  over `db` when present (storage architecture §7.10). */
  dataStore?: DataStoreBinding;
  /** Legacy managed-D1 path; used when `dataStore` is absent (local dev). */
  db?: D1Database;
  secretsResolver?: SecretsResolver;
  quotaBytes?: number;
}

export function dataAdapter(opts: DataAdapterOptions): DataAdapter {
  const quota = opts.quotaBytes ?? DEFAULT_QUOTA_BYTES;
  const orm = opts.db ? drizzle(opts.db, { schema }) : null;

  return {
    async store(p) {
      if (p.connection && p.connection !== "platform") {
        // Check if this is a platform connection by ID (dedicated DB) — resolve type first
        if (opts.secretsResolver) {
          try {
            const sec = await opts.secretsResolver(p.connection, p.ownerId);
            if (sec?.type === "platform") {
              if (opts.dataStore) return dataStoreStore(opts.dataStore, p, quota);
              if (!orm) throw new Error("DataAdapter requires `dataStore` (or `db` for legacy platform mode)");
              return platformStore(orm, quota, p);
            }
          } catch {}
        }
        return byodStore(p, opts.secretsResolver);
      }
      if (opts.dataStore) return dataStoreStore(opts.dataStore, p, quota);
      if (!orm) throw new Error("DataAdapter requires `dataStore` (or `db` for legacy platform mode)");
      return platformStore(orm, quota, p);
    },
    async query(p) {
      if (p.connection && p.connection !== "platform") {
        if (opts.secretsResolver) {
          try {
            const sec = await opts.secretsResolver(p.connection, p.ownerId);
            if (sec?.type === "platform") {
              if (p.sql) throw new Error("Raw SQL is not supported in platform mode; use a BYOD (rest) connection for arbitrary SQL.");
              if (opts.dataStore) return dataStoreQuery(opts.dataStore, p);
              if (!orm) throw new Error("DataAdapter requires `dataStore` (or `db` for legacy platform mode)");
              return platformQuery(orm, p);
            }
          } catch {}
        }
        return byodQuery(p, opts.secretsResolver);
      }
      if (p.sql) throw new Error("Raw SQL is not supported in platform mode; use a BYOD (rest) connection for arbitrary SQL.");
      if (opts.dataStore) return dataStoreQuery(opts.dataStore, p);
      if (!orm) throw new Error("DataAdapter requires `dataStore` (or `db` for legacy platform mode)");
      return platformQuery(orm, p);
    },
  };
}

// --- platform (managed DO-SQLite) ------------------------------------------

function dataStoreStore(
  binding: DataStoreBinding,
  p: Parameters<DataAdapter["store"]>[0],
  quota: number,
): Promise<{ id?: string; affected?: number }> {
  const ownerId = scopeOf(p.ownerId, p.sessionId);
  const databaseId = p.connection && p.connection !== "platform" ? p.connection : undefined;
  const scopeKey = databaseId ? `${ownerId}:${databaseId}` : ownerId;
  const stub = binding.get(binding.idFromName(scopeKey));
  return stub.store({
    ownerId,
    databaseId,
    tableName: p.table ?? "default",
    operation: p.operation,
    values: p.values,
    where: p.where,
    quotaBytes: quota,
  });
}

function dataStoreQuery(
  binding: DataStoreBinding,
  p: Parameters<DataAdapter["query"]>[0],
): Promise<{ rows: unknown[] }> {
  const ownerId = scopeOf(p.ownerId, p.sessionId);
  const databaseId = p.connection && p.connection !== "platform" ? p.connection : undefined;
  const scopeKey = databaseId ? `${ownerId}:${databaseId}` : ownerId;
  const stub = binding.get(binding.idFromName(scopeKey));
  return stub.query({
    ownerId,
    databaseId,
    tableName: p.table ?? "default",
    where: p.where,
    limit: p.limit,
    columns: p.columns,
  });
}

/** Default resolver: reads shared D1 `connections` + `secrets` tables directly.
 *  Requires the engine's `DB` to be the same D1 the API writes (shared
 *  multi-tenant store, see spec §3.4). Secret `value` is read in-process — never
 *  exposed over HTTP. */
export function d1SecretsResolver(db: D1Database): SecretsResolver {
  return async (connectionId) => {
    const conn = await db
      .prepare("SELECT type, config FROM connections WHERE id = ?")
      .bind(connectionId)
      .first<{ type: string; config: unknown }>();
    if (!conn) return null;
    const secret = await db
      .prepare("SELECT value FROM secrets WHERE connection_id = ? LIMIT 1")
      .bind(connectionId)
      .first<{ value: unknown }>();
    const credentials =
      secret && secret.value && typeof secret.value === "object"
        ? (secret.value as Record<string, unknown>)
        : typeof secret?.value === "string"
          ? { token: secret.value }
          : {};
    return { type: conn.type, config: conn.config as Record<string, unknown> | undefined, credentials };
  };
}

/**
 * Runtime connection-resolver bridge. The engine's own `DB` is a *different*
 * D1 than the API's (where `connections`/`secrets` live), so a direct D1 read
 * can't see user-created BYOD connections. Instead we call the API's internal
 * endpoint over the `API` service binding, which returns `{ type, config,
 * credentials }`. Falls back to the in-process D1 resolver when no `API` binding
 * is present (e.g. local dev against a shared D1).
 */
export function apiSecretsResolver(
  env: { API?: Fetcher; INTERNAL_TOKEN?: string },
  fallbackDb?: D1Database,
  defaultOwnerId?: string,
): SecretsResolver {
  return async (connectionId, ownerId) => {
    const scoped = ownerId ?? defaultOwnerId;
    if (env.API) {
      const headers: Record<string, string> = {};
      if (scoped) headers["x-owner-id"] = scoped;
      if (env.INTERNAL_TOKEN) headers["x-flenq-internal-token"] = env.INTERNAL_TOKEN;
      const res = await env.API.fetch(
        `https://api/internal/connections/${encodeURIComponent(connectionId)}`,
        { headers },
      );
      if (res.status === 404) return null;
      if (!res.ok) {
        const body = await safeText(res);
        resolversLog.warn("connection.resolve.failed", undefined, {
          connection: connectionId,
          ownerId: scoped,
          status: res.status,
          hasToken: Boolean(env.INTERNAL_TOKEN),
          body: body ?? null,
        });
        throw new ResolverError(`connection resolve failed: ${res.status}`, res.status, body);
      }
      resolversLog.debug("connection.resolve.ok", undefined, { connection: connectionId, status: res.status });
      return (await res.json()) as ConnectionSecret;
    }
    resolversLog.debug("connection.resolve.local", undefined, { connection: connectionId });
    return fallbackDb ? d1SecretsResolver(fallbackDb)(connectionId, scoped) : null;
  };
}

async function safeText(res: { text(): Promise<string> }): Promise<string | undefined> {
  try {
    return await res.text();
  } catch {
    return undefined;
  }
}

// --- platform (managed D1) -------------------------------------------------

function scopeOf(ownerId?: string, sessionId?: string): string {
  return ownerId ?? sessionId ?? "default";
}

function byteLength(s: string): number {
  return new TextEncoder().encode(s).byteLength;
}

function safeKey(k: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw new Error(`Invalid filter field: ${k}`);
  return k;
}

/** Build a parameterized WHERE from `owner_id` + `table_name` + a safe filter.
 *  `where` is either a record id (number) or a JSON object of equality filters;
 *  each value is a bound parameter, and field names are allow-listed. */
function platformWhere(where: string | undefined, ownerId: string, tableName: string): SQL {
  const base: SQL[] = [eq(dataRecords.ownerId, ownerId), eq(dataRecords.tableName, tableName)];
  if (where) {
    if (/^\d+$/.test(where.trim())) {
      base.push(eq(dataRecords.id, Number(where.trim())));
    } else {
      let obj: Record<string, unknown>;
      try {
        obj = JSON.parse(where);
      } catch {
        throw new Error("`where` must be a JSON object of equality filters (e.g. {\"status\":\"open\"}) or a record id in platform mode");
      }
      if (typeof obj !== "object" || Array.isArray(obj)) throw new Error("`where` must be an object");
      for (const [k, v] of Object.entries(obj)) {
        if (k === "id") {
          base.push(eq(dataRecords.id, Number(v)));
        } else {
          const sk = safeKey(k);
          base.push(sql`json_extract(${dataRecords.recordJson}, ${sql.raw(`'$.${sk}'`)}) = ${v}`);
        }
      }
    }
  }
  return and(...base) as SQL;
}

async function currentBytes(orm: DrizzleD1Database<typeof schema>, ownerId: string): Promise<number> {
  const row = await orm.select({ b: dataQuota.bytesUsed }).from(dataQuota).where(eq(dataQuota.ownerId, ownerId));
  return row[0]?.b ?? 0;
}

async function setBytes(orm: DrizzleD1Database<typeof schema>, ownerId: string, bytes: number): Promise<void> {
  await orm
    .insert(dataQuota)
    .values({ ownerId, bytesUsed: bytes })
    .onConflictDoUpdate({ target: dataQuota.ownerId, set: { bytesUsed: bytes } });
}

async function enforceQuota(
  orm: DrizzleD1Database<typeof schema>,
  cap: number,
  ownerId: string,
  addBytes: number,
): Promise<void> {
  const used = await currentBytes(orm, ownerId);
  if (used + addBytes > cap) {
    throw new Error(`Platform data quota exceeded for ${ownerId}: ${used + addBytes} > ${cap} bytes`);
  }
}

async function platformStore(
  orm: DrizzleD1Database<typeof schema>,
  quota: number,
  p: Parameters<DataAdapter["store"]>[0],
): Promise<{ id?: string; affected?: number }> {
  const ownerId = scopeOf(p.ownerId, p.sessionId);
  const tableName = p.table ?? "default";
  const json = JSON.stringify(p.values ?? {});
  const size = byteLength(json);

  if (p.operation === "insert") {
    await enforceQuota(orm, quota, ownerId, size);
    const [row] = await orm
      .insert(dataRecords)
      .values({ ownerId, tableName, recordJson: json })
      .returning({ id: dataRecords.id });
    await setBytes(orm, ownerId, (await currentBytes(orm, ownerId)) + size);
    return { id: row ? String(row.id) : undefined, affected: 1 };
  }

  const cond = platformWhere(p.where, ownerId, tableName);
  const existing = await orm
    .select({ id: dataRecords.id, recordJson: dataRecords.recordJson })
    .from(dataRecords)
    .where(cond)
    .limit(1);
  if (!existing.length) return { affected: 0 };

  if (p.operation === "delete") {
    await orm.delete(dataRecords).where(eq(dataRecords.id, existing[0].id));
    await setBytes(orm, ownerId, Math.max(0, (await currentBytes(orm, ownerId)) - byteLength(existing[0].recordJson)));
    return { affected: 1 };
  }

  // update: merge values into the stored JSON, re-check quota on the delta.
  const prev = JSON.parse(existing[0].recordJson as string);
  const merged = JSON.stringify({ ...prev, ...(p.values as Record<string, unknown>) });
  const newSize = byteLength(merged);
  await enforceQuota(orm, quota, ownerId, newSize - byteLength(existing[0].recordJson));
  await orm
    .update(dataRecords)
    .set({ recordJson: merged, updatedAt: sql`(datetime('now'))` })
    .where(eq(dataRecords.id, existing[0].id));
  await setBytes(orm, ownerId, (await currentBytes(orm, ownerId)) + (newSize - byteLength(existing[0].recordJson)));
  return { affected: 1 };
}

async function platformQuery(
  orm: DrizzleD1Database<typeof schema>,
  p: Parameters<DataAdapter["query"]>[0],
): Promise<{ rows: unknown[] }> {
  if (p.sql) throw new Error("Raw SQL is not supported in platform mode; use a BYOD (rest) connection for arbitrary SQL.");
  const ownerId = scopeOf(p.ownerId, p.sessionId);
  const tableName = p.table ?? "default";
  const cond = platformWhere(p.where, ownerId, tableName);
  const rows = await orm
    .select({ recordJson: dataRecords.recordJson })
    .from(dataRecords)
    .where(cond)
    .limit(p.limit ?? 50);
  const parsed = rows.map((r) => JSON.parse(r.recordJson as string));
  if (p.columns) {
    const cols = String(p.columns).split(",").map((c) => c.trim()).filter(Boolean);
    return { rows: parsed.map((row) => Object.fromEntries(cols.map((c) => [c, (row as Record<string, unknown>)[c]]))) };
  }
  return { rows: parsed };
}

// --- BYOD (rest / postgres / mysql) — direct connection -------------------

type Dialect = "postgres" | "mysql";

/** Pull a connection target from a resolved secret (url OR host/port/creds). */
function targetOf(secret: ConnectionSecret): {
  dialect: Dialect;
  url?: string;
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  database?: string;
} {
  const dialect: Dialect = secret.type === "mysql" ? "mysql" : "postgres";
  const url = (secret.config?.url as string) ?? (secret.credentials?.url as string);
  const host = (secret.config?.host as string) ?? (secret.credentials?.host as string);
  const port = (secret.config?.port as number) ?? (dialect === "mysql" ? 3306 : 5432);
  const user = (secret.config?.user as string) ?? (secret.credentials?.user as string);
  const password = (secret.credentials?.password as string) ?? (secret.config?.password as string);
  const database = (secret.config?.database as string) ?? (secret.credentials?.database as string);
  return { dialect, url, host, port, user, password, database };
}

function pgConnString(t: ReturnType<typeof targetOf>): string {
  if (t.url) return t.url;
  if (!t.host) throw new Error("postgres connection missing host or url");
  const auth = t.user ? `${encodeURIComponent(t.user)}:${encodeURIComponent(t.password ?? "")}@` : "";
  return `postgres://${auth}${t.host}:${t.port ?? 5432}/${t.database ?? ""}`;
}

/** Allow-list a SQL identifier (table/column) to prevent injection. */
function ident(s: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(s)) throw new Error(`Invalid identifier: ${s}`);
  return `"${s}"`;
}

/** Build a parameterized WHERE from a JSON equality object or a record id. */
function whereClause(dialect: Dialect, where: string | undefined, start: number): { clause: string; params: unknown[] } {
  if (!where) return { clause: "", params: [] };
  if (/^\d+$/.test(where.trim())) {
    const ph = dialect === "postgres" ? `$${start}` : "?";
    return { clause: ` WHERE "id" = ${ph}`, params: [Number(where.trim())] };
  }
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(where);
  } catch {
    throw new Error("`where` must be a JSON object of equality filters or a record id");
  }
  if (typeof obj !== "object" || Array.isArray(obj)) throw new Error("`where` must be an object");
  const parts: string[] = [];
  const params: unknown[] = [];
  let i = start;
  for (const [k, v] of Object.entries(obj)) {
    const ph = dialect === "postgres" ? `$${i}` : "?";
    parts.push(`${ident(k)} = ${ph}`);
    params.push(v);
    i++;
  }
  return { clause: parts.length ? ` WHERE ${parts.join(" AND ")}` : "", params };
}

/**
 * Build a parameterized SQL string for the non-raw-SQL path. Identifiers are
 * allow-listed; all values are bound parameters (no string concatenation).
 */
function buildSql(
  dialect: Dialect,
  p: { operation: string; table?: string; values?: unknown; where?: string; limit?: number; sql?: string },
): { text: string; params: unknown[] } {
  if (p.sql) {
    const params = Array.isArray(p.values)
      ? p.values
      : p.values && typeof p.values === "object"
        ? Object.values(p.values as Record<string, unknown>)
        : [];
    return { text: p.sql, params };
  }
  const table = ident(p.table ?? "default");
  if (p.operation === "insert") {
    const vals = (p.values ?? {}) as Record<string, unknown>;
    const cols = Object.keys(vals);
    if (!cols.length) throw new Error("insert requires values");
    const ph = (i: number) => (dialect === "postgres" ? `$${i}` : "?");
    const placeholders = cols.map((_, i) => ph(i + 1));
    const returning = dialect === "postgres" ? " RETURNING id" : "";
    return {
      text: `INSERT INTO ${table} (${cols.map(ident).join(", ")}) VALUES (${placeholders.join(", ")})${returning}`,
      params: cols.map((c) => vals[c]),
    };
  }
  if (p.operation === "select" || p.operation === "query") {
    const { clause, params } = whereClause(dialect, p.where, 1);
    return { text: `SELECT * FROM ${table}${clause} LIMIT ${Math.min(p.limit ?? 50, 1000)}`, params };
  }
  if (p.operation === "update") {
    const vals = (p.values ?? {}) as Record<string, unknown>;
    const cols = Object.keys(vals);
    let i = 1;
    const ph = () => (dialect === "postgres" ? `$${i++}` : "?");
    const sets = cols.map((c) => `${ident(c)} = ${ph()}`);
    const params = cols.map((c) => vals[c]);
    const { clause, params: wp } = whereClause(dialect, p.where, i);
    return { text: `UPDATE ${table} SET ${sets.join(", ")}${clause}`, params: [...params, ...wp] };
  }
  const { clause, params } = whereClause(dialect, p.where, 1);
  return { text: `DELETE FROM ${table}${clause}`, params };
}

async function byodStore(
  p: Parameters<DataAdapter["store"]>[0],
  resolver?: SecretsResolver,
): Promise<{ id?: string; affected?: number }> {
  if (!resolver) throw new Error("BYOD connections require a SecretsResolver");
  const secret = await resolver(p.connection as string, p.ownerId);
  if (!secret) throw new Error(`Connection not found: ${p.connection}`);
  if (secret.type === "platform") throw new Error(`Platform connection ${p.connection} should use platform storage — check DataAdapter routing`);
  if (secret.type === "rest") return restStore(p, secret);

  const t = targetOf(secret);
  const { text, params } = buildSql(t.dialect, p);
  if (t.dialect === "postgres") {
    // Code-split the SQL driver: evaluated only on first BYOD postgres use,
    // never at Worker startup.
    const { default: postgres } = await import("postgres");
    const sql = postgres(pgConnString(t), { max: 1, idle_timeout: 1, connect_timeout: 5 });
    try {
      const rows = (await sql.unsafe(text, params as never[])) as Array<{ id?: unknown }>;
      if (p.operation === "insert") return { id: rows[0]?.id != null ? String(rows[0].id) : undefined, affected: rows.length };
      return { affected: rows.length };
    } finally {
      await sql.end();
    }
  }
  const { default: mysql } = await import("mysql2/promise");
  const conn = await mysql.createConnection({
    host: t.host,
    port: t.port,
    user: t.user,
    password: t.password,
    database: t.database,
    ssl: { rejectUnauthorized: true },
  }) as unknown as MySqlConn;
  try {
    const [res] = (await conn.execute(text, params as never[])) as [{ insertId?: number; affectedRows?: number }, unknown];
    if (p.operation === "insert") return { id: res.insertId != null ? String(res.insertId) : undefined, affected: res.affectedRows };
    return { affected: res.affectedRows };
  } finally {
    await conn.end();
  }
}

async function byodQuery(
  p: Parameters<DataAdapter["query"]>[0],
  resolver?: SecretsResolver,
): Promise<{ rows: unknown[] }> {
  if (!resolver) throw new Error("BYOD connections require a SecretsResolver");
  const secret = await resolver(p.connection as string, p.ownerId);
  if (!secret) throw new Error(`Connection not found: ${p.connection}`);
  if (secret.type === "platform") throw new Error(`Platform connection ${p.connection} should use platform storage — check DataAdapter routing`);
  if (secret.type === "rest") return restQuery(p, secret);

  const t = targetOf(secret);
  const { text, params } = buildSql(t.dialect, { ...p, operation: "select" });
  if (t.dialect === "postgres") {
    const { default: postgres } = await import("postgres");
    const sql = postgres(pgConnString(t), { max: 1, idle_timeout: 1, connect_timeout: 5 });
    try {
      const rows = (await sql.unsafe(text, params as never[])) as unknown[];
      return { rows };
    } finally {
      await sql.end();
    }
  }
  const { default: mysql } = await import("mysql2/promise");
  const conn = await mysql.createConnection({
    host: t.host,
    port: t.port,
    user: t.user,
    password: t.password,
    database: t.database,
    ssl: { rejectUnauthorized: true },
  }) as unknown as MySqlConn;
  try {
    const [rows] = (await conn.execute(text, params as never[])) as [unknown[], unknown];
    return { rows: rows as unknown[] };
  } finally {
    await conn.end();
  }
}

// --- rest (generic JSON API) ----------------------------------------------

async function restStore(
  p: Parameters<DataAdapter["store"]>[0],
  secret: ConnectionSecret,
): Promise<{ id?: string; affected?: number }> {
  const url = String(secret.config?.url ?? "");
  if (!url) throw new Error("rest connection missing config.url");
  const method = p.operation === "insert" ? "POST" : p.operation === "update" ? "PUT" : "DELETE";
  const headers: Record<string, string> = { "content-type": "application/json", ...(secret.credentials as Record<string, string>) };
  const res = await fetch(url, { method, headers, body: p.values ? JSON.stringify(p.values) : undefined });
  if (!res.ok) throw new Error(`rest store failed: ${res.status}`);
  return { id: res.headers.get("x-id") ?? undefined, affected: 1 };
}

async function restQuery(
  _p: Parameters<DataAdapter["query"]>[0],
  secret: ConnectionSecret,
): Promise<{ rows: unknown[] }> {
  const url = String(secret.config?.url ?? "");
  if (!url) throw new Error("rest connection missing config.url");
  const headers: Record<string, string> = { ...(secret.credentials as Record<string, string>) };
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`rest query failed: ${res.status}`);
  const body = (await res.json()) as { rows?: unknown[] };
  return { rows: body.rows ?? [] };
}
