import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import {
  Theme,
  Stack,
  Button,
  InlineLoading,
  InlineNotification,
  Tag,
  Modal,
  TextInput,
  Checkbox,
  Dropdown,
  Table,
  TableHead,
  TableRow,
  TableHeader,
  TableBody,
  TableCell,
} from "@carbon/react";
import { Add, TrashCan, RowInsert, DataBase, ArrowLeft, ArrowRight } from "@carbon/icons-react";
import {
  listConnections,
  listDatabaseTables,
  getDatabaseTable,
  createDatabaseTable,
  dropDatabaseTable,
  listTableRows,
  insertTableRow,
  deleteTableRow,
  getDatabaseTrail,
} from "~/lib/api";
import { SqlConsole } from "~/components/database/SqlConsole";
import { DatabaseTrailCard } from "~/components/database/DatabaseTrailCard";
import { ContentWithRail } from "~/components/RightRail";
import type { ConnectionRecord, DatabaseTrail, DatabaseTableInfo, TableColumn, TableColumnType, TableRowRecord } from "~/lib/api";
import { buildExportContent, downloadFile, fetchAllRows } from "~/lib/export";
import type { ExportFormat } from "~/lib/export";
import { AppHeader } from "~/components/AppHeader";
import { DashboardNav } from "~/components/DashboardNav";
import { useAppTheme } from "~/lib/theme";
import { isAuthenticated } from "~/lib/auth";

export function meta() {
  return [{ title: "Flenq — Database" }];
}

const PAGE_SIZE = 20;

const TYPE_LABEL: Record<TableColumnType, string> = {
  text: "Text",
  number: "Number",
  boolean: "Boolean",
  datetime: "Datetime",
  json: "JSON",
};

const EXPORT_ITEMS: { id: ExportFormat; text: string }[] = [
  { id: "csv", text: "CSV (.csv)" },
  { id: "tsv", text: "TSV (.tsv)" },
  { id: "json", text: "JSON (.json)" },
  { id: "jsonl", text: "JSON Lines (.jsonl)" },
];

function sampleColumnType(rows: TableRowRecord[], key: string): TableColumnType {
  for (const r of rows) {
    const v = r.data[key];
    if (typeof v === "number") return "number";
    if (typeof v === "boolean") return "boolean";
    if (v && typeof v === "object") return "json";
    if (typeof v === "string") {
      if (/^\d{4}-\d{2}-\d{2}(T| )/.test(v)) return "datetime";
      return "text";
    }
  }
  return "text";
}

function cellValue(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** Render a column's stored default as editable text in the schema modal. */
function defaultDisplay(c: TableColumn): string {
  const d = c.default;
  if (d === null || d === undefined) return "";
  if (typeof d === "object") return JSON.stringify(d);
  return String(d);
}

function castColumn(v: string, type: TableColumnType): unknown {
  const t = v.trim();
  if (type === "number") {
    if (t === "") return undefined;
    const n = Number(t);
    if (Number.isNaN(n)) throw new Error("must be a number");
    return n;
  }
  if (type === "boolean") return v === "true" || v === "1";
  if (type === "json") {
    if (t === "") return undefined;
    try {
      return JSON.parse(t);
    } catch {
      throw new Error("must be valid JSON");
    }
  }
  return v;
}

export default function Database() {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useAppTheme();

  const [conns, setConns] = useState<{ id: string; name: string }[]>([]);
  const [connId, setConnId] = useState("platform");
  const [newDbName, setNewDbName] = useState("");
  const [tables, setTables] = useState<DatabaseTableInfo[]>([]);
  const [tablesLoading, setTablesLoading] = useState(true);
  const [selected, setSelected] = useState<DatabaseTableInfo | null>(null);
  const [rows, setRows] = useState<TableRowRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [createPreset, setCreatePreset] = useState<{ name: string; table: DatabaseTableInfo } | null>(null);
  const [createName, setCreateName] = useState("");
  const [cols, setCols] = useState<TableColumn[]>([{ name: "", type: "text", required: false, primary: false, unique: false, default: "" }]);

  const [rowOpen, setRowOpen] = useState(false);
  const [rowValues, setRowValues] = useState<Record<string, string>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});

  const [confirm, setConfirm] = useState<{ kind: "table" } | { kind: "row"; row: TableRowRecord } | null>(null);
  const [exportSel, setExportSel] = useState<{ id: ExportFormat; text: string } | null>(null);
  const [exporting, setExporting] = useState(false);

  const [trail, setTrail] = useState<DatabaseTrail | null>(null);
  const [trailLoading, setTrailLoading] = useState(false);

  const refreshTrail = useCallback(() => {
    setTrailLoading(true);
    getDatabaseTrail()
      .then((t) => setTrail(t))
      .catch(() => {})
      .finally(() => setTrailLoading(false));
  }, []);

  const refreshTables = useCallback(async () => {
    void refreshTrail();
    try {
      const res = await listDatabaseTables(connId);
      setTables(res.tables);
      return res.tables;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to list tables");
      return [];
    }
  }, [connId, refreshTrail]);

  const loadRows = useCallback(
    async (table: DatabaseTableInfo, nextOffset: number) => {
      setDetailLoading(true);
      setError(null);
      try {
        const [info, page] = await Promise.all([
          getDatabaseTable(connId, table.name).catch(() => table),
          listTableRows(connId, table.name, PAGE_SIZE, nextOffset),
        ]);
        setSelected(info);
        setRows(page.rows);
        setTotal(page.total);
        setOffset(nextOffset);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load rows");
      } finally {
        setDetailLoading(false);
      }
    },
    [connId],
  );

  const load = useCallback(async () => {
    if (!isAuthenticated()) {
      navigate("/login", { replace: true });
      return;
    }
    try {
      const connsList = (await listConnections().catch(() => [] as ConnectionRecord[])).filter((c) => c.type === "platform");
      setConns([{ id: "platform", name: "Platform (default)" }, ...connsList.map((c) => ({ id: c.id, name: c.name }))]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load database");
    }
  }, [navigate]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    refreshTrail();
  }, [refreshTrail]);

  useEffect(() => {
    setTablesLoading(true);
    setSelected(null);
    setRows([]);
    setTotal(0);
    setOffset(0);
    listDatabaseTables(connId)
      .then((res) => setTables(res.tables))
      .catch((e) => {
        setError(e instanceof Error ? e.message : "Failed to list tables");
        setTables([]);
      })
      .finally(() => setTablesLoading(false));
  }, [connId]);

  const selectTable = useCallback(
    (t: DatabaseTableInfo) => {
      void loadRows(t, 0);
    },
    [loadRows],
  );

  const handleSqlMutated = useCallback(() => {
    void refreshTables().then((next) => {
      if (selected) {
        const still = next.find((t) => t.name === selected.name);
        if (still) void loadRows(still, offset);
        else {
          setSelected(null);
          setRows([]);
          setTotal(0);
        }
      }
    });
  }, [refreshTables, selected, loadRows, offset]);

  const displayColumns = useMemo<TableColumn[]>(() => {
    if (selected?.defined && selected.columns.length) return selected.columns;
    if (!rows.length) return [];
    const keys = Array.from(new Set(rows.flatMap((r) => Object.keys(r.data)))).sort();
    return keys.map((k) => ({ name: k, type: sampleColumnType(rows, k), required: false }));
  }, [selected, rows]);

  const openCreate = useCallback((preset: { name: string; table: DatabaseTableInfo } | null) => {
    setCreatePreset(preset);
    setCreateName(preset?.name ?? "");
    setCols(
      preset && preset.table.columns.length
        ? preset.table.columns.map((c) => ({ name: c.name, type: c.type, required: c.required ?? false, primary: c.primary ?? false, unique: c.unique ?? false, indexed: c.indexed ?? false, default: defaultDisplay(c) }))
        : [{ name: "", type: "text", required: false, primary: false, unique: false, indexed: false, default: "" }],
    );
    setCreateOpen(true);
  }, []);

  const colNameErrs = useMemo<Record<number, string>>(() => {
    const map: Record<number, string> = {};
    const seen = new Set<string>();
    cols.forEach((c, i) => {
      const n = c.name.trim();
      if (!n) return;
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(n)) {
        map[i] = "Letters, digits, underscore";
        return;
      }
      if (seen.has(n)) {
        map[i] = "Duplicate name";
        return;
      }
      seen.add(n);
    });
    return map;
  }, [cols]);

  const hasColumnError = Object.keys(colNameErrs).length > 0;

  const handleCreateTable = useCallback(async () => {
    const name = createName.trim();
    if (!name) {
      setError("Table name is required");
      return;
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name)) {
      setError("Table name must start with a letter or underscore, then letters/digits/underscores (max 64 chars).");
      return;
    }
    const columns: TableColumn[] = [];
    for (const c of cols) {
      const n = c.name.trim();
      if (!n) continue;
      const type = c.type;
      const required = !!(c.required || c.primary);
      const primary = !!c.primary;
      const unique = !!(c.unique || primary);
      const indexed = !!c.indexed;
      // `c.default` is the raw string from the text field; cast to the column type
      const rawDefault = typeof c.default === "string" ? c.default : defaultDisplay(c as TableColumn);
      let def: unknown = undefined;
      if (rawDefault.trim() !== "") {
        try {
          def = castColumn(rawDefault, type);
        } catch (e) {
          setError(`Default for "${n}" ${e instanceof Error ? e.message : "is invalid"}`);
          return;
        }
        // castColumn returns undefined for empty number/json; treat that as "no default"
        if (def === undefined) def = undefined;
      }
      const col: TableColumn = { name: n, type, required };
      if (primary) col.primary = true;
      if (unique) col.unique = true;
      if (indexed) col.indexed = true;
      if (def !== undefined) col.default = def;
      columns.push(col);
    }
    if (columns.length === 0) {
      setError("Add at least one column.");
      return;
    }
    if (hasColumnError) {
      setError("Fix the column issues before saving.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await createDatabaseTable(connId, { name, columns });
      setCreateOpen(false);
      const next = await refreshTables();
      const created = next.find((t) => t.name === name);
      if (created) selectTable(created);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create table");
    } finally {
      setBusy(false);
    }
  }, [createName, cols, connId, refreshTables, selectTable, hasColumnError]);

  const runConfirmed = useCallback(async () => {
    if (!confirm || !selected) return;
    setBusy(true);
    setError(null);
    try {
      if (confirm.kind === "table") {
        await dropDatabaseTable(connId, selected.name);
        setSelected(null);
        setRows([]);
        setTotal(0);
        setOffset(0);
        setConfirm(null);
        await refreshTables();
      } else {
        const cleanOffset = offset;
        await deleteTableRow(connId, selected.name, confirm.row.id);
        setConfirm(null);
        if (rows.length === 1 && cleanOffset > 0) {
          await loadRows(selected, cleanOffset - PAGE_SIZE);
        } else {
          await loadRows(selected, cleanOffset);
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(false);
    }
  }, [confirm, selected, connId, refreshTables, loadRows, rows.length, offset]);

  const handleDropTable = useCallback(() => {
    if (selected) setConfirm({ kind: "table" });
  }, [selected]);

  const handleDeleteRow = useCallback((r: TableRowRecord) => {
    setConfirm({ kind: "row", row: r });
  }, []);

  const openRow = useCallback(() => {
    const initial: Record<string, string> = {};
    for (const c of displayColumns) {
      const tc = c as TableColumn;
      if (tc.default !== undefined && tc.default !== null) {
        const s = defaultDisplay(tc);
        initial[c.name] = s;
      } else {
        initial[c.name] = c.type === "boolean" ? "false" : "";
      }
    }
    setRowValues(initial);
    setRowErrors({});
    setRowOpen(true);
  }, [displayColumns]);

  const handleInsertRow = useCallback(async () => {
    if (!selected) return;
    const values: Record<string, unknown> = {};
    const errs: Record<string, string> = {};
    for (const c of displayColumns) {
      const tc = c as TableColumn;
      const raw = rowValues[c.name] ?? "";
      const hasDefault = tc.default !== undefined;
      const isRequired = !!(tc.required || tc.primary);
      if (isRequired && raw.trim() === "" && !hasDefault) {
        errs[c.name] = "Required";
        continue;
      }
      if (raw.trim() === "") continue;
      try {
        const cast = castColumn(raw, c.type);
        if (cast !== undefined) values[c.name] = cast;
      } catch (e) {
        errs[c.name] = e instanceof Error ? e.message : "Invalid value";
      }
    }
    if (Object.keys(errs).length) {
      setRowErrors(errs);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await insertTableRow(connId, selected.name, values);
      setRowOpen(false);
      void refreshTrail();
      await loadRows(selected, offset);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to insert row");
    } finally {
      setBusy(false);
    }
  }, [selected, displayColumns, rowValues, connId, loadRows, offset, refreshTrail]);

  const handleExport = useCallback(
    async (fmt: ExportFormat) => {
      if (!selected || !rows.length) return;
      setExporting(true);
      setError(null);
      try {
        const all = await fetchAllRows(connId, selected.name);
        const definedNames = selected.defined ? selected.columns.map((c) => c.name) : [];
        const union = Array.from(new Set(all.flatMap((r) => Object.keys(r.data))));
        const columns = definedNames.length ? Array.from(new Set([...definedNames, ...union])) : union;
        const { content, mime, ext } = buildExportContent(fmt, columns, all);
        downloadFile(`${selected.name}.${ext}`, content, mime, fmt === "csv" || fmt === "tsv");
      } catch (e) {
        setError(e instanceof Error ? e.message : "Export failed");
      } finally {
        setExporting(false);
        setExportSel(null);
      }
    },
    [selected, connId, rows.length],
  );

  const setColAt = useCallback((idx: number, patch: Partial<TableColumn>) => {
    setCols((prev) => prev.map((c, i) => (i === idx ? { ...c, ...patch } : c)));
  }, []);

  const pageCount = Math.ceil(total / PAGE_SIZE) || 0;
  const selectionError = rowErrors[Object.keys(rowErrors)[0] ?? ""];

  return (
    <Theme theme={theme}>
      <AppHeader theme={theme} onToggleTheme={toggleTheme} current="dashboard" />
      <DashboardNav current="database" />

      <main style={{ padding: "7.5rem clamp(1.25rem, 6vw, 7rem) 3rem", background: "var(--cds-background)", minHeight: "100vh" }}>
        <div style={{ width: "100%" }}>
          <ContentWithRail stickyTop={104} rail={<DatabaseTrailCard trail={trail} onRefresh={refreshTrail} refreshing={trailLoading} />}>
          <Stack gap={6}>
            <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between" }}>
              <div>
                <h1 style={{ fontFamily: "Geist", fontSize: "1.75rem", fontWeight: 700, margin: 0 }}>Database</h1>
                <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.875rem", marginTop: "0.25rem" }}>
                  Your platform-managed storage — tables, schemas and rows.
                </p>
              </div>
              <Button renderIcon={Add} onClick={() => openCreate(null)}>
                New Table
              </Button>
            </div>

            {error && <InlineNotification kind="error" title="Action failed" subtitle={error} onCloseButtonClick={() => setError(null)} lowContrast />}

            <Stack gap={3}>
              <Dropdown
                id="conn-picker"
                titleText="Database"
                label={conns.find((c) => c.id === connId)?.name ?? "Platform (default)"}
                items={conns}
                itemToString={(i) => (i ? i.name : "")}
                selectedItem={conns.find((c) => c.id === connId)}
                onChange={({ selectedItem }) => {
                  if (selectedItem?.id) setConnId(selectedItem.id);
                }}
                size="sm"
                style={{ maxWidth: 320 }}
              />
              <div style={{ display: "flex", gap: "0.5rem", alignItems: "flex-end" }}>
                <TextInput
                  id="new-db"
                  labelText=""
                  placeholder="new_database"
                  value={newDbName}
                  onChange={(e) => setNewDbName(e.target.value)}
                  size="sm"
                  style={{ maxWidth: 200 }}
                />
                <Button
                  size="sm"
                  kind="ghost"
                  disabled={!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(newDbName.trim()) || conns.some((c) => c.id === newDbName.trim())}
                  onClick={() => {
                    const n = newDbName.trim();
                    if (n) {
                      setConns((prev) => [...prev, { id: n, name: n }]);
                      setConnId(n);
                      setNewDbName("");
                    }
                  }}
                >
                  Add database
                </Button>
              </div>
            </Stack>

            {tablesLoading ? (
              <div style={{ padding: "2rem" }}>
                <InlineLoading description="Loading database…" />
              </div>
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "300px 1fr", gap: "1.5rem", alignItems: "start" }}>
                <div style={{ border: "1px solid var(--cds-border-subtle-00)", borderRadius: 8, overflow: "hidden" }}>
                  {tables.length === 0 && (
                    <div style={{ padding: "1rem", color: "var(--cds-text-secondary)", fontSize: "0.875rem" }}>
                      No tables yet. Create one to get started.
                    </div>
                  )}
                  {tables.map((t) => (
                    <button
                      key={t.name}
                      type="button"
                      onClick={() => selectTable(t)}
                      style={{
                        display: "flex",
                        width: "100%",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "0.5rem",
                        padding: "0.75rem 1rem",
                        background: selected?.name === t.name ? "var(--cds-layer-selected)" : "transparent",
                        border: "none",
                        borderBottom: "1px solid var(--cds-border-subtle-00)",
                        cursor: "pointer",
                        textAlign: "left",
                      }}
                    >
                      <span style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                        <DataBase size={16} />
                        <span style={{ fontFamily: "Geist", fontWeight: 600, color: "var(--cds-text-primary)" }}>{t.name}</span>
                      </span>
                      <span style={{ display: "flex", gap: "0.25rem", alignItems: "center" }}>
                        {!t.defined && (
                          <Tag type="gray" size="sm">
                            inferred
                          </Tag>
                        )}
                        <span style={{ color: "var(--cds-text-secondary)", fontSize: "0.75rem" }}>{t.rowCount}</span>
                      </span>
                    </button>
                  ))}
                </div>

                {selected ? (
                  <div style={{ border: "1px solid var(--cds-border-subtle-00)", borderRadius: 8, overflow: "hidden" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0.75rem 1rem", borderBottom: "1px solid var(--cds-border-subtle-00)", gap: "0.75rem", flexWrap: "wrap" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                        <DataBase size={16} />
                        <span style={{ fontFamily: "Geist", fontWeight: 700, color: "var(--cds-text-primary)" }}>{selected.name}</span>
                        <span style={{ color: "var(--cds-text-secondary)", fontSize: "0.8125rem" }}>{selected.rowCount} row{selected.rowCount === 1 ? "" : "s"}</span>
                        {!selected.defined && <Tag type="gray" size="sm">schema inferred</Tag>}
                      </div>
                      <div style={{ display: "flex", gap: "0.25rem", alignItems: "flex-end" }}>
                        {!selected.defined && (
                          <Button kind="ghost" size="sm" onClick={() => openCreate({ name: selected.name, table: selected })}>
                            Define schema
                          </Button>
                        )}
                        <Button kind="ghost" size="sm" renderIcon={RowInsert} onClick={openRow} disabled={!displayColumns.length}>
                          Add row
                        </Button>
                        <Dropdown
                          id="export-menu"
                          size="sm"
                          titleText=""
                          label={exporting ? "Exporting…" : "Export"}
                          items={EXPORT_ITEMS}
                          itemToString={(i) => (i ? i.text : "")}
                          selectedItem={exportSel}
                          onChange={({ selectedItem }) => {
                            if (!selectedItem?.id || exporting) return;
                            setExportSel(selectedItem as { id: ExportFormat; text: string });
                            void handleExport(selectedItem.id as ExportFormat);
                          }}
                          disabled={exporting || !rows.length}
                          style={{ minWidth: 140 }}
                        />
                        <Button kind="ghost" size="sm" renderIcon={TrashCan} iconDescription="Drop table" tooltipPosition="bottom" tooltipAlignment="start" hasIconOnly disabled={busy} onClick={handleDropTable} />
                      </div>
                    </div>

                    {displayColumns.length > 0 ? (
                      <>
                        <div style={{ padding: "0.5rem 1rem", borderBottom: "1px solid var(--cds-border-subtle-00)", display: "flex", flexWrap: "wrap", gap: "0.25rem" }}>
                          {displayColumns.map((c) => {
                            const tc = c as TableColumn;
                            const isPk = !!tc.primary;
                            const isUq = !!(tc.unique || isPk);
                            const isReq = !!(tc.required || isPk);
                            const isIdx = !!tc.indexed;
                            return (
                              <Tag key={c.name} type={isPk ? "purple" : isReq ? "red" : isUq ? "warm-gray" : isIdx ? "blue" : "teal"} size="sm">
                                {c.name} : {TYPE_LABEL[c.type]}
                                {isPk ? " PK" : isUq ? " UQ" : ""}
                                {isIdx ? " IDX" : ""}
                                {isReq && !isPk ? " *" : ""}
                                {tc.default !== undefined ? ` = ${String(defaultDisplay(tc)).slice(0, 20)}` : ""}
                              </Tag>
                            );
                          })}
                        </div>
                        <div style={{ overflowX: "auto" }}>
                          {detailLoading ? (
                            <div style={{ padding: "2rem" }}>
                              <InlineLoading description="Loading rows…" />
                            </div>
                          ) : rows.length === 0 ? (
                            <div style={{ padding: "1.5rem", color: "var(--cds-text-secondary)" }}>No rows yet.</div>
                          ) : (
                            <Table size="sm">
                              <TableHead>
                                <TableRow>
                                  <TableHeader>#</TableHeader>
                                  {displayColumns.map((c) => (
                                    <TableHeader key={c.name}>{c.name}</TableHeader>
                                  ))}
                                  <TableHeader>Created</TableHeader>
                                  <TableHeader>Actions</TableHeader>
                                </TableRow>
                              </TableHead>
                              <TableBody>
                                {rows.map((r, idx) => (
                                  <TableRow key={r.id}>
                                    <TableCell style={{ color: "var(--cds-text-secondary)" }}>{offset + idx + 1}</TableCell>
                                    {displayColumns.map((c) => (
                                      <TableCell key={c.name}>{cellValue(r.data[c.name])}</TableCell>
                                    ))}
                                    <TableCell>{r.createdAt ? new Date(r.createdAt).toLocaleString() : "—"}</TableCell>
                                    <TableCell>
                                      <Button kind="ghost" size="sm" disabled={busy} onClick={() => handleDeleteRow(r)}>Delete</Button>
                                    </TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          )}
                        </div>
                        {total > PAGE_SIZE && (
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: "1rem", padding: "0.75rem 1rem", borderTop: "1px solid var(--cds-border-subtle-00)" }}>
                            <Button kind="ghost" size="sm" renderIcon={ArrowLeft} disabled={offset === 0} onClick={() => void loadRows(selected, offset - PAGE_SIZE)}>
                              Prev
                            </Button>
                            <span style={{ fontSize: "0.8125rem", color: "var(--cds-text-secondary)" }}>
                              Page {pageCount ? Math.floor(offset / PAGE_SIZE) + 1 : 0} of {pageCount} · {total} rows
                            </span>
                            <Button kind="ghost" size="sm" renderIcon={ArrowRight} disabled={offset + PAGE_SIZE >= total} onClick={() => void loadRows(selected, offset + PAGE_SIZE)}>
                              Next
                            </Button>
                          </div>
                        )}
                      </>
                    ) : (
                      <div style={{ padding: "1.5rem", color: "var(--cds-text-secondary)" }}>
                        No schema defined for this table yet — define one to add structured rows.
                      </div>
                    )}
                  </div>
                ) : (
                  <div style={{ padding: "1.5rem", border: "1px dashed var(--cds-border-subtle-00)", borderRadius: 8, color: "var(--cds-text-secondary)" }}>
                    Select a table on the left to inspect its schema and rows.
                  </div>
                )}
              </div>
            )}

            {!tablesLoading && (
              <SqlConsole
                connectionId={connId}
                connectionName={conns.find((c) => c.id === connId)?.name ?? connId}
                tables={tables}
                onMutated={handleSqlMutated}
              />
            )}
          </Stack>
          </ContentWithRail>
        </div>
      </main>

      <Modal
        open={createOpen}
        onRequestClose={() => setCreateOpen(false)}
        modalHeading={createPreset ? `Define schema — ${createPreset.name}` : "New table"}
        primaryButtonText={busy ? "Working…" : createPreset ? "Save schema" : "Create table"}
        secondaryButtonText="Cancel"
        primaryButtonDisabled={busy || hasColumnError}
        onRequestSubmit={() => void handleCreateTable()}
      >
        <Stack gap={4}>
          <TextInput id="table-name" labelText="Table name" value={createName} disabled={!!createPreset} onChange={(e) => setCreateName(e.target.value)} placeholder="users, orders, tickets…" />
          <div>
            <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: "0 0 0.5rem" }}>Columns</p>
            <p style={{ fontSize: "0.6875rem", color: "var(--cds-text-secondary)", margin: "0 0 0.75rem" }}>
              Required = NOT NULL, Primary = PK (implies Required + Unique), Unique enforces no duplicates, Indexed = fast WHERE, Default fills when empty.
            </p>
            <Stack gap={3}>
              {cols.map((c, idx) => (
                <div key={idx} style={{ border: "1px solid var(--cds-border-subtle-00)", borderRadius: 6, padding: "0.75rem", background: "var(--cds-layer-01)" }}>
                  <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) 140px 40px", gap: "0.5rem", alignItems: "flex-end" }}>
                    <TextInput
                      id={`col-name-${idx}`}
                      labelText={idx === 0 ? "Column name" : ""}
                      value={c.name}
                      placeholder="column"
                      invalid={!!colNameErrs[idx]}
                      invalidText={colNameErrs[idx]}
                      onChange={(e) => setColAt(idx, { name: e.target.value })}
                    />
                    <Dropdown
                      id={`col-type-${idx}`}
                      titleText={idx === 0 ? "Type" : ""}
                      label={TYPE_LABEL[c.type]}
                      items={(Object.keys(TYPE_LABEL) as TableColumnType[]).map((t) => ({ id: t, text: TYPE_LABEL[t] }))}
                      itemToString={(i) => (i ? i.text : "")}
                      selectedItem={{ id: c.type, text: TYPE_LABEL[c.type] }}
                      onChange={({ selectedItem }) => {
                        if (selectedItem?.id) setColAt(idx, { type: selectedItem.id as TableColumnType });
                      }}
                      size="sm"
                    />
                    <Button kind="ghost" size="sm" renderIcon={TrashCan} iconDescription="Remove column" hasIconOnly disabled={cols.length <= 1} onClick={() => setCols((prev) => prev.filter((_, i) => i !== idx))} />
                  </div>
                  <div style={{ display: "flex", gap: "1rem", alignItems: "flex-start", marginTop: "0.75rem", flexWrap: "wrap" }}>
                    <Checkbox
                      id={`col-required-${idx}`}
                      labelText="Required"
                      checked={!!(c.required || c.primary)}
                      disabled={!!c.primary}
                      onChange={(e) => setColAt(idx, { required: e.target.checked })}
                    />
                    <Checkbox
                      id={`col-primary-${idx}`}
                      labelText="Primary"
                      checked={!!c.primary}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setColAt(idx, { primary: checked, required: checked ? true : c.required, unique: checked ? true : c.unique });
                      }}
                    />
                    <Checkbox
                      id={`col-unique-${idx}`}
                      labelText="Unique"
                      checked={!!(c.unique || c.primary)}
                      disabled={!!c.primary}
                      onChange={(e) => setColAt(idx, { unique: e.target.checked })}
                    />
                    <Checkbox
                      id={`col-indexed-${idx}`}
                      labelText="Indexed"
                      checked={!!c.indexed}
                      onChange={(e) => setColAt(idx, { indexed: e.target.checked })}
                    />
                    <div style={{ flex: 1, minWidth: 140 }}>
                      <TextInput
                        id={`col-default-${idx}`}
                        labelText=""
                        placeholder={
                          c.type === "number"
                            ? "default: 0"
                            : c.type === "boolean"
                              ? "default: false"
                              : c.type === "json"
                                ? "default: {}"
                                : c.type === "datetime"
                                  ? "default: 2024-01-01T00:00:00Z"
                                  : "default value"
                        }
                        value={typeof c.default === "string" ? (c.default as string) : defaultDisplay(c as TableColumn)}
                        onChange={(e) => setColAt(idx, { default: e.target.value })}
                        size="sm"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </Stack>
            <Button kind="tertiary" size="sm" renderIcon={Add} style={{ marginTop: "0.5rem" }} onClick={() => setCols((prev) => [...prev, { name: "", type: "text", required: false, primary: false, unique: false, indexed: false, default: "" }])}>
              Add column
            </Button>
          </div>
        </Stack>
      </Modal>

      <Modal
        open={rowOpen}
        onRequestClose={() => setRowOpen(false)}
        modalHeading={`Add row — ${selected?.name ?? ""}`}
        primaryButtonText={busy ? "Working…" : "Insert row"}
        secondaryButtonText="Cancel"
        primaryButtonDisabled={busy}
        onRequestSubmit={() => void handleInsertRow()}
      >
        {selectionError && <InlineNotification kind="error" title="Invalid value" subtitle={selectionError} lowContrast />}
        <Stack gap={4}>
          {displayColumns.map((c) => {
            const tc = c as TableColumn;
            const isPk = !!tc.primary;
            const isReq = !!(tc.required || isPk);
            const hasDef = tc.default !== undefined;
            const suffix = `${isPk ? " (PK)" : tc.unique ? " (UQ)" : ""}${isReq ? " *" : ""}${hasDef ? ` [default: ${defaultDisplay(tc)}]` : ""}`;
            const invalid = rowErrors[c.name];
            return c.type === "boolean" ? (
              <div key={c.name}>
                <Dropdown
                  id={`row-${c.name}`}
                  titleText={`${c.name}${suffix}`}
                  label={rowValues[c.name] === "true" ? "true" : "false"}
                  items={[{ id: "true", text: "true" }, { id: "false", text: "false" }]}
                  itemToString={(i) => (i ? i.text : "")}
                  selectedItem={{ id: rowValues[c.name] === "true" ? "true" : "false", text: rowValues[c.name] === "true" ? "true" : "false" }}
                  onChange={({ selectedItem }) => setRowValues((prev) => ({ ...prev, [c.name]: selectedItem?.id ?? "" }))}
                  size="sm"
                  invalid={!!invalid}
                  invalidText={invalid}
                />
                {hasDef && <p style={{ fontSize: "0.6875rem", color: "var(--cds-text-secondary)", marginTop: 2 }}>Default: {defaultDisplay(tc)} — leave as is to use default</p>}
              </div>
            ) : (
              <div key={c.name}>
                <TextInput
                  id={`row-${c.name}`}
                  labelText={`${c.name}${suffix}`}
                  placeholder={
                    hasDef
                      ? `default: ${defaultDisplay(tc)}`
                      : c.type === "number"
                        ? "42"
                        : c.type === "datetime"
                          ? "2024-01-01T12:00:00"
                          : c.type === "json"
                            ? "{ }"
                            : "value"
                  }
                  value={rowValues[c.name] ?? ""}
                  onChange={(e) => setRowValues((prev) => ({ ...prev, [c.name]: e.target.value }))}
                  invalid={!!invalid}
                  invalidText={invalid}
                />
              </div>
            );
          })}
        </Stack>
      </Modal>

      <Modal
        danger
        size="sm"
        open={confirm !== null}
        onRequestClose={() => setConfirm(null)}
        modalHeading={confirm?.kind === "row" ? "Delete row" : "Drop table"}
        primaryButtonText={busy ? "Working…" : "Delete"}
        secondaryButtonText="Cancel"
        primaryButtonDisabled={busy}
        onRequestSubmit={() => void runConfirmed()}
      >
        {confirm?.kind === "table" ? (
          <p style={{ margin: 0, lineHeight: 1.5 }}>
            Drop table <strong>{selected?.name}</strong>? Its schema definition and all {selected?.rowCount} row(s) will be permanently deleted.
          </p>
        ) : (
          <p style={{ margin: 0, lineHeight: 1.5 }}>
            Delete row <strong>#{confirm?.kind === "row" ? confirm.row.id : ""}</strong>? This cannot be undone.
          </p>
        )}
      </Modal>
    </Theme>
  );
}