import { describe, it, expect, vi, beforeEach } from "vitest";
import * as service from "../src/modules/agents/agent.service";
import { HttpError } from "../src/lib/errors";

const repo = vi.hoisted(() => ({
  listAgents: vi.fn(),
  getAgent: vi.fn(),
  createAgent: vi.fn(),
  updateAgent: vi.fn(),
  deleteAgent: vi.fn(),
}));

vi.mock("../src/modules/agents/agent.repo", () => repo);

import type { ApiDb } from "../src/db/client";
const db = {} as ApiDb;

const agent = { id: "a1", ownerId: "u1", name: "x", createdAt: "", updatedAt: "" };

describe("agent.service", () => {
  beforeEach(() => {
    for (const k of Object.keys(repo)) (repo as any)[k].mockReset();
  });

  it("listAgents scopes to own id for non-all roles and all rows for admin", async () => {
    repo.listAgents.mockResolvedValue([agent]);
    const developer = { id: "u1", role: "developer" as const };
    await service.listAgentsService(db, developer);
    expect(repo.listAgents).toHaveBeenCalledWith(db, "u1");

    repo.listAgents.mockClear();
    await service.listAgentsService(db, { id: "admin", role: "admin" });
    expect(repo.listAgents).toHaveBeenCalledWith(db);
  });

  it("getAgent throws 404 when not found", async () => {
    repo.getAgent.mockResolvedValue(null);
    await expect(service.getAgentService(db, { id: "x", role: "admin" }, "nx")).rejects.toMatchObject({ status: 404 });
  });

  it("getAgent throws 403 for non-owner without read:all", async () => {
    repo.getAgent.mockResolvedValue({ ...agent, ownerId: "someone-else" });
    await expect(service.getAgentService(db, { id: "u2", role: "developer" }, "a1")).rejects.toMatchObject({ status: 403 });
  });

  it("createAgent forces ownerId to caller for non-admin, honors explicit owner for admin", async () => {
    repo.createAgent.mockResolvedValue(agent);
    await service.createAgentService(db, { id: "u1", role: "developer" }, { id: "a1", name: "x", ownerId: "u9" } as never);
    expect(repo.createAgent).toHaveBeenCalledWith(db, expect.objectContaining({ ownerId: "u1" }));

    repo.createAgent.mockClear();
    await service.createAgentService(db, { id: "admin", role: "admin" }, { id: "a1", name: "x", ownerId: "u9" } as never);
    expect(repo.createAgent).toHaveBeenCalledWith(db, expect.objectContaining({ ownerId: "u9" }));
  });

  it("updateAgent throws 403 for non-owner without manage:all", async () => {
    repo.getAgent.mockResolvedValue({ ...agent, ownerId: "someone-else" });
    await expect(service.updateAgentService(db, { id: "u2", role: "developer" }, "a1", {} as never)).rejects.toMatchObject({ status: 403 });
  });

  it("updateAgent allows admin to manage any agent", async () => {
    repo.getAgent.mockResolvedValue({ ...agent, ownerId: "someone-else" });
    repo.updateAgent.mockResolvedValue(agent);
    await service.updateAgentService(db, { id: "admin", role: "admin" }, "a1", { name: "y" } as never);
    expect(repo.updateAgent).toHaveBeenCalled();
  });

  it("deleteAgent throws 403 for non-owner", async () => {
    repo.getAgent.mockResolvedValue({ ...agent, ownerId: "someone-else" });
    await expect(service.deleteAgentService(db, { id: "u2", role: "developer" }, "a1")).rejects.toMatchObject({ status: 403 });
  });
});
