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
} from "~/lib/api";
import type { ConnectionRecord, DatabaseTableInfo, TableColumn, TableColumnType, TableRowRecord } from "~/lib/api";
import { AppHeader } from "~/components/AppHeader";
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
  const [cols, setCols] = useState<TableColumn[]>([{ name: "", type: "text", required: false }]);

  const [rowOpen, setRowOpen] = useState(false);
  const [rowValues, setRowValues] = useState<Record<string, string>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});

  const refreshTables = useCallback(async () => {
    try {
      const res = await listDatabaseTables(connId);
      setTables(res.tables);
      return res.tables;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to list tables");
      return [];
    }
  }, [connId]);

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
        ? preset.table.columns.map((c) => ({ ...c }))
        : [{ name: "", type: "text", required: false }],
    );
    setCreateOpen(true);
  }, []);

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
    const columns = cols
      .filter((c) => c.name.trim())
      .map((c) => ({ name: c.name.trim(), type: c.type, required: c.required }));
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
  }, [createName, cols, connId, refreshTables, selectTable]);

  const handleDropTable = useCallback(async () => {
    if (!selected) return;
    if (!window.confirm(`Drop table "${selected.name}"? Its definition and all ${selected.rowCount} row(s) will be deleted.`)) return;
    setBusy(true);
    setError(null);
    try {
      await dropDatabaseTable(connId, selected.name);
      setSelected(null);
      setRows([]);
      setTotal(0);
      await refreshTables();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to drop table");
    } finally {
      setBusy(false);
    }
  }, [selected, connId, refreshTables]);

  const openRow = useCallback(() => {
    setRowValues(Object.fromEntries(displayColumns.map((c) => [c.name, ""])));
    setRowErrors({});
    setRowOpen(true);
  }, [displayColumns]);

  const handleInsertRow = useCallback(async () => {
    if (!selected) return;
    const values: Record<string, unknown> = {};
    const errs: Record<string, string> = {};
    for (const c of displayColumns) {
      const raw = rowValues[c.name] ?? "";
      if (c.required && raw.trim() === "") {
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
      await loadRows(selected, offset);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to insert row");
    } finally {
      setBusy(false);
    }
  }, [selected, displayColumns, rowValues, connId, loadRows, offset]);

  const handleDeleteRow = useCallback(
    async (r: TableRowRecord) => {
      if (!selected) return;
      if (!window.confirm(`Delete row #${r.id}?`)) return;
      setBusy(true);
      setError(null);
      try {
        await deleteTableRow(connId, selected.name, r.id);
        if (rows.length === 1 && offset > 0) {
          await loadRows(selected, offset - PAGE_SIZE);
        } else {
          await loadRows(selected, offset);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to delete row");
      } finally {
        setBusy(false);
      }
    },
    [selected, connId, rows.length, offset, loadRows],
  );

  const setColAt = useCallback((idx: number, patch: Partial<TableColumn>) => {
    setCols((prev) => prev.map((c, i) => (i === idx ? { ...c, ...patch } : c)));
  }, []);

  const pageCount = Math.ceil(total / PAGE_SIZE) || 0;
  const selectionError = rowErrors[Object.keys(rowErrors)[0] ?? ""];

  return (
    <Theme theme={theme}>
      <AppHeader theme={theme} onToggleTheme={toggleTheme} current="database" />

      <main style={{ padding: "6rem clamp(1.25rem, 6vw, 7rem) 3rem", background: "var(--cds-background)", minHeight: "100vh" }}>
        <div style={{ maxWidth: 1200, width: "100%" }}>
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
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0.75rem 1rem", borderBottom: "1px solid var(--cds-border-subtle-00)" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                        <DataBase size={16} />
                        <span style={{ fontFamily: "Geist", fontWeight: 700, color: "var(--cds-text-primary)" }}>{selected.name}</span>
                        <span style={{ color: "var(--cds-text-secondary)", fontSize: "0.8125rem" }}>{selected.rowCount} row{selected.rowCount === 1 ? "" : "s"}</span>
                        {!selected.defined && <Tag type="gray" size="sm">schema inferred</Tag>}
                      </div>
                      <div style={{ display: "flex", gap: "0.25rem" }}>
                        {!selected.defined && (
                          <Button kind="ghost" size="sm" onClick={() => openCreate({ name: selected.name, table: selected })}>
                            Define schema
                          </Button>
                        )}
                        <Button kind="ghost" size="sm" renderIcon={RowInsert} onClick={openRow} disabled={!displayColumns.length}>
                          Add row
                        </Button>
                        <Button kind="ghost" size="sm" renderIcon={TrashCan} iconDescription="Drop table" hasIconOnly disabled={busy} onClick={handleDropTable} />
                      </div>
                    </div>

                    {displayColumns.length > 0 ? (
                      <>
                        <div style={{ padding: "0.5rem 1rem", borderBottom: "1px solid var(--cds-border-subtle-00)", display: "flex", flexWrap: "wrap", gap: "0.25rem" }}>
                          {displayColumns.map((c) => (
                            <Tag key={c.name} type={c.required ? "red" : "teal"} size="sm">
                              {c.name} : {TYPE_LABEL[c.type]}
                              {c.required ? " *" : ""}
                            </Tag>
                          ))}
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
                                {rows.map((r) => (
                                  <TableRow key={r.id}>
                                    <TableCell>{r.id}</TableCell>
                                    {displayColumns.map((c) => (
                                      <TableCell key={c.name}>{cellValue(r.data[c.name])}</TableCell>
                                    ))}
                                    <TableCell>{r.createdAt ? new Date(r.createdAt).toLocaleString() : "—"}</TableCell>
                                    <TableCell>
                                      <Button kind="ghost" size="sm" renderIcon={TrashCan} iconDescription="Delete row" hasIconOnly disabled={busy} onClick={() => void handleDeleteRow(r)} />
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
                            <Button kind="ghost" size="sm" renderIcon={ArrowRight} iconLayout="trailing" disabled={offset + PAGE_SIZE >= total} onClick={() => void loadRows(selected, offset + PAGE_SIZE)}>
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
          </Stack>
        </div>
      </main>

      <Modal
        open={createOpen}
        onRequestClose={() => setCreateOpen(false)}
        modalHeading={createPreset ? `Define schema — ${createPreset.name}` : "New table"}
        primaryButtonText={busy ? "Working…" : createPreset ? "Save schema" : "Create table"}
        secondaryButtonText="Cancel"
        primaryButtonDisabled={busy}
        onRequestSubmit={() => void handleCreateTable()}
      >
        <Stack gap={4}>
          <TextInput id="table-name" labelText="Table name" value={createName} disabled={!!createPreset} onChange={(e) => setCreateName(e.target.value)} placeholder="users, orders, tickets…" />
          <div>
            <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: "0 0 0.5rem" }}>Columns</p>
            <Stack gap={3}>
              {cols.map((c, idx) => (
                <div key={idx} style={{ display: "flex", gap: "0.5rem", alignItems: "flex-end" }}>
                  <TextInput
                    id={`col-name-${idx}`}
                    labelText={idx === 0 ? "Name" : ""}
                    value={c.name}
                    placeholder="column"
                    onChange={(e) => setColAt(idx, { name: e.target.value })}
                  />
                  <Dropdown
                    id={`col-type-${idx}`}
                    titleText=""
                    label={TYPE_LABEL[c.type]}
                    items={(Object.keys(TYPE_LABEL) as TableColumnType[]).map((t) => ({ id: t, text: TYPE_LABEL[t] }))}
                    itemToString={(i) => (i ? i.text : "")}
                    selectedItem={{ id: c.type, text: TYPE_LABEL[c.type] }}
                    onChange={({ selectedItem }) => {
                      if (selectedItem?.id) setColAt(idx, { type: selectedItem.id as TableColumnType });
                    }}
                    size="sm"
                  />
                  <Checkbox id={`col-required-${idx}`} labelText="Required" checked={c.required ?? false} onChange={(e) => setColAt(idx, { required: e.target.checked })} />
                  <Button kind="ghost" size="sm" renderIcon={TrashCan} iconDescription="Remove column" hasIconOnly onClick={() => setCols((prev) => prev.filter((_, i) => i !== idx))} />
                </div>
              ))}
            </Stack>
            <Button kind="tertiary" size="sm" renderIcon={Add} style={{ marginTop: "0.5rem" }} onClick={() => setCols((prev) => [...prev, { name: "", type: "text", required: false }])}>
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
          {displayColumns.map((c) =>
            c.type === "boolean" ? (
              <Dropdown
                key={c.name}
                id={`row-${c.name}`}
                titleText={`${c.name}${c.required ? " *" : ""}`}
                label={rowValues[c.name] === "true" ? "true" : "false"}
                items={[{ id: "true", text: "true" }, { id: "false", text: "false" }]}
                itemToString={(i) => (i ? i.text : "")}
                selectedItem={{ id: rowValues[c.name] === "true" ? "true" : "false", text: rowValues[c.name] === "true" ? "true" : "false" }}
                onChange={({ selectedItem }) => setRowValues((prev) => ({ ...prev, [c.name]: selectedItem?.id }))}
                size="sm"
              />
            ) : (
              <TextInput
                key={c.name}
                id={`row-${c.name}`}
                labelText={`${c.name}${c.required ? " *" : ""}`}
                placeholder={c.type === "number" ? "42" : c.type === "datetime" ? "2024-01-01T12:00:00" : c.type === "json" ? "{ }" : "value"}
                value={rowValues[c.name] ?? ""}
                onChange={(e) => setRowValues((prev) => ({ ...prev, [c.name]: e.target.value }))}
              />
            ),
          )}
        </Stack>
      </Modal>
    </Theme>
  );
}