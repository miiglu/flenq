import { useEffect, useState } from "react";
import { Stack, Tile, ComboBox } from "@carbon/react";
import { BLOCK_TYPES, type FlowNode, type Property } from "@flenq/shared";
import { PropertyRenderer } from "./index";
import { KeyValueEditor } from "./KeyValueEditor";
import type { BindSource } from "./bindings";
import { listConnectionTables } from "~/lib/api";

function findProp(name: string): Property | undefined {
  return BLOCK_TYPES.data_store.properties.find((p) => p.name === name);
}

/**
 * Production-grade inspector for the Data Store block. Renders only the fields
 * relevant to the selected operation (Select / Insert / Update / Delete / Query)
 * and a live "action preview" so the builder sees exactly what will run.
 */
export function DataStoreRenderer({
  node,
  onChange,
  bindSources,
}: {
  node: FlowNode;
  onChange: (patch: Partial<FlowNode>) => void;
  bindSources?: BindSource[];
  functionsRefreshKey?: number;
}) {
  const cfg = node.config ?? {};
  const operation = (cfg.operation as string) ?? "select";

  const [tables, setTables] = useState<string[]>([]);
  const [connType, setConnType] = useState<string | null>(null);
  const [allConns, setAllConns] = useState<Array<{ id: string; name: string; type: string }>>([]);
  useEffect(() => {
    fetch(`${import.meta.env.VITE_API_URL ?? "http://localhost:8789"}/connections`, {
      headers: { "x-user-id": (JSON.parse(localStorage.getItem("flenq-auth") ?? "{}") as { id?: string }).id ?? "" } as never,
    })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => setAllConns(Array.isArray(rows) ? rows : []))
      .catch(() => {});
  }, [cfg.connection]);
  useEffect(() => {
    const conn = cfg.connection as string | undefined;
    if (!conn) { setTables([]); setConnType(null); return; }
    const found = allConns.find((c) => c.id === conn);
    if (found) setConnType(found.type);
    else {
      fetch(`${import.meta.env.VITE_API_URL ?? "http://localhost:8789"}/connections/${conn}`, {
        headers: { "x-user-id": (JSON.parse(localStorage.getItem("flenq-auth") ?? "{}") as { id?: string }).id ?? "" } as never,
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((c) => setConnType((c as { type?: string })?.type ?? null))
        .catch(() => setConnType(null));
    }
    listConnectionTables(conn).then((r) => setTables(r.tables ?? [])).catch(() => setTables([]));
  }, [cfg.connection, allConns]);

  const set = (name: string, v: unknown) => onChange({ config: { ...cfg, [name]: v } });

  const render = (name: string) => {
    if (name === "table" && tables.length > 0) {
      return (
        <div key={name} style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
          <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: 0 }}>Table</p>
          <ComboBox
            id={`${node.id}-table`}
            titleText=""
            placeholder="Select or type table"
            allowCustomValue
            items={tables.map((t) => ({ id: t, text: t }))}
            itemToString={(i) => (i ? i.text : "")}
            selectedItem={cfg.table ? { id: String(cfg.table), text: String(cfg.table) } : null}
            onChange={({ selectedItem }) => {
              if (selectedItem) set("table", selectedItem.id);
            }}
            onInputChange={(v) => set("table", v)}
            size="sm"
          />
          <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>Live tables from this database — or type a new name to create it on next insert</p>
        </div>
      );
    }
    const p = findProp(name);
    if (!p) return null;
    return (
      <PropertyRenderer
        key={name}
        prop={p}
        value={cfg[name]}
        onChange={(v) => set(name, v)}
        nodeId={node.id}
        config={cfg}
      />
    );
  };

  const showTable = operation !== "query";
  const showColumns = operation === "select";
  const showWhere = operation === "select" || operation === "update" || operation === "delete";
  const showValues = operation === "insert" || operation === "update";
  const showSql = operation === "query";
  const showLimit = operation === "select";

  const summary =
    operation === "query"
      ? `Runs raw SQL on "${cfg.connection ?? "default"}"`
      : operation === "select"
        ? `Reads from ${cfg.table ? `\`${cfg.table}\`` : "a table"} (limit ${cfg.limit ?? 50})`
        : operation === "insert"
          ? `Inserts a row into ${cfg.table ? `\`${cfg.table}\`` : "a table"}`
          : operation === "update"
            ? `Updates ${cfg.table ? `\`${cfg.table}\`` : "a table"}${cfg.where ? " where filtered" : ""}`
            : `Deletes from ${cfg.table ? `\`${cfg.table}\`` : "a table"}${cfg.where ? " where filtered" : ""}`;

  const typeOptions = ["platform", "postgres", "mysql", "rest", "d1"] as const;
  const filteredConns = connType ? allConns.filter((c) => c.type === connType) : allConns;

  return (
    <Stack gap={4}>
      {render("notice")}
      <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
        <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: 0 }}>Connection type</p>
        <ComboBox
          id={`${node.id}-conn-type`}
          titleText=""
          placeholder="Select type — postgres, mysql, platform..."
          items={typeOptions.map((t) => ({ id: t, text: t }))}
          itemToString={(i) => (i ? i.text : "")}
          selectedItem={connType ? { id: connType, text: connType } : null}
          onChange={({ selectedItem }) => {
            if (selectedItem) {
              setConnType(selectedItem.id);
              const first = allConns.find((c) => c.type === selectedItem.id);
              if (first) set("connection", first.id);
              else set("connection", "");
            }
          }}
          size="sm"
        />
        <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>Pick type — filters next field</p>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
        <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: 0 }}>Database</p>
        <ComboBox
          id={`${node.id}-connection`}
          titleText=""
          placeholder={connType ? `Select ${connType} database` : "Select database"}
          allowCustomValue={false}
          items={filteredConns.map((c) => ({ id: c.id, text: c.name }))}
          itemToString={(i) => (i ? i.text : "")}
          selectedItem={filteredConns.find((c) => c.id === cfg.connection) ? { id: String(cfg.connection), text: filteredConns.find((c) => c.id === cfg.connection)!.name } : null}
          onChange={({ selectedItem }) => {
            if (selectedItem) set("connection", selectedItem.id);
          }}
          size="sm"
        />
        <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>
          Searchable — {connType ? `only ${connType} databases` : "all databases"}; each platform database is 10 GiB
        </p>
      </div>
      {render("operation")}
      {showTable && render("table")}
      {showColumns && render("columns")}
      {showWhere && render("where")}
      {showValues && <KeyValueEditor value={cfg.values} onChange={(v) => set("values", v)} nodeId={node.id} bindSources={bindSources} />}
      {showSql && render("sql")}
      {showLimit && render("limit")}
      <Tile style={{ padding: "0.6rem 0.75rem", background: "var(--cds-layer-02)" }}>
        <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: "0 0 0.2rem" }}>Action preview</p>
        <p style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)", margin: 0 }}>{summary}</p>
      </Tile>
    </Stack>
  );
}
