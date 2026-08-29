import { describe, it, expect, vi, beforeEach } from "vitest";
import * as service from "../src/modules/records/record.service";
import type { ApiDb } from "../src/db/client";

const repo = vi.hoisted(() => ({
  createRecord: vi.fn(),
  listRecords: vi.fn(),
}));

vi.mock("../src/modules/records/record.repo", () => repo);

const db = {} as ApiDb;
const record = { id: "r1", ownerId: "u1", kind: "conversation", createdAt: "" };

describe("record.service", () => {
  beforeEach(() => {
    for (const k of Object.keys(repo)) (repo as any)[k].mockReset();
  });

  it("createRecord sets payload and owner to caller", async () => {
    repo.createRecord.mockResolvedValue(record);
    await service.createRecordService(db, { id: "u1", role: "user" }, { kind: "conversation", payload: { hi: 1 } });
    expect(repo.createRecord).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ ownerId: "u1", kind: "conversation", payload: { hi: 1 } }),
    );
  });

  it("listRecords passes owner id and optional kind filter", async () => {
    repo.listRecords.mockResolvedValue([record]);
    await service.listRecordsService(db, { id: "u1", role: "user" }, "conversation");
    expect(repo.listRecords).toHaveBeenCalledWith(db, "u1", "conversation");

    repo.listRecords.mockClear();
    await service.listRecordsService(db, { id: "u1", role: "user" });
    expect(repo.listRecords).toHaveBeenCalledWith(db, "u1", undefined);
  });
});
