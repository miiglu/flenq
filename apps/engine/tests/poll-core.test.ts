import { describe, it, expect } from "vitest";
import {
  buildBaselineSql,
  buildDeltaSql,
  greatestCursor,
  ident,
  nextAlarmAt,
  validatePollChangeType,
  watermarkColumn,
} from "../src/poll/poll-core";

describe("poll-core watermark SQL", () => {
  it("baseline reads newest-first without a cursor", () => {
    const q = buildBaselineSql("orders", "id");
    expect(q.text).toContain('FROM "orders"');
    expect(q.text).toContain('ORDER BY "id" DESC');
    expect(q.params).toEqual([]);
  });

  it("delta reads rows strictly past the cursor, oldest-new first, parameterized", () => {
    const q = buildDeltaSql("postgres", "orders", "id", 200, 7);
    expect(q.text).toContain('WHERE "id" > $1');
    expect(q.text).toContain('ORDER BY "id" ASC');
    expect(q.params).toEqual([7]);
  });

  it("uses ? placeholders for mysql", () => {
    const q = buildDeltaSql("mysql", "orders", "id", 200, 7);
    expect(q.text).toEqual('SELECT * FROM "orders" WHERE "id" > ? ORDER BY "id" ASC LIMIT 200');
    expect(q.params).toEqual([7]);
  });

  it("rejects injection-shaped identifiers", () => {
    expect(() => ident('x" ; DROP TABLE users', "table")).toThrow(/Invalid table name/);
    expect(() => buildDeltaSql("postgres", "users", "id) OR 1=1", 10, 0)).toThrow(/Invalid column name/);
  });
});

describe("poll-core cursor math", () => {
  it("defaults the watermark column to id", () => {
    expect(watermarkColumn({})).toBe("id");
    expect(watermarkColumn({ watermark: " updated_at " })).toBe("updated_at");
  });

  it("takes the max numeric watermark", () => {
    expect(greatestCursor([{ id: 3 }, { id: 9 }, { id: 5 }], "id", null)).toBe(9);
  });

  it("falls back when no rows carry the watermark", () => {
    expect(greatestCursor([], "id", 4)).toBe(4);
    expect(greatestCursor([{ other: 1 }], "id", 4)).toBe(4);
  });

  it("alarm delay clamps to a 10s floor", () => {
    expect(nextAlarmAt(1_000, 5)).toBe(11_000);
    expect(nextAlarmAt(1_000, 60)).toBe(61_000);
  });
});

describe("poll-core changeType guard", () => {
  it("accepts any/insert (poll only detects added rows)", () => {
    expect(() => validatePollChangeType("any")).not.toThrow();
    expect(() => validatePollChangeType("insert")).not.toThrow();
    expect(() => validatePollChangeType(undefined)).not.toThrow();
  });

  it("rejects update/delete — there is no watermark signal for edits or removals", () => {
    expect(() => validatePollChangeType("update")).toThrow(/added rows/);
    expect(() => validatePollChangeType("delete")).toThrow(/added rows/);
  });
});