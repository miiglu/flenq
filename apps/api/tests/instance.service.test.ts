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
    await service.listInstancesService({} as ApiDb, { id: "u1", role: "user" });
    expect(repo.listInstances).toHaveBeenCalledWith(expect.anything(), "u1");

    repo.listInstances.mockClear();
    await service.listInstancesService({} as ApiDb, { id: "admin", role: "admin" });
    expect(repo.listInstances).toHaveBeenCalledWith(expect.anything());
  });
});
