import { useEffect, useState } from "react";
import { Stack, Tile, ComboBox, Tag } from "@carbon/react";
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
  const [pickedType, setPickedType] = useState<string | null>(null);
  const [allConns, setAllConns] = useState<Array<{ id: string; name: string; type: string; scope?: string }>>([]);
  const [tablesLoading, setTablesLoading] = useState(false);
  // Load all connections once — use the typed helper so auth headers are correct
  useEffect(() => {
    import("~/lib/api").then(({ listConnections }) =>
      listConnections()
        .then((rows) => setAllConns(rows as never))
        .catch(() => setAllConns([])),
    );
  }, []);
  // Current flow id for scope filtering (generic vs dedicated)
  const flowId = (() => {
    try {
      const u = new URL(window.location.href);
      return u.searchParams.get("agent") ?? localStorage.getItem("flenq-agent-id");
    } catch { return null; }
  })();
  const visibleConns = allConns.filter((c) => {
    const sc = (c as { scope?: string }).scope ?? "generic";
    if (sc === "generic") return true;
    try { const a = JSON.parse(sc); return Array.isArray(a) && flowId ? a.includes(flowId) : false; } catch { return false; }
  });
  // Derive effective type from pickedType or the connection's actual type
  const foundConn = visibleConns.find((c) => c.id === (cfg.connection as string | undefined)) ?? allConns.find((c) => c.id === (cfg.connection as string | undefined));
  const connType = pickedType ?? foundConn?.type ?? null;
  // Auto-select single dedicated DB for this flow when none chosen
  useEffect(() => {
    if (cfg.connection || !flowId || allConns.length === 0) return;
    const dedicated = visibleConns.filter((c) => {
      const sc = (c as { scope?: string }).scope ?? "generic";
      try { const a = JSON.parse(sc); return Array.isArray(a) && a.includes(flowId); } catch { return false; }
    });
    if (dedicated.length === 1) {
      set("connection", dedicated[0]!.id);
      setPickedType(dedicated[0]!.type);
    }
  }, [visibleConns, cfg.connection, flowId, allConns.length]);
  // Fetch tables whenever the selected connection changes
  useEffect(() => {
    const conn = cfg.connection as string | undefined;
    if (!conn) { setTables([]); return; }
    setTablesLoading(true);
    listConnectionTables(conn)
      .then((r) => setTables(r.tables ?? []))
      .catch(() => setTables([]))
      .finally(() => setTablesLoading(false));
  }, [cfg.connection]);

  const set = (name: string, v: unknown) => onChange({ config: { ...cfg, [name]: v } });

  const render = (name: string) => {
    if (name === "table") {
      return (
        <div key={name} style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
          <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: 0 }}>Table {tablesLoading && <span style={{ fontWeight: 400, color: "var(--cds-text-secondary)" }}>(loading…)</span>}</p>
          <ComboBox
            id={`${node.id}-table`}
            titleText=""
            placeholder={tablesLoading ? "Loading tables…" : tables.length ? "Select or type table" : "No tables yet — type to create"}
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
          <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>{tables.length ? "Live tables from this database — or type a new name" : "Type a new table name to create it on next insert"}</p>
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
  const filteredConns = connType ? visibleConns.filter((c) => c.type === connType) : visibleConns;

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
              setPickedType(selectedItem.id);
              const cur = visibleConns.find((c) => c.id === (cfg.connection as string | undefined)) ?? allConns.find((c) => c.id === (cfg.connection as string | undefined));
              if (!cur || cur.type !== selectedItem.id) {
                const first = visibleConns.find((c) => c.type === selectedItem.id);
                set("connection", first ? first.id : "");
                setTables([]);
              }
            } else {
              setPickedType(null);
            }
          }}
          size="sm"
        />
        <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>Pick type — filters next field</p>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
        <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: 0 }}>Database {foundConn && ((foundConn as { scope?: string }).scope !== "generic") && <Tag type="blue" size="sm">dedicated</Tag>}{foundConn && ((foundConn as { scope?: string }).scope === "generic") && <Tag type="gray" size="sm">generic</Tag>}</p>
        <ComboBox
          id={`${node.id}-connection`}
          titleText=""
          placeholder={connType ? `Select ${connType} database` : "Select database"}
          allowCustomValue={false}
          items={filteredConns.map((c) => {
            const sc = (c as { scope?: string }).scope ?? "generic";
            let ded = false; try { const a = JSON.parse(sc); ded = Array.isArray(a); } catch { ded = sc !== "generic"; }
            return { id: c.id, text: c.name, ded } as never;
          })}
          itemToString={(i) => (i ? (i as { text: string }).text : "")}
          itemToElement={(item: unknown) => {
            const it = item as { text: string; ded?: boolean };
            return <div style={{ display: "flex", justifyContent: "space-between", width: "100%", alignItems: "center" }}><span>{it.text}</span>{it.ded && <Tag type="blue" size="sm">dedicated</Tag>}</div>;
          }}
          selectedItem={(() => {
            const f = filteredConns.find((c) => (c as { id?: string }).id === cfg.connection) as never as { id: string; name: string; scope?: string } | undefined;
            if (!f) return null;
            const sc = (f as { scope?: string }).scope ?? "generic";
            let ded = false; try { const a = JSON.parse(sc); ded = Array.isArray(a); } catch { ded = sc !== "generic"; }
            return { id: String(cfg.connection), text: f.name, ded } as never;
          })() as never}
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
