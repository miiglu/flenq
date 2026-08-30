import { describe, it, expect, vi } from "vitest";
import { dataAdapter, apiSecretsResolver } from "../src/adapters/data";
import type { D1Database, Fetcher } from "@cloudflare/workers-types";
import type { DataStoreBinding } from "../src/env";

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

describe("apiSecretsResolver (resolver bridge)", () => {
  const secret = { id: "c1", type: "postgres", config: { host: "h" }, credentials: { password: "p" } };

  it("calls the API service binding and forwards ownerId + parses the secret", async () => {
    const fetchMock = vi.fn(async (_url: string, init: { headers?: Record<string, string> }) => {
      expect(init.headers?.["x-owner-id"]).toBe("owner-1");
      return new Response(JSON.stringify(secret), { status: 200 });
    }) as unknown as Fetcher["fetch"];
    const resolve = apiSecretsResolver({ API: { fetch: fetchMock } as Fetcher }, undefined, "owner-1");
    const out = await resolve("c1", undefined);
    expect(out).toEqual(secret);
  });

  it("returns null on 404 (unknown / not-owned connection)", async () => {
    const fetchMock = (async () => new Response("{}", { status: 404 })) as unknown as Fetcher["fetch"];
    const resolve = apiSecretsResolver({ API: { fetch: fetchMock } as Fetcher });
    expect(await resolve("missing")).toBeNull();
  });

  it("throws on unexpected status", async () => {
    const fetchMock = (async () => new Response("err", { status: 500 })) as unknown as Fetcher["fetch"];
    const resolve = apiSecretsResolver({ API: { fetch: fetchMock } as Fetcher });
    await expect(resolve("c1")).rejects.toThrow(/connection resolve failed: 500/);
  });

  it("returns null (safe) when no API binding and no fallback DB are present", async () => {
    const resolve = apiSecretsResolver({});
    expect(await resolve("x")).toBeNull();
  });
});

describe("dataAdapter platform routing (DataStoreDO)", () => {
  const storeStub = {
    store: vi.fn(async () => ({ id: "1", affected: 1 })),
    query: vi.fn(async () => ({ rows: [] })),
  };
  const binding = {
    idFromName: () => ({}) as never,
    get: () => storeStub,
  } as unknown as DataStoreBinding;

  it("routes platform store/query to the per-owner DataStore DO", async () => {
    const a = dataAdapter({ dataStore: binding });
    await a.store({ connection: "platform", operation: "insert", values: { a: 1 }, ownerId: "o1" });
    expect(storeStub.store).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: "o1", tableName: "default", operation: "insert" }),
    );

    await a.query({ connection: "platform", table: "t", ownerId: "o1" });
    expect(storeStub.query).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: "o1", tableName: "t" }),
    );
  });

  it("scopes the DO instance by ownerId (idFromName)", async () => {
    const ids: string[] = [];
    const b = {
      idFromName: (n: string) => {
        ids.push(n);
        return {} as never;
      },
      get: () => storeStub,
    } as unknown as DataStoreBinding;
    const a = dataAdapter({ dataStore: b });
    await a.store({ connection: "platform", operation: "insert", values: {}, ownerId: "owner-x" });
    expect(ids).toContain("owner-x");
  });

  it("rejects raw SQL in platform mode even when routed to the DO", async () => {
    const a = dataAdapter({ dataStore: binding });
    await expect(a.query({ connection: "platform", table: "t", sql: "DROP TABLE data_records" })).rejects.toThrow(
      /Raw SQL is not supported in platform mode/,
    );
  });

  it("throws when neither dataStore nor db is provided for platform mode", async () => {
    const a = dataAdapter({});
    await expect(a.store({ connection: "platform", operation: "insert", values: {} })).rejects.toThrow(
      /requires .dataStore/,
    );
  });
});

