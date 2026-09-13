import { describe, it, expect } from "vitest";
import { DatabaseSync } from "node:sqlite";
import {
  type SqlLike,
  ensureSchemaSql,
  platformStoreSql,
  createTableSql,
  listTablesSql,
  getTableSql,
  dropTableSql,
  listRowsSql,
  deleteRowSql,
  inferColumns,
  validateTableName,
  validateColumns,
} from "../src/adapters/platform-store";

function memStore(): SqlLike {
  const db = new DatabaseSync(":memory:");
  const sql: SqlLike = {
    exec(query: string, ...params: unknown[]) {
      const stmt = db.prepare(query);
      const rows = stmt.all(...(params as never[])) as Array<Record<string, unknown>>;
      return { toArray: () => rows };
    },
  };
  ensureSchemaSql(sql);
  return sql;
}

describe("platform table definitions + schema browser (node:sqlite in-memory)", () => {
  it("validates table + column names and column types", () => {
    expect(validateTableName("orders")).toBe("orders");
    expect(() => validateTableName("bad name")).toThrow(/Invalid name/);
    expect(() => validateTableName("1starts-with-digit")).toThrow(/Invalid name/);
    expect(() => validateTableName("")).toThrow(/Invalid name/);

    const cols = validateColumns([
      { name: "email", type: "text", required: true },
      { name: "amount", type: "number" },
    ]);
    expect(cols).toEqual([
      { name: "email", type: "text", required: true },
      { name: "amount", type: "number", required: false },
    ]);
    expect(() => validateColumns([{ name: "a", type: "int" }])).toThrow(/Invalid column type/);
    expect(() => validateColumns([{ name: "a" }, { name: "a" }])).toThrow(/Duplicate column/);
  });

  it("create + get + list round-trips a definition with row counts", async () => {
    const sql = memStore();
    createTableSql(sql, "o1", "orders", [
      { name: "id", type: "number", required: true },
      { name: "note", type: "text" },
    ]);
    const info = getTableSql(sql, "o1", "orders");
    expect(info).toMatchObject({ name: "orders", defined: true, rowCount: 0 });
    expect(info?.columns[0]).toMatchObject({ name: "id", type: "number", required: true });

    await platformStoreSql(sql, { ownerId: "o1", tableName: "orders", operation: "insert", values: { id: 1, note: "hi" } });
    expect(getTableSql(sql, "o1", "orders")?.rowCount).toBe(1);

    const list = listTablesSql(sql, "o1");
    expect(list.tables).toHaveLength(1);
    expect(list.tables[0]).toMatchObject({ name: "orders", defined: true, rowCount: 1 });

    expect(getTableSql(sql, "o2", "orders")).toBeNull();
  });

  it("shows flow-written (undefined) tables as inferred, with a runtime count", async () => {
    const sql = memStore();
    await platformStoreSql(sql, { ownerId: "o1", tableName: "leads", operation: "insert", values: { email: "a@b.c" } });
    const list = listTablesSql(sql, "o1");
    expect(list.tables).toEqual([{ name: "leads", defined: false, columns: [], rowCount: 1 }]);
    expect(getTableSql(sql, "o1", "leads")).toMatchObject({ name: "leads", defined: false, rowCount: 1 });
    expect(getTableSql(sql, "o1", "missing")).toBeNull();
  });

  it("createTableSql re-defines an existing table idempotently", () => {
    const sql = memStore();
    createTableSql(sql, "o1", "t", [{ name: "a", type: "text" }]);
    const updated = createTableSql(sql, "o1", "t", [{ name: "b", type: "number" }]);
    expect(updated.columns).toEqual([{ name: "b", type: "number", required: false }]);
  });

  it("pages rows newest-first with a total", async () => {
    const sql = memStore();
    for (let i = 1; i <= 25; i++) {
      await platformStoreSql(sql, { ownerId: "o1", tableName: "t", operation: "insert", values: { n: i } });
    }
    const page1 = listRowsSql(sql, "o1", "t", 10, 0);
    expect(page1.total).toBe(25);
    expect(page1.rows).toHaveLength(10);
    expect((page1.rows[0].data as { n: number }).n).toBe(25);

    const page3 = listRowsSql(sql, "o1", "t", 10, 20);
    expect(page3.rows).toHaveLength(5);
    expect((page3.rows[4].data as { n: number }).n).toBe(1);
  });

  it("deleteRowSql removes a row, is idempotent, and validates ids", async () => {
    const sql = memStore();
    const ins = await platformStoreSql(sql, { ownerId: "o1", tableName: "t", operation: "insert", values: { a: 1 } });
    expect(ins.id).toBeDefined();
    expect(deleteRowSql(sql, "o1", "t", String(ins.id))).toEqual({ affected: 1 });
    expect(deleteRowSql(sql, "o1", "t", String(ins.id))).toEqual({ affected: 0 });
    expect(listRowsSql(sql, "o1", "t").total).toBe(0);
    expect(() => deleteRowSql(sql, "o1", "t", "abc")).toThrow(/Invalid row id/);
  });

  it("platformStoreSql returns the stored row for data_change events (insert/update full merge + delete)", async () => {
    const sql = memStore();
    const ins = await platformStoreSql(sql, { ownerId: "o1", tableName: "t", operation: "insert", values: { id: 1, note: "hi" } });
    expect(ins.storedRow).toEqual({ id: 1, note: "hi" });

    // update returns the FULL merged row, not just the delta
    const upd = await platformStoreSql(sql, { ownerId: "o1", tableName: "t", operation: "update", where: JSON.stringify({ id: 1 }), values: { status: "done" } });
    expect(upd).toMatchObject({ affected: 1 });
    expect(upd.storedRow).toEqual({ id: 1, note: "hi", status: "done" });

    // delete returns the removed row so fireChangeEvents can carry it in the event
    const del = await platformStoreSql(sql, { ownerId: "o1", tableName: "t", operation: "delete", where: JSON.stringify({ id: 1 }) });
    expect(del).toMatchObject({ affected: 1 });
    expect(del.storedRow).toEqual({ id: 1, note: "hi", status: "done" });

    // no-match operations carry no row
    expect(await platformStoreSql(sql, { ownerId: "o1", tableName: "t", operation: "delete", where: JSON.stringify({ id: 999 }) })).toEqual({ affected: 0 });
  });

  it("dropTableSql removes the definition and rows, leaving other owners untouched", async () => {
    const sql = memStore();
    createTableSql(sql, "o1", "t", [{ name: "a", type: "text" }]);
    await platformStoreSql(sql, { ownerId: "o1", tableName: "t", operation: "insert", values: { a: 1 } });
    await platformStoreSql(sql, { ownerId: "o2", tableName: "t", operation: "insert", values: { a: 2 } });
    expect(dropTableSql(sql, "o1", "t")).toEqual({ ok: true, removed: 1 });
    expect(getTableSql(sql, "o1", "t")).toBeNull();
    expect(getTableSql(sql, "o2", "t")?.rowCount).toBe(1);
  });

  it("inferColumns derives types from sample rows", () => {
    const cols = inferColumns([
      { name: "Ada", active: true, score: 100, tags: ["a"], joined: "2024-01-01T00:00:00Z" },
      { name: "Bob", active: false, score: 0, tags: [], joined: "n/a" },
    ]);
    const byName = Object.fromEntries(cols.map((c) => [c.name, c.type]));
    expect(byName).toMatchObject({ name: "text", active: "boolean", score: "number", tags: "json", joined: "datetime" });
    expect(cols.map((c) => c.name)).toEqual(["active", "joined", "name", "score", "tags"]);
  });
});