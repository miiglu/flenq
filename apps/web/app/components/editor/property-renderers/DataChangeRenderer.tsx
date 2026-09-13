import { useEffect, useState } from "react";
import { ComboBox, InlineNotification, Stack, Tag } from "@carbon/react";
import { BLOCK_TYPES, type FlowNode } from "@flenq/shared";
import { PropertyRenderer } from "./index";
import { KeyValueEditor } from "./KeyValueEditor";
import { DeclaredOutputsRenderer } from "./DeclaredOutputsRenderer";
import type { BindSource } from "./bindings";
import { listConnections, listDatabaseTables, type ConnectionRecord } from "~/lib/api";

/** "platform" is the built-in default (general) store on this owner's account. */
const DEFAULT_PLATFORM_DB = { id: "platform", name: "(Default) — my general store", type: "platform" };

/**
 * Inspector for the Data change (trigger_data_change) block. Mirrors the
 * Data store block's Connection type → Database → Table picker. The type picker
 * owns the watch mechanism (platform = managed store events, postgres/mysql =
 * poll on an interval, webhook = external push) so the redundant Watch mode
 * dropdown is hidden:
 *  - Platform → Database list offers "(Default) — my general store" plus any
 *    platform databases created in Settings; the Table list comes live from the
 *    chosen store (a stored table uses the general store when no dedicated
 *    database is picked).
 *  - Postgres/MySQL → poll needs a BYOD connection; table name is typed.
 *  - Webhook → no connection; an external system pushes the change.
 * Non-database connections (Telegram bots, REST tokens, oauth) are never offered.
 */
export function DataChangeRenderer({
  node,
  onChange,
  bindSources,
  functionsRefreshKey,
  lastOutput,
}: {
  node: FlowNode;
  onChange: (patch: Partial<FlowNode>) => void;
  bindSources?: BindSource[];
  functionsRefreshKey?: number;
  lastOutput?: unknown;
}) {
  const cfg = node.config ?? {};
  const watchMode = (cfg.watchMode as string) ?? "platform";
  const connId = typeof cfg.connection === "string" ? cfg.connection : undefined;
  const [allConns, setAllConns] = useState<ConnectionRecord[]>([]);
  const [pickedType, setPickedType] = useState<string | null>(null);
  const [tables, setTables] = useState<string[]>([]);
  const [tablesLoading, setTablesLoading] = useState(false);

  useEffect(() => {
    listConnections()
      .then((rows) => setAllConns(Array.isArray(rows) ? (rows as ConnectionRecord[]) : []))
      .catch(() => setAllConns([]));
  }, []);

  const foundConn = connId ? allConns.find((c) => c.id === connId) ?? (connId === "platform" ? DEFAULT_PLATFORM_DB : undefined) : undefined;

  // Type defaults from the stored watch mode; postgres vs mysql inferred from the connection.
  const derivedType: string =
    watchMode === "webhook"
      ? "webhook"
      : watchMode === "poll"
        ? foundConn && (foundConn.type === "postgres" || foundConn.type === "mysql")
          ? foundConn.type
          : "postgres"
        : "platform";
  useEffect(() => {
    setPickedType(derivedType);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const connType = pickedType ?? derivedType;

  const platformConns = allConns.filter((c) => c.type === "platform");
  const dbOptions =
    connType === "platform"
      ? [DEFAULT_PLATFORM_DB, ...platformConns.map((c) => ({ id: c.id, name: c.name, type: c.type }))]
      : connType === "postgres" || connType === "mysql"
        ? allConns.filter((c) => c.type === connType).map((c) => ({ id: c.id, name: c.name, type: c.type }))
        : [];

  const selectedDb = connId && dbOptions.some((d) => d.id === connId) ? connId : undefined;

  // Live tables for the managed stores (general + dedicated platform DBs).
  // BYOD (postgres/mysql) has no introspection — the table is typed.
  useEffect(() => {
    if (connType !== "platform" || !selectedDb) {
      setTables([]);
      return;
    }
    setTablesLoading(true);
    listDatabaseTables(selectedDb)
      .then((r) => setTables((r.tables ?? []).map((t) => t.name)))
      .catch(() => setTables([]))
      .finally(() => setTablesLoading(false));
  }, [connType, selectedDb]);

  const set = (name: string, v: unknown) => onChange({ config: { ...cfg, [name]: v } });

  const pickType = (type: string) => {
    setPickedType(type);
    if (type === "platform") set("watchMode", "platform");
    else if (type === "webhook") set("watchMode", "webhook");
    else set("watchMode", "poll");
    const cur = connId ? allConns.find((c) => c.id === connId) : undefined;
    if (!cur || cur.type !== type) {
      const first = (type === "platform" ? [DEFAULT_PLATFORM_DB, ...platformConns] : allConns.filter((c) => c.type === type)).find((d) => d.id !== "platform");
      set("connection", first ? first.id : type === "platform" && platformConns.length === 0 ? "platform" : "");
      setTables([]);
    }
  };

  const typeOptions = [
    { id: "platform", text: "Platform (managed)" },
    { id: "postgres", text: "PostgreSQL (poll)" },
    { id: "mysql", text: "MySQL (poll)" },
    { id: "webhook", text: "Webhook (push)" },
  ];

  const isPlatformStore = connType === "platform" && selectedDb !== undefined;

  return (
    <Stack gap={4}>
      {BLOCK_TYPES.trigger_data_change.properties
        .filter((p) => !["connection", "table", "watchMode", "rowFilter", "declaredOutputs"].includes(p.name))
        .map((p) =>
          p.name === "pollInterval" && connType !== "postgres" && connType !== "mysql"
            ? null
            : (
                <PropertyRenderer
                  key={p.name}
                  prop={p}
                  value={cfg[p.name]}
                  onChange={(v) => set(p.name, v)}
                  nodeId={node.id}
                  config={cfg}
                  bindSources={bindSources}
                  functionsRefreshKey={functionsRefreshKey}
                />
              ),
        )}

      {connType === "webhook" ? (
        <InlineNotification kind="info" title="Webhook — external system pushes the change" subtitle="No connection is used: the webhook URL decides the table, and the payload sets the row. Configure the changeType so only matching events wake the flow." hideCloseButton lowContrast />
      ) : (
        <>
          <div key="dc-type" style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
            <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: 0 }}>Connection type</p>
            <ComboBox
              id={`${node.id}-dc-type`}
              titleText=""
              placeholder="Select how to detect changes"
              items={typeOptions}
              itemToString={(i) => (i ? i.text : "")}
              selectedItem={typeOptions.find((t) => t.id === connType) ?? null}
              onChange={({ selectedItem }) => {
                if (selectedItem) pickType(selectedItem.id);
              }}
              size="sm"
            />
            <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>
              {connType === "platform"
                ? "Platform = your managed store — events fire as writes happen"
                : connType === "webhook"
                  ? "Push"
                  : "Poll watches for added rows on an interval (needs a Postgres/MySQL database)"}
            </p>
          </div>

          <div key="dc-db" style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
            <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: 0 }}>
              Database{" "}
              {connId === "platform" && <Tag type="gray" size="sm">general</Tag>}
              {connId && connId !== "platform" && foundConn?.type === "platform" && <Tag type="blue" size="sm">dedicated</Tag>}
              {connType !== "platform" && foundConn && <Tag type="green" size="sm">{foundConn.type}</Tag>}
            </p>
            <ComboBox
              id={`${node.id}-dc-db`}
              titleText=""
              placeholder={
                dbOptions.length
                  ? "Select a database"
                  : connType === "platform"
                    ? "No platform databases yet — the general store is used"
                    : `No ${connType} connections — add one in Settings`
              }
              items={dbOptions.map((d) => ({ id: d.id, text: d.name }))}
              itemToString={(i) => (i ? i.text : "")}
              selectedItem={selectedDb ? { id: selectedDb, text: (dbOptions.find((d) => d.id === selectedDb)?.name ?? "") } : null}
              onChange={({ selectedItem }) => {
                if (selectedItem) set("connection", selectedItem.id);
              }}
              size="sm"
            />
            <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>
              {connId === "platform"
                ? "(Default) — tables live here unless you pick a dedicated database"
                : selectedDb
                  ? "Where the watched table lives"
                  : connType === "platform"
                    ? "Pick a database to list its tables"
                    : "Select a database to watch"}
            </p>
          </div>

          <div key="dc-table" style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
            <p style={{ fontSize: "0.75rem", fontWeight: 600, margin: 0 }}>Table {tablesLoading && <span style={{ fontWeight: 400, color: "var(--cds-text-secondary)" }}>(loading…)</span>}</p>
            <ComboBox
              id={`${node.id}-dc-table`}
              titleText=""
              placeholder={
                !selectedDb
                  ? "Select a database first"
                  : tablesLoading
                    ? "Loading tables…"
                    : tables.length
                      ? "Select or type table"
                      : isPlatformStore
                        ? "No tables yet — type to create"
                        : "Type the table to watch"
              }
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
            <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>
              {connType === "platform"
                ? tables.length
                  ? "Live tables from this database — or type a new name"
                  : "Type a table name here — writes create it in this database"
                : "External Postgres/MySQL — type the table name (poll watches for added rows)"}
            </p>
          </div>
        </>
      )}

      {connType !== "webhook" && (
        <KeyValueEditor
          nodeId={node.id}
          value={cfg.rowFilter}
          onChange={(v) => set("rowFilter", v)}
          title="Only when row matches"
          description="Fire only when the changed row matches every field here (equality) — e.g. status = open or amount = 100. Leave empty to fire on every change of the chosen kind."
          bindable={false}
          codeProp={{ type: "code", name: "rowFilter", displayName: "Only when row matches (JSON)", language: "json" }}
        />
      )}

      <DeclaredOutputsRenderer
        value={cfg.declaredOutputs}
        onChange={(v) => set("declaredOutputs", v)}
        lastOutput={lastOutput}
      />
    </Stack>
  );
}