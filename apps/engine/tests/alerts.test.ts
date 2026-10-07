import { describe, expect, it, vi } from "vitest";
import { journalFailure } from "../src/alerts";

type Row = Record<string, unknown>;

function fakeDb() {
  const run = vi.fn().mockResolvedValue(undefined);
  const values = vi.fn((row: Row) => ({ run }));
  const insert = vi.fn(() => ({ values }));
  return {
    db: { insert } as never,
    insert,
    values,
    run,
  };
}

describe("journalFailure", () => {
  it("inserts an error row with node id, message and extras", async () => {
    const { db, insert, values, run } = fakeDb();
    await journalFailure(db, {
      instanceId: "flow-x-tg_1",
      nodeId: "trigger.dormant",
      turn: 4,
      error: "connection resolve failed",
      extra: { connection: "prod-db" },
    });
    expect(insert).toHaveBeenCalledTimes(1);
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        instanceId: "flow-x-tg_1",
        nodeId: "trigger.dormant",
        success: 0,
        status: "error",
        error: "connection resolve failed",
        turn: 4,
        outputJson: JSON.stringify({ connection: "prod-db" }),
      }),
    );
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("defaults turn to 0 and tolerates no extras", async () => {
    const { db, values } = fakeDb();
    await journalFailure(db, { instanceId: "i", nodeId: "cron.queue.failed", error: "boom" });
    expect(values).toHaveBeenCalledWith(expect.objectContaining({ turn: 0, outputJson: "{}" }));
  });

  it("never throws when the db write rejects", async () => {
    const run = vi.fn().mockRejectedValue(new Error("d1 down"));
    const db = { insert: () => ({ values: () => ({ run }) }) } as never;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      journalFailure(db, { instanceId: "i", nodeId: "trigger.failed", error: "x" }),
    ).resolves.toBeUndefined();
    warn.mockRestore();
  });

  it("never throws when insert itself throws", async () => {
    const db = {
      insert() {
        throw new Error("drizzle exploded");
      },
    } as never;
    await expect(journalFailure(db, { instanceId: "i", nodeId: "x", error: "y" })).resolves.toBeUndefined();
  });
});
