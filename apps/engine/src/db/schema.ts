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
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [index("idx_journals_instance").on(t.instanceId, t.createdAt)],
);

export type Journal = typeof journals.$inferSelect;
export type NewJournal = typeof journals.$inferInsert;
