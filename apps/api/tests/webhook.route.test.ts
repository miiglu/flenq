import { Hono } from "hono";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { webhookRoute } from "../src/modules/webhooks/webhook.route";
import type { Env } from "../src/env";

const repo = vi.hoisted(() => ({
  getRouteByPath: vi.fn(),
  upsertRoute: vi.fn(),
}));

vi.mock("../src/modules/webhooks/webhook.repo", () => repo);

function makeApp(fetchImpl: (req: Request) => Promise<Response>) {
  const engineFetch = vi.fn(async (input: string | Request, init?: RequestInit) =>
    fetchImpl(input instanceof Request ? input : new Request(input, init)),
  );
  const env = {
    ENGINE: { fetch: engineFetch },
    DB: {},
  } as unknown as Env;
  const inner = new Hono<{ Bindings: Env }>().route("/webhooks", webhookRoute);
  return {
    call: (init: RequestInit) =>
      inner.fetch(new Request("http://api.local/webhooks/hook", init), env),
    engineFetch,
  };
}

const route = {
  path: "hook",
  ownerId: "u1",
  agentId: "a1",
  instanceId: "inst-1",
  eventType: "webhook",
  tableName: null,
  createdAt: "",
};

describe("POST /webhooks/:path (public ingestion)", () => {
  beforeEach(() => {
    for (const k of Object.keys(repo)) (repo as any)[k].mockReset();
  });

  it("404s an unregistered path", async () => {
    repo.getRouteByPath.mockResolvedValue(null);
    const { call } = makeApp(() => Promise.resolve(new Response("{}", { status: 202 })));
    const res = await call({ method: "POST", body: JSON.stringify({ ok: true }) });
    expect(res.status).toBe(404);
  });

  it("forwards a webhook request to the engine as a webhook InboundEvent", async () => {
    repo.getRouteByPath.mockResolvedValue(route);
    let sent: unknown;
    const { call, engineFetch } = makeApp(async (req) => {
      sent = await req.json();
      return new Response("{}", { status: 202 });
    });
    const res = await call({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "a@b.c" }) });
    expect(res.status).toBe(202);
    expect(engineFetch).toHaveBeenCalled();
    expect(sent).toMatchObject({
      instance_id: "inst-1",
      type: "webhook",
      channel: "webhook",
      payload: { method: "POST", path: "/hook" },
    });
    const body = (sent as { payload: { body: { email: string } } }).payload.body;
    expect(body.email).toBe("a@b.c");
  });

  it("normalizes data_change routes into the data_change payload shape", async () => {
    repo.getRouteByPath.mockResolvedValue({ ...route, eventType: "data_change", tableName: "payments" });
    let sent: unknown;
    const { call } = makeApp(async (req) => {
      sent = await req.json();
      return new Response("{}", { status: 202 });
    });
    await call({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "insert", row: { amount: 5 } }) });
    const payload = (sent as { payload: Record<string, unknown> }).payload;
    expect(payload).toMatchObject({
      table: "payments",
      connection: "webhook",
      kind: "insert",
      count: 1,
      row: { amount: 5 },
    });
    expect((payload.rows as unknown[])[0]).toEqual({ amount: 5 });
  });

  it("normalizes a 'rows' batch into count + row: rows[0]", async () => {
    repo.getRouteByPath.mockResolvedValue({ ...route, eventType: "data_change", tableName: "payments" });
    let sent: unknown;
    const { call } = makeApp(async (req) => {
      sent = await req.json();
      return new Response("{}", { status: 202 });
    });
    await call({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "delete", rows: [{ id: 1 }, { id: 2 }] }) });
    const payload = (sent as { payload: Record<string, unknown> }).payload;
    expect(payload).toMatchObject({ kind: "delete", count: 2, row: { id: 1 } });
    expect((payload.rows as unknown[])).toHaveLength(2);
  });

  it("clamps an unknown kind to 'any' and emits an empty-count payload with no row", async () => {
    repo.getRouteByPath.mockResolvedValue({ ...route, eventType: "data_change", tableName: "payments" });
    let sent: unknown;
    const { call } = makeApp(async (req) => {
      sent = await req.json();
      return new Response("{}", { status: 202 });
    });
    await call({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "upsert" }) });
    const payload = (sent as { payload: Record<string, unknown> }).payload;
    expect(payload).toMatchObject({ kind: "any", count: 0, row: null });
    expect(payload.rows).toEqual([]);
  });

  it("returns 502 when the engine inlet fails", async () => {
    repo.getRouteByPath.mockResolvedValue(route);
    const { call } = makeApp(async () => new Response("boom", { status: 500 }));
    const res = await call({ method: "POST", body: "x" });
    expect(res.status).toBe(502);
  });
});