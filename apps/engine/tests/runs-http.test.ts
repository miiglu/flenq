import { describe, it, expect, beforeEach } from "vitest";
import { DatabaseSync } from "node:sqlite";
import type { D1Database } from "@cloudflare/workers-types";
import { handleFetch } from "../src/handlers";
import type { Env } from "../src/env";

/**
 * Real SQLite (node:sqlite) behind the minimal D1 surface drizzle's D1 driver
 * touches (prepare → bind → all/raw/run). Backs HTTP-level tests for the
 * `/internal/runs` scoping without a wrangler instance.
 */
function fakeD1(): D1Database {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE runs (
      id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
      instance_id text NOT NULL,
      agent_id text,
      owner_id text,
      status text DEFAULT 'success' NOT NULL,
      error text,
      failed_node text,
      retries integer DEFAULT 0 NOT NULL,
      turn integer DEFAULT 0 NOT NULL,
      duration_ms integer DEFAULT 0 NOT NULL,
      started_at text NOT NULL,
      created_at text DEFAULT (datetime('now')) NOT NULL
    );
  `);
  const wrap = (query: string) => ({
    bind(...params: unknown[]) {
      return {
        async all() {
          return { results: db.prepare(query).all(...(params as never[])), success: true };
        },
        async raw() {
          // drizzle's D1 driver maps rows positionally — arrays, not objects.
          return db.prepare(query).all(...(params as never[])).map((row) => Object.values(row));
        },
        async run() {
          db.prepare(query).run(...(params as never[]));
          return { success: true, meta: {} };
        },
      };
    },
    async all() {
      return { results: db.prepare(query).all(), success: true };
    },
    async raw() {
      return db.prepare(query).all().map((row) => Object.values(row));
    },
    async run() {
      db.prepare(query).run();
      return { success: true, meta: {} };
    },
  });
  return { prepare: (query: string) => wrap(query), exec: (ddl: string) => db.exec(ddl) } as unknown as D1Database;
}

function envWith(d1: D1Database): Env {
  return { DB: d1, INTERNAL_TOKEN: "tok", FLENQ_ENV: "development" } as unknown as Env;
}

async function getRuns(env: Env, query: string): Promise<Array<{ instanceId: string; ownerId: string | null; agentId: string | null }>> {
  const res = await handleFetch(
    new Request(`http://engine/internal/runs${query}`, { headers: { "x-flenq-internal-token": "tok" } }),
    env,
  );
  expect(res.status).toBe(200);
  return (await res.json()) as Array<{ instanceId: string; ownerId: string | null; agentId: string | null }>;
}

describe("GET /internal/runs (tenant + instance allowlist scoping)", () => {
  let d1: D1Database;
  let env: Env;

  beforeEach(() => {
    d1 = fakeD1();
    env = envWith(d1);
    const stmt = d1.prepare(
      "INSERT INTO runs (id, instance_id, agent_id, owner_id, status, started_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    // 1: current-row (owner + agent stamped).
    stmt.bind(1, "flow-a1", "a1", "u1", "success", "2026-10-08T00:00:00.000Z", "2026-10-08 00:00:00").run();
    // 2: legacy resumed turn — owner/agent NULL, proven by the allowlist.
    stmt.bind(2, "inst-legacy", null, null, "error", "2026-10-08T00:01:00.000Z", "2026-10-08 00:01:00").run();
    // 3: another tenant.
    stmt.bind(3, "inst-other", "a2", "u2", "success", "2026-10-08T00:02:00.000Z", "2026-10-08 00:02:00").run();
  });

  it("matches owner rows plus NULL-owner rows proven by the instance allowlist", async () => {
    const rows = await getRuns(env, "?owner_id=u1&instance_ids=inst-legacy");
    expect(rows.map((r) => r.instanceId).sort()).toEqual(["flow-a1", "inst-legacy"]);
  });

  it("keeps the owner filter strict when no allowlist is sent", async () => {
    const rows = await getRuns(env, "?owner_id=u1");
    expect(rows.map((r) => r.instanceId)).toEqual(["flow-a1"]);
  });

  it("agent-scoped queries include NULL-agent rows of that flow's instances", async () => {
    const rows = await getRuns(env, "?agent_id=a1&instance_ids=inst-legacy");
    expect(rows.map((r) => r.instanceId).sort()).toEqual(["flow-a1", "inst-legacy"]);
  });

  it("another tenant's rows never leak through the allowlist", async () => {
    const rows = await getRuns(env, "?owner_id=u1&instance_ids=inst-legacy,inst-other");
    expect(rows.map((r) => r.instanceId).sort()).toEqual(["flow-a1", "inst-legacy"]);
  });

  it("admins (no owner, no allowlist) see every row", async () => {
    const rows = await getRuns(env, "");
    expect(rows).toHaveLength(3);
  });

  it("rejects a missing or wrong internal token", async () => {
    const res = await handleFetch(new Request("http://engine/internal/runs"), env);
    expect(res.status).toBe(403);
  });
});
