import { describe, it, expect, vi, beforeEach } from "vitest";
import * as service from "../src/modules/marketplace/marketplace.service";
import type { ApiDb } from "../src/db/client";

const repo = vi.hoisted(() => ({
  listSales: vi.fn(),
  listLedger: vi.fn(),
}));

vi.mock("../src/modules/marketplace/marketplace.repo", () => repo);

const db = {} as ApiDb;
const sale = { id: "s1", developerId: "dev1", templateId: "t1", amount: 1000, createdAt: "" };

describe("marketplace.service", () => {
  beforeEach(() => {
    for (const k of Object.keys(repo)) (repo as any)[k].mockReset();
  });

  it("listSales forbids querying another developer without read:all", async () => {
    await expect(
      service.listSalesService(db, { id: "dev1", role: "developer" }, "dev2"),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("listSales scopes to own id for non-read:all without developer param", async () => {
    repo.listSales.mockResolvedValue([sale]);
    await service.listSalesService(db, { id: "dev1", role: "developer" });
    expect(repo.listSales).toHaveBeenCalledWith(db, "dev1");
  });

  it("listSales returns all for admin with no developer filter", async () => {
    repo.listSales.mockResolvedValue([sale]);
    await service.listSalesService(db, { id: "admin", role: "admin" });
    expect(repo.listSales).toHaveBeenCalledWith(db, undefined);
  });

  it("listLedger forbids querying another developer without ledger:read:all", async () => {
    await expect(
      service.listLedgerService(db, { id: "dev1", role: "developer" }, "dev2"),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("listLedger scopes to own id", async () => {
    repo.listLedger.mockResolvedValue([]);
    await service.listLedgerService(db, { id: "dev1", role: "developer" });
    expect(repo.listLedger).toHaveBeenCalledWith(db, "dev1");
  });
});
