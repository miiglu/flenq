import { Hono } from "hono";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { databaseRoute } from "../src/modules/database/database.route";
import type { Env } from "../src/env";
import type { AuthUser } from "../src/middleware/auth";

const connService = vi.hoisted(() => ({ getConnectionService: vi.fn(), listConnectionsService: vi.fn() }));
vi.mock("../src/modules/connections/connections.service", () => connService);

type Vars = { user?: AuthUser; rbac?: unknown; validated_json?: unknown };

function makeApp(fetchImpl: (req: Request) => Promise<Response>, opts?: { user?: AuthUser }) {
  const engineFetch = vi.fn(async (input: string | Request, init?: RequestInit) =>
    fetchImpl(input instanceof Request ? input : new Request(input, init)),
  );
  const env = { ENGINE: { fetch: engineFetch }, DB: {}, INTERNAL_TOKEN: "secret" } as unknown as Env;
  const inner = new Hono<{ Bindings: Env; Variables: Vars }>();
  if (opts?.user) {
    inner.use("*", async (c, next) => {
      c.set("user", opts.user as AuthUser);
      await next();
    });
  }
  inner.route("/database", databaseRoute as never);
  return {
    call: (path: string, init: RequestInit = {}) =>
      inner.fetch(new Request(`http://api.local${path}`, init), env),
    engineFetch,
  };
}

const USER = { id: "u1", email: "u@x.com", name: "U", role: "user" } as AuthUser;

const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("databaseRoute (platform database browser facade)", () => {
  beforeEach(() => {
    (connService.getConnectionService as ReturnType<typeof vi.fn>).mockReset();
    (connService.listConnectionsService as ReturnType<typeof vi.fn>).mockReset();
  });

  it("401 when unauthenticated", async () => {
    const { call } = makeApp(async () => jsonRes({}));
    const res = await call("/database/platform/tables");
    expect(res.status).toBe(401);
  });

  it("proxies the default platform store; forwards owner + connection + token", async () => {
    const { call, engineFetch } = makeApp(async () => jsonRes({ tables: [] }), { user: USER });
    const res = await call("/database/platform/tables");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ tables: [] });
    const [url, init] = engineFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/internal/database/tables?");
    expect(url).toContain("owner_id=u1");
    expect(url).toContain("connection=platform");
    expect(init.headers?.["x-flenq-internal-token"]).toBe("secret");
  });

  it("accepts an explicit platform-type connection owned by the caller", async () => {
    connService.getConnectionService.mockResolvedValue({ id: "p1", ownerId: "u1", type: "platform" });
    const { call, engineFetch } = makeApp(async () => jsonRes({ tables: [{ name: "orders", defined: true, columns: [], rowCount: 3 }] }), { user: USER });
    const res = await call("/database/p1/tables");
    expect(res.status).toBe(200);
    expect(String(engineFetch.mock.calls[0][0])).toContain("connection=p1");
  });

  it("404s a connection owned by someone else without calling the engine", async () => {
    connService.getConnectionService.mockResolvedValue(null);
    const { call, engineFetch } = makeApp(async () => jsonRes({}), { user: USER });
    const res = await call("/database/bad id/tables");
    expect(res.status).toBe(404);
    expect(engineFetch).not.toHaveBeenCalled();
  });

  it("allows a logical platform database without a stored connection (per-project shard)", async () => {
    connService.getConnectionService.mockResolvedValue(null);
    const { call, engineFetch } = makeApp(async () => jsonRes({ tables: [] }), { user: USER });
    const res = await call("/database/genzidlead/tables");
    expect(res.status).toBe(200);
    expect(engineFetch).toHaveBeenCalled();
    expect(String(engineFetch.mock.calls[0][0])).toContain("connection=genzidlead");
  });

  it("rejects non-platform BYOD connections (use Settings for those)", async () => {
    connService.getConnectionService.mockResolvedValue({ id: "c1", ownerId: "u1", type: "postgres" });
    const { call, engineFetch } = makeApp(async () => jsonRes({}), { user: USER });
    const res = await call("/database/c1/tables");
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("Not a platform connection");
    expect(engineFetch).not.toHaveBeenCalled();
  });

  it("passes engine errors straight through", async () => {
    const { call } = makeApp(async () => jsonRes({ error: "boom" }, 400), { user: USER });
    const res = await call("/database/platform/tables");
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("boom");
  });
});

describe("databaseRoute — create / rows", () => {
  beforeEach(() => {
    (connService.getConnectionService as ReturnType<typeof vi.fn>).mockReset();
    (connService.listConnectionsService as ReturnType<typeof vi.fn>).mockReset();
  });

  it("forwards the table definition on create and relays the engine 201", async () => {
    const { call, engineFetch } = makeApp(
      async () => jsonRes({ name: "orders", defined: true, columns: [{ name: "id", type: "number" }], rowCount: 0 }, 201),
      { user: USER },
    );
    const res = await call("/database/platform/tables", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "orders", columns: [{ name: "id", type: "number", required: true }] }),
    });
    expect(res.status).toBe(201);
    const [, init] = engineFetch.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ name: "orders", columns: [{ name: "id", type: "number", required: true }] });
  });

  it("lists rows with pagination query passthrough", async () => {
    const { call, engineFetch } = makeApp(async () => jsonRes({ rows: [], total: 0 }), { user: USER });
    await call("/database/platform/tables/orders/rows?limit=5&offset=10");
    const url = String(engineFetch.mock.calls[0][0]);
    expect(url).toContain("limit=5");
    expect(url).toContain("offset=10");
  });

  it("deletes a row at the right engine path", async () => {
    const { call, engineFetch } = makeApp(async () => jsonRes({ affected: 1 }), { user: USER });
    const res = await call("/database/platform/tables/orders/rows/42", { method: "DELETE" });
    expect(await res.json()).toEqual({ affected: 1 });
    const url = String(engineFetch.mock.calls[0][0]);
    expect(url).toMatch(/\/internal\/database\/tables\/orders\/rows\/42\?/);
    expect(engineFetch.mock.calls[0][1]?.method).toBe("DELETE");
  });

  it("inserts a row through the engine store", async () => {
    const { call, engineFetch } = makeApp(async () => jsonRes({ id: "7", affected: 1 }, 201), { user: USER });
    const res = await call("/database/platform/tables/orders/rows", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ values: { id: 7, note: "hi" } }),
    });
    expect(res.status).toBe(201);
    const [, init] = engineFetch.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ values: { id: 7, note: "hi" } });
  });
});
describe("databaseRoute /trail (rail Database card aggregate)", () => {
  beforeEach(() => {
    (connService.getConnectionService as ReturnType<typeof vi.fn>).mockReset();
    (connService.listConnectionsService as ReturnType<typeof vi.fn>).mockReset();
  });

  it("401 when unauthenticated", async () => {
    const { call } = makeApp(async () => jsonRes({}));
    const res = await call("/database/trail");
    expect(res.status).toBe(401);
  });

  it("aggregates per-database usage + a 7-day trail summary", async () => {
    connService.listConnectionsService.mockResolvedValue([
      { id: "p1", ownerId: "u1", name: "Analytics", type: "platform" },
      { id: "byod", ownerId: "u1", name: "External", type: "postgres" },
    ]);
    const { call, engineFetch } = makeApp(
      async (input) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes("/internal/database/usage")) {
          const conn = new URL(url).searchParams.get("connection");
          return jsonRes({ bytesUsed: conn === "p1" ? 500 : 100, quotaBytes: 10 * 1024 * 1024 * 1024, tables: 2, rows: 9 });
        }
        if (url.includes("/internal/database/events")) {
          return jsonRes([
            { id: 7, connection: "platform", action: "sql", tableName: null, ok: 0, error: "boom", at: new Date().toISOString() },
            { id: 6, connection: "p1", action: "insert_row", tableName: "orders", ok: 1, error: null, at: new Date(Date.now() - 86400000).toISOString() },
          ]);
        }
        return jsonRes({});
      },
      { user: USER },
    );
    const res = await call("/database/trail");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      databases: Array<{ id: string; name: string; bytesUsed: number; quotaBytes: number }>;
      events: Array<{ id: number }>;
      summary: { today: number; failedToday: number; days: Array<{ d: string; n: number }> };
    };
    expect(body.databases.map((d) => d.id)).toEqual(["platform", "p1"]);
    expect(body.databases[1]).toMatchObject({ name: "Analytics", bytesUsed: 500, quotaBytes: 10 * 1024 * 1024 * 1024 });
    expect(body.summary.days).toHaveLength(7);
    expect(body.summary.today).toBe(1);
    expect(body.summary.failedToday).toBe(1);
    expect(body.events).toHaveLength(2);
    // owner force-scoped on every engine call; BYOD connections skipped
    for (const [url] of engineFetch.mock.calls as Array<[string]>) {
      expect(url).toContain("owner_id=u1");
    }
    expect((engineFetch.mock.calls as Array<[string]>).some(([u]) => u.includes("byod"))).toBe(false);
  });

  it("degrades to the built-in store when the engine is down", async () => {
    connService.listConnectionsService.mockResolvedValue([]);
    const { call } = makeApp(async () => {
      throw new Error("engine unreachable");
    }, { user: USER });
    const res = await call("/database/trail");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { databases: Array<{ id: string; bytesUsed: number }>; events: unknown[] };
    expect(body.databases).toEqual([
      { id: "platform", name: "Platform (default)", bytesUsed: 0, quotaBytes: 10 * 1024 * 1024 * 1024, tables: 0, rows: 0 },
    ]);
    expect(body.events).toEqual([]);
  });
});
