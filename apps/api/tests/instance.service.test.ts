import { describe, it, expect, vi, beforeEach } from "vitest";
import * as service from "../src/modules/instances/instance.service";
import { HttpError } from "../src/lib/errors";
import type { ApiDb } from "../src/db/client";
import type { Env } from "../src/env";

const repo = vi.hoisted(() => ({
  createInstance: vi.fn(),
  listInstances: vi.fn(),
  getInstance: vi.fn(),
}));

vi.mock("../src/modules/instances/instance.repo", () => repo);

const webhookRepo = vi.hoisted(() => ({
  getRouteByPath: vi.fn(),
  upsertRoute: vi.fn(),
}));

vi.mock("../src/modules/webhooks/webhook.repo", () => webhookRepo);

const instance = { id: "i1", agentId: "a1", ownerId: "u1", active: true, createdAt: "", updatedAt: "" };
const agent = { id: "a1", ownerId: "u1", name: "x", flowGraph: { nodes: [] }, createdAt: "", updatedAt: "" };

function fakeDb(agentRows: unknown[]): ApiDb {
  return {
    select: () => ({ from: () => ({ where: () => ({ limit: () => Promise.resolve(agentRows) }) }) }),
  } as unknown as ApiDb;
}

function fakeEnv(fetchImpl: (req: Request) => Promise<Response>): Env {
  return { ENGINE: { fetch: fetchImpl } as never, DB: {} as never, SESSION_STATE: {} as never, FLENQ_ENV: "test" };
}

describe("instance.service", () => {
  beforeEach(() => {
    for (const k of Object.keys(repo)) (repo as any)[k].mockReset();
    for (const k of Object.keys(webhookRepo)) (webhookRepo as any)[k].mockReset();
  });

  it("createInstance throws 404 if agent not found", async () => {
    await expect(
      service.createInstanceService(fakeDb([]), fakeEnv(vi.fn() as never), { id: "u1", role: "user" }, { agentId: "nx" }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("createInstance provisions engine and returns row on success", async () => {
    repo.createInstance.mockResolvedValue(instance);
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    const res = await service.createInstanceService(fakeDb([agent]), fakeEnv(fetchMock), { id: "u1", role: "user" }, { agentId: "a1" });
    expect(res.id).toBe("i1");
    expect(repo.createInstance).toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalled();
  });

  it("registers webhook routes declared by trigger blocks after engine success", async () => {
    repo.createInstance.mockResolvedValue(instance);
    const agentWithHook = {
      ...agent,
      flowGraph: {
        nodes: [{ id: "h", type: "trigger_http_webhook", position: { x: 0, y: 0 }, config: { path: "/hook" } }],
        edges: [],
      },
    };
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    await service.createInstanceService(fakeDb([agentWithHook]), fakeEnv(fetchMock), { id: "u1", role: "user" }, { agentId: "a1" });
    expect(webhookRepo.upsertRoute).toHaveBeenCalledTimes(1);
    const call = webhookRepo.upsertRoute.mock.calls[0][1];
    expect(call).toMatchObject({
      path: "hook",
      ownerId: "u1",
      agentId: "a1",
      eventType: "webhook",
    });
    expect(typeof call.instanceId).toBe("string");
  });

  it("registers nothing when the graph has no webhook triggers", async () => {
    repo.createInstance.mockResolvedValue(instance);
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    await service.createInstanceService(fakeDb([agent]), fakeEnv(fetchMock), { id: "u1", role: "user" }, { agentId: "a1" });
    expect(webhookRepo.upsertRoute).not.toHaveBeenCalled();
  });

  it("createInstance throws 502 when engine responds non-OK", async () => {
    repo.createInstance.mockResolvedValue(instance);
    const fetchMock = vi.fn().mockResolvedValue(new Response("boom", { status: 500 }));
    await expect(
      service.createInstanceService(fakeDb([agent]), fakeEnv(fetchMock), { id: "u1", role: "user" }, { agentId: "a1" }),
    ).rejects.toMatchObject({ status: 502 });
  });

  it("createInstance throws 502 when engine fetch rejects", async () => {
    repo.createInstance.mockResolvedValue(instance);
    const fetchMock = vi.fn().mockRejectedValue(new Error("network"));
    await expect(
      service.createInstanceService(fakeDb([agent]), fakeEnv(fetchMock), { id: "u1", role: "user" }, { agentId: "a1" }),
    ).rejects.toMatchObject({ status: 502 });
  });

  it("getInstance throws 403 for non-owner without read:all", async () => {
    repo.getInstance.mockResolvedValue({ ...instance, ownerId: "someone-else" });
    await expect(
      service.getInstanceService({} as ApiDb, { id: "u2", role: "user" }, "i1"),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("getInstance throws 404 for missing", async () => {
    repo.getInstance.mockResolvedValue(null);
    await expect(
      service.getInstanceService({} as ApiDb, { id: "u1", role: "admin" }, "nx"),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("listInstances scopes to own id for non-all, all for admin", async () => {
    repo.listInstances.mockResolvedValue([instance]);
    const env = fakeEnv(async () => new Response(JSON.stringify([{ id: instance.id, status: "waiting" }]), { status: 200 }));
    const own = await service.listInstancesService({} as ApiDb, env, { id: "u1", role: "user" });
    expect(repo.listInstances).toHaveBeenCalledWith(expect.anything(), "u1");
    expect(own[0].workflowStatus).toBe("waiting");

    repo.listInstances.mockClear();
    await service.listInstancesService({} as ApiDb, env, { id: "admin", role: "admin" });
    expect(repo.listInstances).toHaveBeenCalledWith(expect.anything());
  });

  it("resume_or_create reuses an existing active instance (deterministic id)", async () => {
    repo.getInstance.mockResolvedValue({ ...instance, id: "flow-a1" });
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    const res = await service.createInstanceService(
      fakeDb([agent]),
      fakeEnv(fetchMock),
      { id: "u1", role: "user" },
      { agentId: "a1", mode: "resume_or_create" },
    );
    expect(res).toMatchObject({ id: "flow-a1", resumed: true });
    expect(repo.createInstance).not.toHaveBeenCalled();
    const body = JSON.parse(await (fetchMock.mock.calls[0][0] as Request).text());
    expect(body.mode).toBe("resume_or_create");
    expect(body.instanceId).toBe("flow-a1");
  });

  it("resume_or_create scopes instance id per session for chat", async () => {
    repo.getInstance.mockResolvedValue(null);
    repo.createInstance.mockResolvedValue(instance);
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    await service.createInstanceService(
      fakeDb([agent]),
      fakeEnv(fetchMock),
      { id: "u1", role: "user" },
      { agentId: "a1", mode: "resume_or_create", sessionId: "sess-9" },
    );
    const body = JSON.parse(await (fetchMock.mock.calls[0][0] as Request).text());
    expect(body.instanceId).toBe("flow-a1-sess-9");
  });

  it("resume_or_create creates a new instance when none exists", async () => {
    repo.getInstance.mockResolvedValue(null);
    repo.createInstance.mockResolvedValue(instance);
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    const res = await service.createInstanceService(
      fakeDb([agent]),
      fakeEnv(fetchMock),
      { id: "u1", role: "user" },
      { agentId: "a1", mode: "resume_or_create" },
    );
    expect(res.id).toBe("i1");
    expect(repo.createInstance).toHaveBeenCalled();
  });

  it("create mode always uses a fresh random id", async () => {
    repo.createInstance.mockResolvedValue(instance);
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    await service.createInstanceService(fakeDb([agent]), fakeEnv(fetchMock), { id: "u1", role: "user" }, { agentId: "a1" });
    const body = JSON.parse(await (fetchMock.mock.calls[0][0] as Request).text());
    expect(body.instanceId).not.toBe("flow:a1");
    expect(repo.createInstance).toHaveBeenCalled();
  });

  it("control deactivate flags the instance inactive without engine call", async () => {
    repo.getInstance.mockResolvedValue(instance);
    const updateMock = vi.fn();
    (repo as any).updateInstance = updateMock;
    updateMock.mockResolvedValue({ ...instance, active: false });
    const fetchMock = vi.fn();
    await service.controlInstanceService({} as ApiDb, fakeEnv(fetchMock), { id: "u1", role: "user" }, "i1", "deactivate");
    expect(updateMock).toHaveBeenCalledWith(expect.anything(), "i1", { active: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("control terminate proxies to the engine PATCH", async () => {
    repo.getInstance.mockResolvedValue(instance);
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await service.controlInstanceService({} as ApiDb, fakeEnv(fetchMock), { id: "u1", role: "user" }, "i1", "terminate");
    const req = fetchMock.mock.calls[0][0] as Request;
    expect(req.method).toBe("PATCH");
    expect(req.url).toContain("/instances/i1");
    expect(JSON.parse(await req.text())).toEqual({ action: "terminate" });
  });

  it("control terminate tolerates a 409 from the engine (instance already complete)", async () => {
    repo.getInstance.mockResolvedValue(instance);
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ message: "no event to process" }), { status: 409 }));
    await service.controlInstanceService({} as ApiDb, fakeEnv(fetchMock), { id: "u1", role: "user" }, "i1", "terminate");
    const req = fetchMock.mock.calls[0][0] as Request;
    expect(req.method).toBe("PATCH");
    expect(req.url).toContain("/instances/i1");
  });

  it("control throws 502 when engine control fails on pause", async () => {
    repo.getInstance.mockResolvedValue(instance);
    const fetchMock = vi.fn().mockResolvedValue(new Response("boom", { status: 500 }));
    await expect(
      service.controlInstanceService({} as ApiDb, fakeEnv(fetchMock), { id: "u1", role: "user" }, "i1", "pause"),
    ).rejects.toMatchObject({ status: 502 });
  });

  it("control throws 403 for non-owner without read:all", async () => {
    repo.getInstance.mockResolvedValue({ ...instance, ownerId: "someone-else" });
    await expect(
      service.controlInstanceService({} as ApiDb, fakeEnv(vi.fn() as never), { id: "u2", role: "user" }, "i1", "pause"),
    ).rejects.toMatchObject({ status: 403 });
  });
});
