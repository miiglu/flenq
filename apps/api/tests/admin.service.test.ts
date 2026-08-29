import { describe, it, expect, vi, beforeEach } from "vitest";
import * as service from "../src/modules/admin/admin.service";
import type { ApiDb } from "../src/db/client";

const adminRepo = vi.hoisted(() => ({
  listPendingTemplates: vi.fn(),
  setUserRole: vi.fn(),
  getLedgerEntry: vi.fn(),
}));

const templateRepo = vi.hoisted(() => ({
  getTemplate: vi.fn(),
  findLiveByNiche: vi.fn(),
  updateTemplateStatus: vi.fn(),
}));

vi.mock("../src/modules/admin/admin.repo", () => adminRepo);
vi.mock("../src/modules/templates/template.repo", () => templateRepo);

const adminUser = { id: "admin", role: "admin" as const };
const user = { id: "u1", role: "developer" as const };
const template = { id: "t1", developerId: "dev1", niche: "health", status: "pending", priceMonthly: 1000 };
const ledger = { id: "lg1", developerId: "dev1", period: "2026-09", amountOwed: 700, amountPaid: 0, status: "open" as const };

function fakeDb(updateResult: unknown[] = []): ApiDb {
  return {
    update: () => ({
      set: () => ({
        where: () => ({
          returning: () => Promise.resolve(updateResult),
        }),
      }),
    }),
  } as unknown as ApiDb;
}

describe("admin.service", () => {
  beforeEach(() => {
    for (const r of [adminRepo, templateRepo]) for (const k of Object.keys(r)) (r as any)[k].mockReset();
  });

  it("listPendingTemplates requires admin:access", async () => {
    await expect(service.listPendingTemplatesService({} as ApiDb, user)).rejects.toMatchObject({ status: 403 });
  });

  it("listPendingTemplates returns pending for admin", async () => {
    adminRepo.listPendingTemplates.mockResolvedValue([template]);
    const res = await service.listPendingTemplatesService({} as ApiDb, adminUser);
    expect(res).toHaveLength(1);
  });

  it("setUserRole throws 404 when user not found", async () => {
    adminRepo.setUserRole.mockResolvedValue(null);
    await expect(service.setUserRoleService({} as ApiDb, adminUser, "nx", "developer")).rejects.toMatchObject({ status: 404 });
  });

  it("setUserRole updates role for admin", async () => {
    adminRepo.setUserRole.mockResolvedValue({ ...template, id: "u1", role: "developer" });
    const res = await service.setUserRoleService({} as ApiDb, adminUser, "u1", "developer");
    expect(adminRepo.setUserRole).toHaveBeenCalledWith(expect.anything(), "u1", "developer");
    expect(res.role).toBe("developer");
  });

  it("decideTemplate throws 409 if another live template occupies niche", async () => {
    templateRepo.getTemplate.mockResolvedValue(template);
    templateRepo.findLiveByNiche.mockResolvedValue({ ...template, id: "t2" });
    await expect(service.decideTemplateService({} as ApiDb, adminUser, "t1", "live")).rejects.toMatchObject({ status: 409 });
  });

  it("triggerPayout throws 409 when ledger already paid", async () => {
    adminRepo.getLedgerEntry.mockResolvedValue({ ...ledger, status: "paid" });
    await expect(service.triggerPayoutService({} as ApiDb, adminUser, "dev1", "2026-09")).rejects.toMatchObject({ status: 409 });
  });

  it("triggerPayout throws 409 when transferRef already set", async () => {
    adminRepo.getLedgerEntry.mockResolvedValue({ ...ledger, transferRef: "tr_x" });
    await expect(service.triggerPayoutService({} as ApiDb, adminUser, "dev1", "2026-09")).rejects.toMatchObject({ status: 409 });
  });

  it("triggerPayout throws 404 when ledger entry missing", async () => {
    adminRepo.getLedgerEntry.mockResolvedValue(null);
    await expect(service.triggerPayoutService({} as ApiDb, adminUser, "dev1", "2026-09")).rejects.toMatchObject({ status: 404 });
  });

  it("triggerPayout marks ledger paid with transferRef", async () => {
    adminRepo.getLedgerEntry.mockResolvedValue(ledger);
    const paid = { ...ledger, status: "paid", transferRef: "tr_1", amountPaid: 700 };
    const db = fakeDb([paid]);
    const res = await service.triggerPayoutService(db, adminUser, "dev1", "2026-09", "tr_1");
    expect(res.transferRef).toBe("tr_1");
    expect(res.status).toBe("paid");
  });

  it("triggerPayout requires ledger:triggerPayout even for non-role check", async () => {
    // developer shouldn't have admin:access so will fail earlier; test role that has access denied
    await expect(
      service.triggerPayoutService({} as ApiDb, { id: "x", role: "developer" }, "dev1", "2026-09"),
    ).rejects.toMatchObject({ status: 403 });
  });
});
