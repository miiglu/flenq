import { describe, it, expect } from "vitest";
import { DatabaseSync } from "node:sqlite";
import {
  type SqlLike,
  ensureSchemaSql,
  platformStoreSql,
  createTableSql,
  listTablesSql,
  usageSql,
  getTableSql,
  dropTableSql,
  listRowsSql,
  deleteRowSql,
  inferColumns,
  validateTableName,
  validateColumns,
  executeSqlConsole,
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

  it("validateColumns normalizes primary/unique/default and required implication", () => {
    const cols = validateColumns([
      { name: "email", type: "text", primary: true, default: "x" },
      { name: "code", type: "text", unique: true },
      { name: "age", type: "number", default: 0 },
      { name: "meta", type: "json", default: {} },
    ]);
    expect(cols[0]).toEqual({ name: "email", type: "text", required: true, primary: true, unique: true, default: "x" });
    expect(cols[1]).toEqual({ name: "code", type: "text", required: false, unique: true });
    expect(cols[2]).toEqual({ name: "age", type: "number", required: false, default: 0 });
    expect(cols[3]).toEqual({ name: "meta", type: "json", required: false, default: {} });
    // primary implies required + unique
    const pk = validateColumns([{ name: "id", type: "text", primary: true }]);
    expect(pk[0].required).toBe(true);
    expect(pk[0].unique).toBe(true);
  });

  it("enforces NOT NULL and applies DEFAULT on insert", async () => {
    const sql = memStore();
    createTableSql(sql, "o1", "t", [
      { name: "email", type: "text", required: true },
      { name: "status", type: "text", default: "open" },
      { name: "score", type: "number", default: 0 },
    ]);
    // missing required -> throws
    await expect(platformStoreSql(sql, { ownerId: "o1", tableName: "t", operation: "insert", values: {} })).rejects.toThrow(/required/i);
    await expect(platformStoreSql(sql, { ownerId: "o1", tableName: "t", operation: "insert", values: { email: "" } })).rejects.toThrow(/required/i);
    await expect(platformStoreSql(sql, { ownerId: "o1", tableName: "t", operation: "insert", values: { email: "   " } })).rejects.toThrow(/required/i);
    // whitespace-only treated as empty
    const ins = await platformStoreSql(sql, { ownerId: "o1", tableName: "t", operation: "insert", values: { email: "a@b.c" } });
    expect(ins.storedRow).toMatchObject({ email: "a@b.c", status: "open", score: 0 });
    const page = listRowsSql(sql, "o1", "t");
    expect(page.rows[0].data).toMatchObject({ email: "a@b.c", status: "open", score: 0 });
    // explicit value overrides default
    const ins2 = await platformStoreSql(sql, { ownerId: "o1", tableName: "t", operation: "insert", values: { email: "b@b.c", status: "closed" } });
    expect(ins2.storedRow).toMatchObject({ status: "closed" });
  });

  it("enforces UNIQUE and PRIMARY uniqueness on insert, leaves inferred tables free-form", async () => {
    const sql = memStore();
    createTableSql(sql, "o1", "t", [
      { name: "code", type: "text", unique: true },
      { name: "pk", type: "text", primary: true },
    ]);
    await platformStoreSql(sql, { ownerId: "o1", tableName: "t", operation: "insert", values: { code: "A", pk: "1" } });
    await expect(platformStoreSql(sql, { ownerId: "o1", tableName: "t", operation: "insert", values: { code: "A", pk: "2" } })).rejects.toThrow(/must be unique/i);
    await expect(platformStoreSql(sql, { ownerId: "o1", tableName: "t", operation: "insert", values: { code: "B", pk: "1" } })).rejects.toThrow(/PRIMARY KEY/i);
    // inferred table (no definition) does not enforce
    await platformStoreSql(sql, { ownerId: "o1", tableName: "free", operation: "insert", values: { code: "A" } });
    await platformStoreSql(sql, { ownerId: "o1", tableName: "free", operation: "insert", values: { code: "A" } });
    expect(listRowsSql(sql, "o1", "free").total).toBe(2);
  });

  it("enforces constraints on update (merged row, uniqueness excludes self, required)", async () => {
    const sql = memStore();
    createTableSql(sql, "o1", "t", [
      { name: "email", type: "text", required: true },
      { name: "code", type: "text", unique: true },
      { name: "note", type: "text", default: "hi" },
    ]);
    const a = await platformStoreSql(sql, { ownerId: "o1", tableName: "t", operation: "insert", values: { email: "a@b.c", code: "A" } });
    const b = await platformStoreSql(sql, { ownerId: "o1", tableName: "t", operation: "insert", values: { email: "b@b.c", code: "B" } });
    // updating B to A's code should fail (excludes self check)
    await expect(
      platformStoreSql(sql, { ownerId: "o1", tableName: "t", operation: "update", where: JSON.stringify({ code: "B" }), values: { code: "A" } }),
    ).rejects.toThrow(/must be unique/i);
    // updating B's code to itself (no change) should succeed — self excluded
    const updSelf = await platformStoreSql(sql, {
      ownerId: "o1",
      tableName: "t",
      operation: "update",
      where: JSON.stringify({ code: "B" }),
      values: { note: "updated" },
    });
    expect(updSelf.storedRow).toMatchObject({ email: "b@b.c", code: "B", note: "updated" });
    // updating to empty required should fail even though default not set for email
    await expect(
      platformStoreSql(sql, { ownerId: "o1", tableName: "t", operation: "update", where: JSON.stringify({ code: "A" }), values: { email: "" } }),
    ).rejects.toThrow(/required/i);
  });

  it("validateColumns and createTableSql handle indexed flag and sync sqlite expression indexes", () => {
    const sql = memStore();
    const cols = validateColumns([
      { name: "email", type: "text", indexed: true },
      { name: "status", type: "text" },
    ]);
    expect(cols[0]).toMatchObject({ name: "email", indexed: true });
    expect(cols[1].indexed).toBeUndefined();
    const info = createTableSql(sql, "o1", "t", cols);
    expect(info.columns[0].indexed).toBe(true);
    // verify sqlite index exists in sqlite_master (expression index on json_extract)
    const idxRows = sql.exec("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='data_records'").toArray() as Array<{ name: string }>;
    expect(idxRows.map((r) => r.name)).toContain("idx_t_email");
    // re-define without indexed should drop it
    createTableSql(sql, "o1", "t", [{ name: "email", type: "text" }]);
    const after = sql.exec("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='data_records'").toArray() as Array<{ name: string }>;
    expect(after.map((r) => r.name)).not.toContain("idx_t_email");
  });

  describe("SQL console (executeSqlConsole — sqliteDO, scoped per owner, quota-aware)", () => {
    it("CREATE TABLE via SQL with PRIMARY KEY / NOT NULL / UNIQUE / DEFAULT / INDEXED", async () => {
      const sql = memStore();
      const res = await executeSqlConsole(sql, "o1", "CREATE TABLE leads (chat_id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, status TEXT DEFAULT 'open' INDEXED, score NUMBER DEFAULT 0)");
      expect(res.ok).toBe(true);
      const info = getTableSql(sql, "o1", "leads");
      expect(info?.columns).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: "chat_id", primary: true, required: true, unique: true }),
          expect.objectContaining({ name: "email", required: true, unique: true }),
          expect.objectContaining({ name: "status", default: "open", indexed: true }),
          expect.objectContaining({ name: "score", default: 0 }),
        ]),
      );
      const idx = sql.exec("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_leads_status'").toArray();
      expect(idx.length).toBe(1);
    });

    it("SELECT / INSERT / UPDATE / DELETE via SQL are owner-scoped and enforce constraints", async () => {
      const sql = memStore();
      await executeSqlConsole(sql, "o1", "CREATE TABLE t (code TEXT UNIQUE, note TEXT)");
      const ins = await executeSqlConsole(sql, "o1", "INSERT INTO t (code, note) VALUES ('A', 'hi')");
      expect(ins.ok).toBe(true);
      // unique violation via SQL should be surfaced as ok:false
      const dup = await executeSqlConsole(sql, "o1", "INSERT INTO t (code, note) VALUES ('A', 'dup')");
      expect(dup.ok).toBe(false);
      expect((dup as { error: string }).error).toMatch(/unique/i);
      // SELECT filtered
      const sel = await executeSqlConsole(sql, "o1", "SELECT * FROM t WHERE code = 'A' LIMIT 10");
      expect(sel.ok).toBe(true);
      expect((sel as { rows: unknown[] }).rows).toHaveLength(1);
      // isolation: other owner cannot see it
      const selOther = await executeSqlConsole(sql, "o2", "SELECT * FROM t WHERE code = 'A'");
      expect((selOther as { rows: unknown[] }).rows).toHaveLength(0);
      // UPDATE
      const upd = await executeSqlConsole(sql, "o1", "UPDATE t SET note = 'updated' WHERE code = 'A'");
      expect(upd.ok).toBe(true);
      const sel2 = await executeSqlConsole(sql, "o1", "SELECT note FROM t WHERE code = 'A'");
      expect((sel2 as { rows: unknown[] }).rows[0]).toMatchObject({ note: "updated" });
      // DELETE requires WHERE
      const delNoWhere = await executeSqlConsole(sql, "o1", "DELETE FROM t");
      expect(delNoWhere.ok).toBe(false);
      const del = await executeSqlConsole(sql, "o1", "DELETE FROM t WHERE code = 'A'");
      expect(del.ok).toBe(true);
      expect(listRowsSql(sql, "o1", "t").total).toBe(0);
    });

    it("CREATE INDEX / DROP INDEX via SQL toggles indexed flag (both modal and console)", async () => {
      const sql = memStore();
      await executeSqlConsole(sql, "o1", "CREATE TABLE t (status TEXT, email TEXT)");
      expect(getTableSql(sql, "o1", "t")?.columns.find((c) => c.name === "status")?.indexed).toBeUndefined();
      const add = await executeSqlConsole(sql, "o1", "CREATE INDEX ON t(status)");
      expect(add.ok).toBe(true);
      expect(getTableSql(sql, "o1", "t")?.columns.find((c) => c.name === "status")?.indexed).toBe(true);
      const also = await executeSqlConsole(sql, "o1", "CREATE INDEX idx_t_email ON t(email)");
      expect(getTableSql(sql, "o1", "t")?.columns.find((c) => c.name === "email")?.indexed).toBe(true);
      const drop = await executeSqlConsole(sql, "o1", "DROP INDEX ON t(status)");
      expect(drop.ok).toBe(true);
      expect(getTableSql(sql, "o1", "t")?.columns.find((c) => c.name === "status")?.indexed).toBeUndefined();
    });

    it("rejects multiple statements and unsupported SQL", async () => {
      const sql = memStore();
      const multi = await executeSqlConsole(sql, "o1", "SELECT * FROM t; SELECT * FROM t");
      expect(multi.ok).toBe(false);
      expect((multi as { error: string }).error).toMatch(/Only one statement/i);
      const bad = await executeSqlConsole(sql, "o1", "VACUUM");
      expect(bad.ok).toBe(false);
    });

    it("DROP TABLE via SQL removes definition, rows and its indexes", async () => {
      const sql = memStore();
      await executeSqlConsole(sql, "o1", "CREATE TABLE t (a TEXT INDEXED)");
      await executeSqlConsole(sql, "o1", "INSERT INTO t (a) VALUES ('1')");
      const drop = await executeSqlConsole(sql, "o1", "DROP TABLE t");
      expect(drop.ok).toBe(true);
      expect(getTableSql(sql, "o1", "t")).toBeNull();
      const idx = sql.exec("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_t_a'").toArray();
      expect(idx.length).toBe(0);
    });
  });
});
describe("usageSql (quota snapshot for the rail Database card)", () => {
  it("reports bytes used, the 10 GB cap, and table/row totals per owner", async () => {
    const sql = memStore();
    createTableSql(sql, "o1", "orders", [{ name: "id", type: "number" }]);
    await platformStoreSql(sql, { ownerId: "o1", tableName: "orders", operation: "insert", values: { id: 1 } });
    await platformStoreSql(sql, { ownerId: "o1", tableName: "notes", operation: "insert", values: { text: "hi" } });

    const u = usageSql(sql, "o1");
    expect(u.quotaBytes).toBe(10 * 1024 * 1024 * 1024);
    expect(u.bytesUsed).toBeGreaterThan(0);
    expect(u.tables).toBe(2);
    expect(u.rows).toBe(2);

    // owner scoping: another owner sees a clean slate
    expect(usageSql(sql, "o2")).toEqual({ bytesUsed: 0, quotaBytes: 10 * 1024 * 1024 * 1024, tables: 0, rows: 0 });
  });
});
