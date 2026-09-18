import { Hono } from "hono";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { databaseRoute } from "../src/modules/database/database.route";
import type { Env } from "../src/env";
import type { AuthUser } from "../src/middleware/auth";

const connService = vi.hoisted(() => ({ getConnectionService: vi.fn() }));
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