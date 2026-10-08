import { describe, it, expect, vi, beforeEach } from "vitest";
import { recordDbEvent } from "../src/dbEvents";
import { dbEvents } from "../src/db/schema";
import type { EngineDb } from "../src/db/client";

const flush = () => new Promise((r) => setTimeout(r, 0));

function stubDb(run: ReturnType<typeof vi.fn>) {
  const values = vi.fn().mockReturnValue({ run });
  const insert = vi.fn().mockReturnValue({ values });
  return { db: { insert } as unknown as EngineDb, insert, values };
}

describe("dbEvents.recordDbEvent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("inserts one trail row with the mapped values", async () => {
    const run = vi.fn().mockResolvedValue(undefined);
    const { db, insert, values } = stubDb(run);
    recordDbEvent(db, { ownerId: "u1", connection: "p1", action: "create_table", tableName: "orders", ok: true });
    await flush();
    expect(insert).toHaveBeenCalledWith(dbEvents);
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId: "u1",
        connection: "p1",
        action: "create_table",
        tableName: "orders",
        ok: 1,
        error: null,
      }),
    );
    expect(run).toHaveBeenCalledOnce();
  });

  it("defaults connection to the built-in platform store and ok to 0 on failure", async () => {
    const run = vi.fn().mockResolvedValue(undefined);
    const { values } = stubDb(run);
    recordDbEvent({ insert: vi.fn().mockReturnValue({ values }) } as unknown as EngineDb, {
      action: "sql",
      ok: false,
      error: "boom",
    });
    await flush();
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({ connection: "platform", ok: 0, error: "boom", tableName: null }),
    );
  });

  it("never throws when the insert rejects", async () => {
    const run = vi.fn().mockRejectedValue(new Error("d1 down"));
    const { db, values } = stubDb(run);
    expect(() => recordDbEvent(db, { action: "query" })).not.toThrow();
    await flush();
    expect(values).toHaveBeenCalledOnce();
  });

  it("never throws when the db itself is broken", () => {
    const db = {
      insert: vi.fn(() => {
        throw new Error("binding gone");
      }),
    } as unknown as EngineDb;
    expect(() => recordDbEvent(db, { action: "query" })).not.toThrow();
  });
});
