import { describe, it, expect } from "vitest";
import { buildPlatformWhere } from "../src/adapters/platform-store";

describe("buildPlatformWhere (platform SQL builder)", () => {
  it("scopes by owner + table and a numeric record id", () => {
    const w = buildPlatformWhere("owner-1", "t1", "42");
    expect(w.clause).toBe("owner_id = ? AND table_name = ? AND id = ?");
    expect(w.params).toEqual(["owner-1", "t1", 42]);
  });

  it("filters by JSON fields with allow-listed keys", () => {
    const w = buildPlatformWhere("owner-1", "t1", JSON.stringify({ status: "open", n: 3 }));
    expect(w.clause).toBe(
      "owner_id = ? AND table_name = ? AND json_extract(record_json, '$.status') = ? AND json_extract(record_json, '$.n') = ?",
    );
    expect(w.params).toEqual(["owner-1", "t1", "open", 3]);
  });

  it("rejects invalid field names (SQL injection guard)", () => {
    expect(() => buildPlatformWhere("o", "t", JSON.stringify({ "a;b": 1 }))).toThrow(/Invalid filter field/);
    expect(() => buildPlatformWhere("o", "t", JSON.stringify({ "a drop table": 1 }))).toThrow(/Invalid filter field/);
    expect(() => buildPlatformWhere("o", "t", JSON.stringify({ "a) or 1=1": 1 }))).toThrow(/Invalid filter field/);
  });

  it("rejects non-object / non-id where", () => {
    expect(() => buildPlatformWhere("o", "t", "abc")).toThrow();
    expect(() => buildPlatformWhere("o", "t", "[1,2]")).toThrow(/must be an object/);
  });
});

import { planWatchEvents } from "../src/adapters/platform-store";

describe("planWatchEvents (platform data_change firing)", () => {
  const watches = [
    { tableName: "users", instanceId: "inst-1", changeType: "any" as const },
    { tableName: "users", instanceId: "inst-2", changeType: "insert" as const },
    { tableName: "orders", instanceId: "inst-3", changeType: "any" as const },
    { tableName: "teams", instanceId: "inst-4", changeType: "update" as const },
    { tableName: "teams", instanceId: "inst-5", changeType: "delete" as const },
  ];

  it("fires 'any' watchers on insert/update/delete, in the PollTrigger payload shape", () => {
    const events = planWatchEvents(watches, "users", "insert", { email: "a@b.c" });
    expect(events).toHaveLength(2);
    expect(events.map((e) => e.instanceId).sort()).toEqual(["inst-1", "inst-2"]);
    expect(events[0].payload).toMatchObject({
      table: "users",
      connection: "platform",
      kind: "insert",
      count: 1,
      row: { email: "a@b.c" },
      rows: [{ email: "a@b.c" }],
    });
  });

  it("respects typed change interest (delete only matches 'any' + 'delete')", () => {
    const events = planWatchEvents(watches, "teams", "delete", null);
    expect(events.map((e) => e.instanceId)).toEqual(["inst-5"]);
  });

  it("matches specific operation watchers", () => {
    const events = planWatchEvents(watches, "teams", "update", { id: 2 });
    expect(events.map((e) => e.instanceId)).toEqual(["inst-4"]);
  });

  it("no watchers for an unwatched table", () => {
    expect(planWatchEvents(watches, "ghost", "insert", {})).toEqual([]);
  });

  it("delete events carry the removed row when the caller captured it", () => {
    const events = planWatchEvents([{ tableName: "users", instanceId: "i", changeType: "any" }], "users", "delete", { id: 7, email: "gone@x.c" });
    expect(events[0].payload).toMatchObject({ kind: "delete", row: { id: 7, email: "gone@x.c" }, rows: [{ id: 7, email: "gone@x.c" }] });
  });

  it("delete events with no captured row still fire (null row, empty rows)", () => {
    const events = planWatchEvents([{ tableName: "users", instanceId: "i", changeType: "any" }], "users", "delete", null);
    expect(events[0].payload).toMatchObject({ kind: "delete", row: null, rows: [] });
  });
});
