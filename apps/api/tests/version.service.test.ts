import { describe, it, expect, vi, beforeEach } from "vitest";
import * as service from "../src/modules/versions/version.service";

const repo = vi.hoisted(() => ({
  listVersions: vi.fn(),
  getVersion: vi.fn(),
  getLatestVersion: vi.fn(),
  insertVersion: vi.fn(),
  updateVersion: vi.fn(),
  deleteVersion: vi.fn(),
  pruneVersions: vi.fn(),
}));

const agentRepo = vi.hoisted(() => ({
  getAgent: vi.fn(),
}));

vi.mock("../src/modules/versions/version.repo", () => repo);
vi.mock("../src/modules/agents/agent.repo", () => agentRepo);

import type { ApiDb } from "../src/db/client";
const db = {} as ApiDb;

const agent = { id: "a1", ownerId: "u1", name: "x", createdAt: "", updatedAt: "" };
const graphA = { nodes: [{ id: "n1", type: "chat_input" }], edges: [] };
const graphB = {
  nodes: [
    { id: "n1", type: "chat_input" },
    { id: "n2", type: "agent" },
  ],
  edges: [{ id: "e1", source: "n1", target: "n2" }],
};

describe("versions.service", () => {
  beforeEach(() => {
    for (const k of Object.keys(repo)) (repo as any)[k].mockReset();
    for (const k of Object.keys(agentRepo)) (agentRepo as any)[k].mockReset();
    agentRepo.getAgent.mockResolvedValue(agent);
  });

  it("createVersion throws 400 when no snapshot is provided", async () => {
    await expect(service.createVersionService(db, { id: "u1", role: "developer" }, "a1", {})).rejects.toMatchObject({ status: 400 });
  });

  it("createVersion returns the latest version (duplicate) when snapshots match", async () => {
    const existing = { id: "v0", agentId: "a1", snapshot: graphA, summary: "Initial version", pinned: false, createdBy: "u1", createdAt: "" };
    repo.getLatestVersion.mockResolvedValue(existing);
    const result = await service.createVersionService(db, { id: "u1", role: "developer" }, "a1", { snapshot: graphA });
    expect(result.duplicate).toBe(true);
    expect(repo.insertVersion).not.toHaveBeenCalled();
  });

  it("createVersion inserts a new row with a diff summary and prunes to 30", async () => {
    repo.getLatestVersion.mockResolvedValue(null);
    repo.insertVersion.mockImplementation(async (_db, data) => ({ ...data, createdAt: "" }));
    repo.pruneVersions.mockResolvedValue(2);
    const result = await service.createVersionService(db, { id: "u1", role: "developer" }, "a1", { snapshot: graphB });
    expect(result.duplicate).toBe(false);
    expect(repo.insertVersion).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ agentId: "a1", summary: "Initial version", pinned: false }),
    );
    expect(repo.pruneVersions).toHaveBeenCalledWith(db, "a1", 30);
  });

  it("summarizes additions and removals against the previous version", async () => {
    const prev = { id: "v0", agentId: "a1", snapshot: graphB, summary: "x", pinned: false, createdBy: "u1", createdAt: "" };
    repo.getLatestVersion.mockResolvedValue(prev);
    repo.insertVersion.mockImplementation(async (_db, data) => ({ ...data, createdAt: "" }));
    const removed = { nodes: [{ id: "n1", type: "chat_input" }], edges: [] };
    await service.createVersionService(db, { id: "u1", role: "developer" }, "a1", { snapshot: removed });
    expect(repo.insertVersion).toHaveBeenCalledWith(db, expect.objectContaining({ summary: "1 block removed, 1 edge removed" }));
  });

  it("throws 403 for non-owner with neither manage:all nor manage:own", async () => {
    agentRepo.getAgent.mockResolvedValue({ ...agent, ownerId: "someone-else" });
    await expect(
      service.createVersionService(db, { id: "u2", role: "developer" }, "a1", { snapshot: graphA }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("admins may manage any agent's versions", async () => {
    agentRepo.getAgent.mockResolvedValue({ ...agent, ownerId: "someone-else" });
    repo.getLatestVersion.mockResolvedValue(null);
    repo.insertVersion.mockImplementation(async (_db, data) => ({ ...data, createdAt: "" }));
    const result = await service.createVersionService(db, { id: "admin", role: "admin" }, "a1", { snapshot: graphA });
    expect(result.duplicate).toBe(false);
  });

  it("getVersion returns 404 for a missing version id", async () => {
    repo.getVersion.mockResolvedValue(null);
    await expect(service.getVersionService(db, { id: "u1", role: "developer" }, "a1", "nope")).rejects.toMatchObject({ status: 404 });
  });
});