/**
 * Engine-owned D1 tables, defined once in TS. Drizzle Kit generates the
 * migration `.sql` from this file (`drizzle-kit generate`); the CD pipeline
 * applies them with `wrangler d1 migrations apply`.
 *
 * `journals`: per-node run history for the "runs / debugging" surface.
 * Future engine-owned tables (agent memory / conversation records) are added
 * here and colocated migrations generated.
 */
import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

export const journals = sqliteTable(
  "journals",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    instanceId: text("instance_id").notNull(),
    nodeId: text("node_id").notNull(),
    success: integer("success").notNull().default(0),
    error: text("error"),
    outputJson: text("output_json").notNull().default("{}"),
    /** "running" (node started) | "success" | "error" (node completed). */
    status: text("status").notNull().default("success"),
    /** When the node began executing (distinct from createdAt = completion). */
    startedAt: text("started_at"),
    /** Edge (source→target) that carried execution into this node; null for entry nodes. */
    fromEdge: text("from_edge"),
    /** Turn number: 0 = initial run, 1..n = each event resume. */
    turn: integer("turn").notNull().default(0),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [index("idx_journals_instance").on(t.instanceId, t.createdAt)],
);

export type Journal = typeof journals.$inferSelect;
export type NewJournal = typeof journals.$inferInsert;

/**
 * `runs` — one row per finished run: the queryable spine for the user-facing
 * Runs surface (docs/observability-v1.md Phase 2). Written fire-and-forget at
 * `run.finished`; node-level detail stays in `journals`. `owner_id` rides along
 * so the API can force-filter tenant reads at the engine, no cross-D1 join.
 */
export const runs = sqliteTable(
  "runs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    instanceId: text("instance_id").notNull(),
    agentId: text("agent_id"),
    ownerId: text("owner_id"),
    /** "success" | "error" */
    status: text("status").notNull().default("success"),
    error: text("error"),
    failedNode: text("failed_node"),
    /** Failed attempts that were retried during the run (sum across nodes). */
    retries: integer("retries").notNull().default(0),
    turn: integer("turn").notNull().default(0),
    durationMs: integer("duration_ms").notNull().default(0),
    startedAt: text("started_at").notNull(),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [
    index("idx_runs_instance").on(t.instanceId, t.createdAt),
    index("idx_runs_agent").on(t.agentId, t.createdAt),
    index("idx_runs_owner").on(t.ownerId, t.createdAt),
  ],
);

export type RunRow = typeof runs.$inferSelect;
export type NewRunRow = typeof runs.$inferInsert;

/**
 * `data_records` — the managed (platform) `DataAdapter` store (spec §3.4 / §5.7).
 * A single physical table holds every user's logical "tables"; isolation is by
 * `owner_id` + `table_name` (logical name from the block's `table` field). All
 * queries are parameterized; no raw SQL is ever run in platform mode.
 */
export const dataRecords = sqliteTable(
  "data_records",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    ownerId: text("owner_id").notNull(),
    tableName: text("table_name").notNull(),
    recordJson: text("record_json").notNull(),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [index("idx_data_owner_table").on(t.ownerId, t.tableName)],
);

/** Per-owner byte accounting for the platform `DataAdapter` quota. */
export const dataQuota = sqliteTable(
  "data_quota",
  {
    ownerId: text("owner_id").primaryKey(),
    bytesUsed: integer("bytes_used").notNull().default(0),
  },
);

export type DataRecord = typeof dataRecords.$inferSelect;
export type NewDataRecord = typeof dataRecords.$inferInsert;

/**
 * `db_events` — the database activity trail behind the rail's Database card.
 * One row per platform-DB action (query / sql / create / drop / insert /
 * delete), written fire-and-forget by the engine's `/internal/database/*`
 * bridge — observability must never block a database operation. Reads are
 * owner-filtered at the engine (no cross-D1 join).
 */
export const dbEvents = sqliteTable(
  "db_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    ownerId: text("owner_id"),
    /** Connection scope: "platform" (built-in) or a platform connection id. */
    connection: text("connection").notNull().default("platform"),
    /** query | sql | create_table | drop_table | insert_row | delete_row */
    action: text("action").notNull(),
    tableName: text("table_name"),
    ok: integer("ok").notNull().default(1),
    error: text("error"),
    at: text("at").notNull(),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [index("idx_db_events_owner").on(t.ownerId, t.at)],
);

export type DbEventRow = typeof dbEvents.$inferSelect;
export type NewDbEventRow = typeof dbEvents.$inferInsert;
