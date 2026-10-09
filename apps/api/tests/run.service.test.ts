import { describe, it, expect, vi, beforeEach } from "vitest";
import * as service from "../src/modules/runs/run.service";
import type { ApiDb } from "../src/db/client";

const repo = vi.hoisted(() => ({
  getAgentOwner: vi.fn(),
  getInstanceOwner: vi.fn(),
  listInstanceIdsByOwner: vi.fn(),
  listInstanceIdsByAgent: vi.fn(),
  mapInstanceAgents: vi.fn(),
}));

vi.mock("../src/modules/runs/run.repo", () => repo);

const engineFetch = vi.fn();
const env = { ENGINE: { fetch: engineFetch }, INTERNAL_TOKEN: "tok" } as never;
const db = {} as ApiDb;
const user = { id: "u1", role: "user" } as never;
const admin = { id: "admin", role: "admin" } as never;

const runRow = {
  id: 1,
  instanceId: "i1",
  agentId: "a1",
  ownerId: "u1",
  status: "error",
  error: "boom",
  failedNode: "n1",
  turn: 0,
  durationMs: 10,
  startedAt: "2026-10-07T00:00:00.000Z",
  createdAt: "2026-10-07T00:00:01.000Z",
};

function okEngine(rows: unknown[]) {
  engineFetch.mockResolvedValue(new Response(JSON.stringify(rows), { status: 200 }));
}

describe("runs.listRunsService", () => {
  beforeEach(() => {
    repo.getAgentOwner.mockReset();
    repo.getInstanceOwner.mockReset();
    repo.listInstanceIdsByOwner.mockReset();
    repo.listInstanceIdsByAgent.mockReset();
    repo.mapInstanceAgents.mockReset();
    engineFetch.mockReset();
  });

  it("force-filters to the caller's owner for non-admins", async () => {
    okEngine([runRow]);
    const res = await service.listRunsService(db, env, user, { limit: 10, offset: 0 });
    const url = String(engineFetch.mock.calls[0][0]);
    expect(url).toContain("owner_id=u1");
    expect(url).toContain("limit=10");
    expect(res).toHaveLength(1);
  });

  it("omits the owner filter for admins (read:all)", async () => {
    okEngine([runRow]);
    await service.listRunsService(db, env, admin, {});
    const url = String(engineFetch.mock.calls[0][0]);
    expect(url).not.toContain("owner_id=");
  });

  it("strips ownerId from rows before returning", async () => {
    okEngine([runRow]);
    const res = await service.listRunsService(db, env, user, {});
    expect(res[0]).not.toHaveProperty("ownerId");
  });

  it("404s on an unknown flow", async () => {
    repo.getAgentOwner.mockResolvedValue(null);
    await expect(service.listRunsService(db, env, user, { agentId: "nx" })).rejects.toMatchObject({ status: 404 });
    expect(engineFetch).not.toHaveBeenCalled();
  });

  it("403s when a user opens another owner's flow", async () => {
    repo.getAgentOwner.mockResolvedValue("someone-else");
    await expect(service.listRunsService(db, env, user, { agentId: "a1" })).rejects.toMatchObject({ status: 403 });
    expect(engineFetch).not.toHaveBeenCalled();
  });

  it("lets an admin open any owner's flow", async () => {
    repo.getAgentOwner.mockResolvedValue("someone-else");
    okEngine([runRow]);
    const res = await service.listRunsService(db, env, admin, { agentId: "a1" });
    const url = String(engineFetch.mock.calls[0][0]);
    expect(url).toContain("agent_id=a1");
    expect(res).toHaveLength(1);
  });

  it("passes status + instance filters through", async () => {
    repo.getInstanceOwner.mockResolvedValue("u1");
    okEngine([]);
    await service.listRunsService(db, env, user, { instanceId: "i1", status: "error" });
    const url = String(engineFetch.mock.calls[0][0]);
    expect(url).toContain("instance_id=i1");
    expect(url).toContain("status=error");
  });

  it("sends the internal token", async () => {
    okEngine([]);
    await service.listRunsService(db, env, user, {});
    const headers = engineFetch.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers["x-flenq-internal-token"]).toBe("tok");
  });

  it("502s when the engine responds non-2xx", async () => {
    engineFetch.mockResolvedValue(new Response("boom", { status: 500 }));
    await expect(service.listRunsService(db, env, user, {})).rejects.toMatchObject({ status: 502 });
  });

  it("502s without an ENGINE binding", async () => {
    await expect(service.listRunsService(db, {} as never, user, {})).rejects.toMatchObject({ status: 502 });
  });

  it("sends the caller's instance allowlist so NULL-owner rows still match", async () => {
    repo.listInstanceIdsByOwner.mockResolvedValue(["flow:a1", "i2"]);
    okEngine([]);
    await service.listRunsService(db, env, user, {});
    const url = String(engineFetch.mock.calls[0][0]);
    expect(url).toContain("owner_id=u1");
    expect(url).toContain(`instance_ids=${encodeURIComponent("flow:a1,i2")}`);
  });

  it("agent-scoped queries pass that flow's instances (null-agent rows)", async () => {
    repo.getAgentOwner.mockResolvedValue("u1");
    repo.listInstanceIdsByAgent.mockResolvedValue(["flow:a1", "flow:a1:s1"]);
    okEngine([]);
    await service.listRunsService(db, env, user, { agentId: "a1" });
    const url = String(engineFetch.mock.calls[0][0]);
    expect(url).toContain("agent_id=a1");
    expect(url).toContain(`instance_ids=${encodeURIComponent("flow:a1,flow:a1:s1")}`);
    expect(repo.listInstanceIdsByOwner).not.toHaveBeenCalled();
  });

  it("resolves a null agentId from the instance map", async () => {
    okEngine([{ ...runRow, agentId: null, instanceId: "i9" }]);
    repo.mapInstanceAgents.mockResolvedValue(new Map([["i9", "a1"]]));
    const res = await service.listRunsService(db, env, user, {});
    expect(res[0].agentId).toBe("a1");
    expect(repo.mapInstanceAgents).toHaveBeenCalledWith(db, ["i9"]);
  });

  it("does not hit the instance map when every row already has an agentId", async () => {
    okEngine([runRow]);
    await service.listRunsService(db, env, user, {});
    expect(repo.mapInstanceAgents).not.toHaveBeenCalled();
  });
});
