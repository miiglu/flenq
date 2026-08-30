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
