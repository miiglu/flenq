import { describe, it, expect, vi, beforeEach } from "vitest";
import * as service from "../src/modules/journals/journal.service";
import type { ApiDb } from "../src/db/client";

const repo = vi.hoisted(() => ({
  getInstanceOwner: vi.fn(),
  listJournals: vi.fn(),
}));

vi.mock("../src/modules/journals/journal.repo", () => repo);

const db = {} as ApiDb;
const noEngineEnv = {} as never;
const journal = { id: 1, instanceId: "i1", nodeId: "n1", success: 1, error: null, outputJson: "{}", createdAt: "" };

describe("journal.service", () => {
  beforeEach(() => {
    for (const k of Object.keys(repo)) (repo as any)[k].mockReset();
  });

  it("throws 404 when instance does not exist", async () => {
    repo.getInstanceOwner.mockResolvedValue(null);
    await expect(service.listJournalsService(db, noEngineEnv, { id: "u1", role: "user" }, "nx", 20, 0)).rejects.toMatchObject({ status: 404 });
  });

  it("throws 403 for non-owner without journals:read:all", async () => {
    repo.getInstanceOwner.mockResolvedValue("someone-else");
    await expect(service.listJournalsService(db, noEngineEnv, { id: "u1", role: "user" }, "i1", 20, 0)).rejects.toMatchObject({ status: 403 });
  });

  it("returns journals for owner", async () => {
    repo.getInstanceOwner.mockResolvedValue("u1");
    repo.listJournals.mockResolvedValue([journal]);
    const res = await service.listJournalsService(db, noEngineEnv, { id: "u1", role: "user" }, "i1", 20, 0);
    expect(res).toHaveLength(1);
    expect(repo.listJournals).toHaveBeenCalledWith(db, "i1", 20, 0);
  });

  it("returns journals for admin regardless of owner", async () => {
    repo.getInstanceOwner.mockResolvedValue("someone-else");
    repo.listJournals.mockResolvedValue([journal]);
    const res = await service.listJournalsService(db, noEngineEnv, { id: "admin", role: "admin" }, "i1", 10, 5);
    expect(res).toHaveLength(1);
    expect(repo.listJournals).toHaveBeenCalledWith(db, "i1", 10, 5);
  });
});
