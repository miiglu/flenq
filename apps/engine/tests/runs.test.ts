import { describe, it, expect, vi, beforeEach } from "vitest";
import { recordRun } from "../src/runs";
import { runs } from "../src/db/schema";
import type { EngineDb } from "../src/db/client";

const flush = () => new Promise((r) => setTimeout(r, 0));

const base = {
  instanceId: "inst-1",
  agentId: "agent-1",
  ownerId: "user-1",
  status: "error" as const,
  error: "boom",
  failedNode: "n_h1",
  turn: 2,
  durationMs: 123,
  startedAt: "2026-10-07T00:00:00.000Z",
};

function stubDb(run: ReturnType<typeof vi.fn>) {
  const values = vi.fn().mockReturnValue({ run });
  const insert = vi.fn().mockReturnValue({ values });
  return { db: { insert } as unknown as EngineDb, insert, values };
}

describe("runs.recordRun", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("inserts one runs row with the mapped values", async () => {
    const run = vi.fn().mockResolvedValue(undefined);
    const { db, insert, values } = stubDb(run);
    recordRun(db, base);
    await flush();
    expect(insert).toHaveBeenCalledWith(runs);
    expect(values).toHaveBeenCalledWith({
      instanceId: "inst-1",
      agentId: "agent-1",
      ownerId: "user-1",
      status: "error",
      error: "boom",
      failedNode: "n_h1",
      retries: 0,
      turn: 2,
      durationMs: 123,
      startedAt: "2026-10-07T00:00:00.000Z",
    });
    expect(run).toHaveBeenCalledOnce();
  });

  it("stamps the retry count onto the row", async () => {
    const run = vi.fn().mockResolvedValue(undefined);
    const { values } = stubDb(run);
    recordRun({ insert: vi.fn().mockReturnValue({ values }) } as unknown as EngineDb, { ...base, status: "success", retries: 3 });
    await flush();
    expect(values).toHaveBeenCalledWith(expect.objectContaining({ retries: 3 }));
  });

  it("nulls optional fields", async () => {
    const run = vi.fn().mockResolvedValue(undefined);
    const { values } = stubDb(run);
    recordRun({ insert: vi.fn().mockReturnValue({ values }) } as unknown as EngineDb, {
      instanceId: "inst-2",
      status: "success",
      turn: 0,
      durationMs: 5,
      startedAt: "2026-10-07T01:00:00.000Z",
    });
    await flush();
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: null, ownerId: null, error: null, failedNode: null }),
    );
  });

  it("never throws when the insert rejects", async () => {
    const run = vi.fn().mockRejectedValue(new Error("d1 down"));
    const { db, values } = stubDb(run);
    expect(() => recordRun(db, base)).not.toThrow();
    await flush();
    expect(values).toHaveBeenCalledOnce();
  });

  it("never throws when the db itself is broken", () => {
    const db = { insert: vi.fn(() => { throw new Error("binding gone"); }) } as unknown as EngineDb;
    expect(() => recordRun(db, base)).not.toThrow();
  });
});
