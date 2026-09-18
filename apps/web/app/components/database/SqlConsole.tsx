import { useCallback, useState } from "react";
import {
  Button,
  CodeSnippet,
  Dropdown,
  InlineLoading,
  InlineNotification,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tag,
  TextArea,
} from "@carbon/react";
import { Play, TrashCan } from "@carbon/icons-react";
import { sqlConsole } from "~/lib/api";
import type { DatabaseTableInfo } from "~/lib/api";

const EXAMPLES: { label: string; sql: string }[] = [
  { label: "SELECT (filter)", sql: "SELECT * FROM leads WHERE status = 'open' LIMIT 20;" },
  { label: "SELECT (columns)", sql: "SELECT chat_id, customer_name FROM leads WHERE budget_tier = 'Enterprise' LIMIT 10;" },
  { label: "INSERT", sql: "INSERT INTO leads (chat_id, customer_name, status) VALUES ('tg:999', 'Ada', 'contacted');" },
  { label: "UPDATE", sql: "UPDATE leads SET status = 'confirmed' WHERE chat_id = 'tg:999';" },
  { label: "DELETE", sql: "DELETE FROM leads WHERE chat_id = 'tg:999';" },
  { label: "CREATE TABLE", sql: "CREATE TABLE leads (chat_id TEXT PRIMARY KEY, customer_name TEXT NOT NULL, status TEXT DEFAULT 'open' INDEXED, budget_tier TEXT);" },
  { label: "CREATE INDEX", sql: "CREATE INDEX ON leads(status);" },
  { label: "DROP TABLE", sql: "DROP TABLE leads;" },
];

function cellValue(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

export function SqlConsole({ connectionId, connectionName, tables, onMutated }: { connectionId: string; connectionName?: string; tables: DatabaseTableInfo[]; onMutated?: () => void }) {
  const [sqlText, setSqlText] = useState("SELECT * FROM leads LIMIT 20;");
  const [rows, setRows] = useState<unknown[]>([]);
  const [result, setResult] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastSql, setLastSql] = useState<string>("");

  const run = useCallback(async () => {
    const sql = sqlText.trim();
    if (!sql) {
      setError("SQL is required");
      return;
    }
    setBusy(true);
    setError(null);
    setLastSql(sql);
    try {
      const res = await sqlConsole(connectionId, sql);
      if (!res.ok) {
        setError(res.error ?? "Query failed");
        setRows([]);
        setResult(null);
        return;
      }
      if (res.rows) setRows(res.rows);
      else setRows([]);
      setResult(res.result ?? null);
      // mutate -> refresh table list / counts without full page reload
      const upper = sql.toUpperCase();
      if (/\b(CREATE|DROP|INSERT|UPDATE|DELETE)\b/.test(upper)) onMutated?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setRows([]);
      setResult(null);
    } finally {
      setBusy(false);
    }
  }, [connectionId, sqlText, onMutated]);

  const resultColumns = rows.length
    ? Array.from(new Set(rows.flatMap((r) => (r && typeof r === "object" ? Object.keys(r as Record<string, unknown>) : [])))).sort()
    : [];

  return (
    <div style={{ border: "1px solid var(--cds-border-subtle-00)", borderRadius: 8, overflow: "hidden" }}>
      <div style={{ padding: "0.75rem 1rem", borderBottom: "1px solid var(--cds-border-subtle-00)", background: "var(--cds-layer-01)", display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem" }}>
        <div>
          <h3 style={{ margin: 0, fontFamily: "Geist", fontSize: "0.9375rem", fontWeight: 700 }}>SQL Console</h3>
          <p style={{ margin: 0, color: "var(--cds-text-secondary)", fontSize: "0.75rem" }}>
            CREATE / DROP / SELECT / INSERT / UPDATE / DELETE + CREATE INDEX. Scoped per owner, quota-aware.
          </p>
        </div>
        <Tag type="teal" size="sm">sqlite · {connectionName ?? connectionId}</Tag>
      </div>

      <div style={{ padding: "1rem", display: "grid", gap: "0.75rem" }}>
        <Stack gap={3}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem" }}>
            {EXAMPLES.map((ex) => (
              <Button key={ex.label} kind="ghost" size="sm" onClick={() => setSqlText(ex.sql)}>
                {ex.label}
              </Button>
            ))}
            {tables.length > 0 && (
              <Dropdown
                id="sql-table-picker"
                titleText=""
                label="Insert table name"
                items={tables.map((t) => ({ id: t.name, text: t.name }))}
                itemToString={(i) => (i ? i.text : "")}
                selectedItem={null}
                onChange={({ selectedItem }) => {
                  if (selectedItem?.id) setSqlText((prev) => (prev.trim() ? `${prev.trim()} ` : "") + selectedItem.id);
                }}
                size="sm"
                style={{ minWidth: 160 }}
              />
            )}
          </div>

          <TextArea
            id="sql-console-input"
            labelText="SQL"
            placeholder="SELECT * FROM leads WHERE status = 'open' LIMIT 20;"
            value={sqlText}
            onChange={(e) => setSqlText(e.target.value)}
            rows={4}
            style={{ fontFamily: "monospace", fontSize: "0.8125rem" }}
          />

          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
            <Button renderIcon={Play} onClick={() => void run()} disabled={busy}>
              {busy ? "Running…" : "Run"}
            </Button>
            <Button kind="ghost" size="sm" renderIcon={TrashCan} onClick={() => { setSqlText(""); setRows([]); setResult(null); setError(null); }}>
              Clear
            </Button>
            {busy && <InlineLoading description="Running…" />}
          </div>

          {error && <InlineNotification kind="error" title="SQL failed" subtitle={error} lowContrast onCloseButtonClick={() => setError(null)} />}
          {lastSql && !error && <CodeSnippet type="single" feedback="Copied" copyButtonDescription="Copy SQL">{lastSql}</CodeSnippet>}

          {rows.length > 0 ? (
            <div style={{ overflowX: "auto", border: "1px solid var(--cds-border-subtle-00)", borderRadius: 6 }}>
              <div style={{ padding: "0.5rem 0.75rem", borderBottom: "1px solid var(--cds-border-subtle-00)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>{rows.length} row{rows.length === 1 ? "" : "s"}</span>
                <Tag type="gray" size="sm">{resultColumns.length} col{resultColumns.length === 1 ? "" : "s"}</Tag>
              </div>
              <Table size="sm">
                <TableHead>
                  <TableRow>
                    <TableHeader>#</TableHeader>
                    {resultColumns.map((c) => (
                      <TableHeader key={c}>{c}</TableHeader>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((r, idx) => {
                    const data = r as Record<string, unknown>;
                    return (
                      <TableRow key={idx}>
                        <TableCell style={{ color: "var(--cds-text-secondary)" }}>{idx + 1}</TableCell>
                        {resultColumns.map((c) => (
                          <TableCell key={c}>{cellValue(data[c])}</TableCell>
                        ))}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          ) : result !== null && !error ? (
            <CodeSnippet type="multi" feedback="Copied">
              {typeof result === "string" ? result : JSON.stringify(result, null, 2)}
            </CodeSnippet>
          ) : null}
        </Stack>
      </div>
    </div>
  );
}
