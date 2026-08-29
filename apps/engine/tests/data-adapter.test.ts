import { describe, it, expect } from "vitest";
import { dataAdapter } from "../src/adapters/data";
import type { D1Database } from "@cloudflare/workers-types";

// The platform path needs a live D1 (covered by integration tests); these unit
// tests exercise the adapter wiring + error contracts without one.
const fakeDb = { prepare: () => ({ bind: () => ({}) }) } as unknown as D1Database;

describe("dataAdapter (BYOD wiring)", () => {
  it("requires a SecretsResolver for BYOD connections", async () => {
    const a = dataAdapter({ db: fakeDb });
    await expect(a.store({ connection: "c1", operation: "insert", values: {} })).rejects.toThrow(
      /SecretsResolver/,
    );
    await expect(a.query({ connection: "c1", sql: "select 1" })).rejects.toThrow(/SecretsResolver/);
  });

  it("postgres/mysql are wired (no 'not wired yet'); fail later on missing creds", async () => {
    const a = dataAdapter({
      db: fakeDb,
      secretsResolver: async () => ({ type: "postgres", config: {}, credentials: {} }),
    });
    const err = await a.store({ connection: "c1", operation: "insert", values: {} }).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(String((err as Error).message)).not.toMatch(/not wired yet/);
  });

  it("rejects unknown connection ids", async () => {
    const a = dataAdapter({ db: fakeDb, secretsResolver: async () => null });
    await expect(a.store({ connection: "missing", operation: "insert", values: {} })).rejects.toThrow(
      /Connection not found/,
    );
  });

  it("platform mode rejects raw SQL at the query boundary", async () => {
    // platform path hits the DB, but the sql guard throws before any query runs.
    const a = dataAdapter({ db: fakeDb });
    await expect(
      a.query({ table: "t", sessionId: "s", sql: "DROP TABLE data_records" }),
    ).rejects.toThrow(/Raw SQL is not supported in platform mode/);
  });
});
