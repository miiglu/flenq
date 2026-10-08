import { Button } from "@carbon/react";
import { Renew } from "@carbon/icons-react";
import { RailCard } from "~/components/RightRail";
import type { DatabaseTrail } from "~/lib/api";

function fmtBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

function timeAgo(iso: string): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

const ACTION_LABEL: Record<string, string> = {
  query: "Queried",
  sql: "SQL",
  create_table: "Created",
  drop_table: "Dropped",
  insert_row: "Inserted",
  delete_row: "Deleted",
};

function UsageBar({ bytesUsed, quotaBytes }: { bytesUsed: number; quotaBytes: number }) {
  const pct = quotaBytes > 0 ? Math.min(100, Math.round((bytesUsed / quotaBytes) * 100)) : 0;
  const warn = pct >= 90;
  return (
    <div style={{ height: 5, background: "var(--cds-border-subtle-02)", borderRadius: 3 }}>
      <div
        style={{
          width: `${bytesUsed > 0 ? Math.max(pct, 2) : 0}%`,
          height: 5,
          borderRadius: 3,
          background: warn ? "var(--cds-support-error)" : "var(--cds-interactive, #0f62fe)",
        }}
      />
    </div>
  );
}

/**
 * Database section right rail: platform-wide totals + per-database usage bars,
 * today's activity, a 7-day trail sparkline with a 4-way action breakdown, and
 * the recent-action feed (errors shown inline). Data comes from
 * `GET /database/trail` — fetched by the page, refreshed after mutations.
 */
export function DatabaseTrailCard({ trail, onRefresh, refreshing }: { trail: DatabaseTrail | null; onRefresh?: () => void; refreshing?: boolean }) {
  const dbs = trail?.databases ?? [];
  const totalUsed = dbs.reduce((n, d) => n + d.bytesUsed, 0);
  const totalQuota = dbs.reduce((n, d) => n + d.quotaBytes, 0);
  const totalTables = dbs.reduce((n, d) => n + d.tables, 0);
  const totalRows = dbs.reduce((n, d) => n + d.rows, 0);

  const events = trail?.events ?? [];
  const breakdown = { query: 0, sql: 0, write: 0, ddl: 0 };
  for (const e of events) {
    if (e.action === "query") breakdown.query++;
    else if (e.action === "sql") breakdown.sql++;
    else if (e.action === "insert_row" || e.action === "delete_row") breakdown.write++;
    else if (e.action === "create_table" || e.action === "drop_table") breakdown.ddl++;
  }
  const dayMax = Math.max(1, ...(trail?.summary.days ?? []).map((b) => b.n));
  const dayTotal = (trail?.summary.days ?? []).reduce((n, b) => n + b.n, 0);

  return (
    <RailCard
      title="Storage & trail"
      action={
        <Button size="sm" kind="ghost" renderIcon={Renew} disabled={refreshing} onClick={onRefresh}>
          Refresh
        </Button>
      }
    >

      {/* Platform-wide aggregate across every database */}
      <div style={{ marginBottom: "0.9rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", alignItems: "baseline" }}>
          <span style={{ fontSize: "0.8125rem", fontWeight: 700 }}>All databases</span>
          <span style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>
            {fmtBytes(totalUsed)} / {fmtBytes(totalQuota)}
          </span>
        </div>
        <div style={{ marginTop: 5 }}>
          <UsageBar bytesUsed={totalUsed} quotaBytes={totalQuota} />
        </div>
        <div style={{ fontSize: "0.6875rem", color: "var(--cds-text-secondary)", marginTop: 4 }}>
          {dbs.length} database{dbs.length === 1 ? "" : "s"} · {totalTables} tables · {totalRows} rows
        </div>
      </div>

      {/* Per-database breakdown */}
      {dbs.map((d) => {
        const pct = d.quotaBytes > 0 ? Math.min(100, Math.round((d.bytesUsed / d.quotaBytes) * 100)) : 0;
        return (
          <div key={d.id} style={{ padding: "0.5rem 0", borderTop: "1px solid var(--cds-border-subtle-01)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", fontSize: "0.75rem" }}>
              <span style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{d.name}</span>
              <span style={{ color: pct >= 90 ? "var(--cds-support-error)" : "var(--cds-text-secondary)", flexShrink: 0 }}>
                {fmtBytes(d.bytesUsed)} / {fmtBytes(d.quotaBytes)} · {pct}%
              </span>
            </div>
            <div style={{ marginTop: 4 }}>
              <UsageBar bytesUsed={d.bytesUsed} quotaBytes={d.quotaBytes} />
            </div>
            <div style={{ fontSize: "0.625rem", color: "var(--cds-text-secondary)", marginTop: 3 }}>
              {d.tables} tables · {d.rows} rows
            </div>
          </div>
        );
      })}

      {/* Activity */}
      <div style={{ borderTop: "1px solid var(--cds-border-subtle-01)", marginTop: "0.5rem", paddingTop: "0.75rem" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.75rem" }}>
          <span style={{ fontWeight: 700 }}>
            {trail?.summary.today ?? 0} action{(trail?.summary.today ?? 0) === 1 ? "" : "s"} today
          </span>
          {(trail?.summary.failedToday ?? 0) > 0 && (
            <span style={{ color: "var(--cds-support-error)", fontWeight: 700 }}>{trail?.summary.failedToday} failed</span>
          )}
          <span style={{ marginLeft: "auto", color: "var(--cds-text-secondary)" }}>{dayTotal} · 7d</span>
        </div>
        <div style={{ display: "flex", alignItems: "flex-end", gap: 3, height: 26, marginTop: 6 }}>
          {(trail?.summary.days ?? []).map((b, i) => (
            <div
              key={i}
              style={{
                flex: 1,
                height: b.n ? Math.max(3, Math.round((b.n / dayMax) * 26)) : 3,
                background: b.n ? "var(--cds-interactive, #0f62fe)" : "var(--cds-border-subtle-02)",
                borderRadius: 2,
              }}
              title={`${b.d}: ${b.n} action${b.n === 1 ? "" : "s"}`}
            />
          ))}
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem 0.75rem", fontSize: "0.6875rem", color: "var(--cds-text-secondary)", marginTop: 8 }}>
          <span>{breakdown.query} queries</span>
          <span>{breakdown.sql} SQL</span>
          <span>{breakdown.write} writes</span>
          <span>{breakdown.ddl} DDL</span>
        </div>
      </div>

      {/* Recent trail feed */}
      <div style={{ borderTop: "1px solid var(--cds-border-subtle-01)", marginTop: "0.75rem", paddingTop: "0.75rem" }}>
        <p style={{ fontSize: "0.625rem", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--cds-text-secondary)", margin: "0 0 0.35rem" }}>
          Recent activity
        </p>
        {events.length === 0 ? (
          <p style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)", margin: 0 }}>No database activity yet.</p>
        ) : (
          events.slice(0, 8).map((e) => (
            <div key={e.id} style={{ padding: "0.4rem 0", borderBottom: "1px solid var(--cds-border-subtle-01)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <span
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: "50%",
                    flexShrink: 0,
                    background: e.ok ? "var(--cds-support-success)" : "var(--cds-support-error)",
                  }}
                />
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: "0.75rem", fontWeight: 600 }}>
                  {ACTION_LABEL[e.action] ?? e.action}
                  {e.tableName ? ` ${e.tableName}` : ""}
                </span>
                {e.connection !== "platform" && (
                  <span
                    style={{
                      fontSize: "0.5625rem",
                      color: "var(--cds-text-secondary)",
                      background: "var(--cds-layer-02)",
                      borderRadius: 3,
                      padding: "0.05rem 0.3rem",
                      maxWidth: 80,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                    }}
                  >
                    {dbs.find((d) => d.id === e.connection)?.name ?? e.connection}
                  </span>
                )}
                <span style={{ fontSize: "0.625rem", color: "var(--cds-text-secondary)", flexShrink: 0 }}>{timeAgo(e.at)}</span>
              </div>
              {!e.ok && e.error && (
                <p style={{ margin: "0.2rem 0 0 1.1rem", fontSize: "0.6875rem", color: "var(--cds-support-error)" }}>{e.error}</p>
              )}
            </div>
          ))
        )}
      </div>
    </RailCard>
  );
}
