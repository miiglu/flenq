import { Stack, Tile } from "@carbon/react";
import { BLOCK_TYPES, type FlowNode, type Property } from "@flenq/shared";
import { PropertyRenderer } from "./index";
import { KeyValueEditor } from "./KeyValueEditor";
import type { BindSource } from "./bindings";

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

  const set = (name: string, v: unknown) => onChange({ config: { ...cfg, [name]: v } });

  const render = (name: string) => {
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

  return (
    <Stack gap={4}>
      {render("notice")}
      {render("connection")}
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
