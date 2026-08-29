import { describe, it, expect, vi, beforeEach } from "vitest";
import * as service from "../src/modules/templates/template.service";
import { HttpError } from "../src/lib/errors";
import type { ApiDb } from "../src/db/client";

const repo = vi.hoisted(() => ({
  findLiveByNiche: vi.fn(),
  createTemplate: vi.fn(),
  getTemplate: vi.fn(),
  updateTemplateStatus: vi.fn(),
  listTemplates: vi.fn(),
}));

vi.mock("../src/modules/templates/template.repo", () => repo);

const db = {} as ApiDb;

const template = { id: "t1", developerId: "dev1", niche: "health", version: "1.0", priceMonthly: 1000, status: "pending" };
const agent = { id: "a1", ownerId: "dev1", name: "x", createdAt: "", updatedAt: "" };

describe("template.service", () => {
  beforeEach(() => {
    for (const k of Object.keys(repo)) (repo as any)[k].mockReset();
  });

  it("createTemplate rejects 409 when niche already live (FCFS)", async () => {
    repo.findLiveByNiche.mockResolvedValue(template);
    await expect(
      service.createTemplateService(db, { id: "dev1", role: "developer" }, { agentId: "a1", niche: "health", version: "1.0", priceMonthly: 1000 }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("createTemplate rejects 404 when agent missing", async () => {
    repo.findLiveByNiche.mockResolvedValue(null);
    // the fake db.select().from(agents) must return [] — we mock db to return no agents
    const fakeDb = {
      select: () => ({ from: () => ({ where: () => ({ limit: () => Promise.resolve([]) }) }) }),
    } as unknown as ApiDb;
    await expect(
      service.createTemplateService(fakeDb, { id: "dev1", role: "developer" }, { agentId: "nx", niche: "fintech", version: "1.0", priceMonthly: 1000 }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("createTemplate rejects 403 when not owner of agent and not admin", async () => {
    repo.findLiveByNiche.mockResolvedValue(null);
    const fakeDb = {
      select: () => ({ from: () => ({ where: () => ({ limit: () => Promise.resolve([agent]) }) }) }),
    } as unknown as ApiDb;
    await expect(
      service.createTemplateService(fakeDb, { id: "other", role: "developer" }, { agentId: "a1", niche: "fintech", version: "1.0", priceMonthly: 1000 }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("createTemplate succeeds as owner and calls repo.createTemplate with pending status", async () => {
    repo.findLiveByNiche.mockResolvedValue(null);
    repo.createTemplate.mockResolvedValue(template);
    const fakeDb = {
      select: () => ({ from: () => ({ where: () => ({ limit: () => Promise.resolve([agent]) }) }) }),
    } as unknown as ApiDb;
    const res = await service.createTemplateService(fakeDb, { id: "dev1", role: "developer" }, { agentId: "a1", niche: "fintech", version: "1.0", priceMonthly: 1000 });
    expect(res.status).toBe("pending");
    expect(repo.createTemplate).toHaveBeenCalledWith(fakeDb, expect.objectContaining({ developerId: "dev1", priceMonthly: 1000 }));
  });

  it("approveTemplate requires templates:approve permission", async () => {
    await expect(
      service.approveTemplateService(db, { id: "dev1", role: "developer" }, "t1", "live"),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("approveTemplate rejects 404 for missing template", async () => {
    repo.getTemplate.mockResolvedValue(null);
    await expect(
      service.approveTemplateService(db, { id: "admin", role: "admin" }, "nx", "live"),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("approveTemplate rejects 409 if another live template occupies niche", async () => {
    repo.getTemplate.mockResolvedValue(template);
    repo.findLiveByNiche.mockResolvedValue({ ...template, id: "t2" });
    await expect(
      service.approveTemplateService(db, { id: "admin", role: "admin" }, "t1", "live"),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("approveTemplate approves own id live", async () => {
    repo.getTemplate.mockResolvedValue(template);
    repo.findLiveByNiche.mockResolvedValue({ ...template, id: "t1" });
    repo.updateTemplateStatus.mockResolvedValue({ ...template, status: "live" });
    const res = await service.approveTemplateService(db, { id: "admin", role: "admin" }, "t1", "live");
    expect(res.status).toBe("live");
  });
});
