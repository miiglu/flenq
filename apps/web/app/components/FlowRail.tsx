import { useMemo } from "react";
import { useNavigate } from "react-router";
import { Button } from "@carbon/react";
import { Add } from "@carbon/icons-react";
import { RailCard, RailStat } from "~/components/RightRail";
import type { RunRecord } from "~/lib/api";

/** Same shape the dashboard derives from its flow rows. */
export interface FlowRailStats {
  total: number;
  live: number;
  drafts: number;
  instances: number;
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

/**
 * The shared right rail for dashboard-section pages (Flows / Runs): Health +
 * stats, a 7-day success/failure doughnut, a 7-day activity sparkline, a
 * recent-activity feed, and quick actions. Everything derives from the `runs`
 * passed in (last ~200, all statuses) — no extra requests inside the rail.
 */
export function FlowRail({
  runs,
  running,
  stats,
  agentNames,
}: {
  runs: RunRecord[];
  /** In-flight runs — shown live in Health + pinned atop Recent activity. */
  running?: RunRecord[];
  /** Omit to hide the statistics rows (Health dot still renders). */
  stats?: FlowRailStats | null;
  agentNames?: Map<string, string>;
}) {
  const navigate = useNavigate();
  const live = running ?? [];

  const todayKey = new Date().toDateString();
  const todayFails = runs.filter((r) => r.status === "error" && new Date(r.createdAt).toDateString() === todayKey).length;

  const dayBuckets = useMemo(() => {
    const letters = ["S", "M", "T", "W", "T", "F", "S"];
    const days: { key: string; label: string; ok: number; err: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - i);
      days.push({ key: d.toDateString(), label: letters[d.getDay()], ok: 0, err: 0 });
    }
    const byKey = new Map(days.map((d) => [d.key, d]));
    for (const r of runs) {
      const b = byKey.get(new Date(r.createdAt).toDateString());
      if (b) {
        if (r.status === "error") b.err++;
        else b.ok++;
      }
    }
    return days;
  }, [runs]);

  const dayMax = Math.max(1, ...dayBuckets.map((b) => b.ok + b.err));
  const weekOk = dayBuckets.reduce((n, b) => n + b.ok, 0);
  const weekFail = dayBuckets.reduce((n, b) => n + b.err, 0);
  const weekTotal = weekOk + weekFail;

  // Doughnut geometry: r=40 → circumference ≈ 251.33, arc starts at 12 o'clock.
  const R = 40;
  const CIRC = 2 * Math.PI * R;
  const failArc = weekTotal > 0 ? (weekFail / weekTotal) * CIRC : 0;
  const failPct = weekTotal > 0 ? Math.round((weekFail / weekTotal) * 100) : 0;

  // Runs-mode stats: shown in Health when no flow stats are passed (Runs page).
  const { winTotal, winFail, winPct, winAvg } = useMemo(() => {
    const cutoff = Date.now() - 7 * 86_400_000;
    const win = runs.filter((r) => new Date(r.createdAt).getTime() >= cutoff);
    const fail = win.filter((r) => r.status === "error").length;
    return {
      winTotal: win.length,
      winFail: fail,
      winPct: win.length ? Math.round(((win.length - fail) / win.length) * 100) : null,
      winAvg: win.length ? Math.round(win.reduce((n, r) => n + (r.durationMs || 0), 0) / win.length) : null,
    };
  }, [runs]);

  const feed = [...live.slice(0, 3), ...runs].slice(0, 6);

  return (
    <>
      <RailCard title="Health">
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: "50%",
              display: "inline-block",
              background: todayFails ? "var(--cds-support-error)" : "var(--cds-support-success)",
            }}
          />
          <span style={{ fontSize: "0.875rem", fontWeight: 600 }}>
            {todayFails ? `${todayFails} failure${todayFails === 1 ? "" : "s"} today` : "All good"}
          </span>
        </div>
        {running !== undefined && (
          <div style={{ marginTop: "0.75rem" }}>
            <RailStat label="Running now" value={live.length} />
          </div>
        )}
        {stats ? (
          <div style={{ marginTop: running !== undefined ? 0 : "0.75rem" }}>
            <RailStat label="Flows" value={stats.total} />
            <RailStat label="Live" value={stats.live} />
            <RailStat label="Drafts" value={stats.drafts} />
            <RailStat label="Instances" value={stats.instances} />
          </div>
        ) : (
          <div style={{ marginTop: running !== undefined ? 0 : "0.75rem" }}>
            <RailStat label="Runs · 7d" value={winTotal} />
            <RailStat label="Failed" value={winFail} tone={winFail > 0 ? "danger" : undefined} />
            {winPct !== null && <RailStat label="Success rate" value={`${winPct}%`} />}
            {winAvg !== null && <RailStat label="Avg duration" value={winAvg < 1000 ? `${winAvg}ms` : `${(winAvg / 1000).toFixed(1)}s`} />}
          </div>
        )}
      </RailCard>

      <RailCard title="Runs · last 7 days">
        <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
          <svg width={104} height={104} viewBox="0 0 100 100" role="img" aria-label={`${weekTotal} runs, ${weekFail} failed`}>
            <circle cx="50" cy="50" r={R} fill="none" stroke="var(--cds-border-subtle-02)" strokeWidth="14" />
            {weekTotal > 0 && (
              <circle cx="50" cy="50" r={R} fill="none" stroke="var(--cds-support-success)" strokeWidth="14" />
            )}
            {failArc > 0 && (
              <circle
                cx="50"
                cy="50"
                r={R}
                fill="none"
                stroke="var(--cds-support-error)"
                strokeWidth="14"
                strokeDasharray={`${failArc} ${CIRC - failArc}`}
                transform="rotate(-90 50 50)"
              />
            )}
            <text x="50" y="48" textAnchor="middle" fontSize="18" fontWeight="700" fill="var(--cds-text-primary)">
              {weekTotal}
            </text>
            <text x="50" y="62" textAnchor="middle" fontSize="7" fill="var(--cds-text-secondary)">
              runs
            </text>
          </svg>
          <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem", fontSize: "0.8125rem" }}>
            <span style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--cds-support-success)" }} />
              {weekOk} ok
            </span>
            <span style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--cds-support-error)" }} />
              {weekFail} failed{weekTotal > 0 ? ` (${failPct}%)` : ""}
            </span>
          </div>
        </div>
      </RailCard>

      <RailCard title="Activity · last 7 days">
        <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: 44, marginBottom: 6 }}>
          {dayBuckets.map((b, i) => {
            const total = b.ok + b.err;
            const greenH = total ? Math.max(2, Math.round((b.ok / dayMax) * 44)) : 3;
            const redH = b.err ? Math.max(2, Math.round((b.err / dayMax) * 44)) : 0;
            return (
              <div
                key={i}
                style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "flex-end", height: 44 }}
                title={`${b.ok} ok / ${b.err} failed`}
              >
                {redH > 0 && <div style={{ height: redH, background: "var(--cds-support-error)", borderRadius: "2px 2px 0 0" }} />}
                <div
                  style={{
                    height: greenH,
                    background: total ? "var(--cds-support-success)" : "var(--cds-border-subtle-02)",
                    borderRadius: total ? "0 0 2px 2px" : "2px",
                  }}
                />
              </div>
            );
          })}
        </div>
        <div style={{ display: "flex", gap: 6, fontSize: "0.625rem", color: "var(--cds-text-secondary)" }}>
          {dayBuckets.map((b, i) => (
            <span key={i} style={{ flex: 1, textAlign: "center" }}>
              {b.label}
            </span>
          ))}
        </div>
      </RailCard>

      <RailCard title="Recent activity">
        {feed.length === 0 ? (
          <p style={{ fontSize: "0.8125rem", color: "var(--cds-text-secondary)", margin: 0 }}>No runs yet.</p>
        ) : (
          feed.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => navigate(r.agentId ? `/dashboard/runs?agent=${encodeURIComponent(r.agentId)}` : "/dashboard/runs")}
              style={{
                display: "flex",
                width: "100%",
                alignItems: "center",
                gap: "0.5rem",
                background: "none",
                border: "none",
                borderBottom: "1px solid var(--cds-border-subtle-01)",
                padding: "0.45rem 0",
                cursor: "pointer",
                textAlign: "left",
                font: "inherit",
              }}
            >
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: "50%",
                  flexShrink: 0,
                  background:
                    r.status === "error"
                      ? "var(--cds-support-error)"
                      : r.status === "running"
                        ? "var(--cds-info, #0f62fe)"
                        : "var(--cds-support-success)",
                }}
              />
              <span
                style={{
                  flex: 1,
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  fontSize: "0.8125rem",
                  fontWeight: 600,
                  color: "var(--cds-text-primary)",
                }}
              >
                {(r.agentId && agentNames?.get(r.agentId)) || "Flow"}
              </span>
              {r.status === "error" && (
                <span style={{ fontSize: "0.625rem", fontWeight: 700, color: "var(--cds-support-error)" }}>FAIL</span>
              )}
              {r.status === "running" && (
                <span style={{ fontSize: "0.625rem", fontWeight: 700, color: "var(--cds-info, #0f62fe)" }}>LIVE</span>
              )}
              <span style={{ fontSize: "0.6875rem", color: "var(--cds-text-secondary)", flexShrink: 0 }}>{timeAgo(r.createdAt)}</span>
            </button>
          ))
        )}
      </RailCard>

      <RailCard title="Quick actions">
        <Button size="sm" renderIcon={Add} style={{ width: "100%" }} onClick={() => navigate("/editor?new=1")}>
          New Flow
        </Button>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem", marginTop: "0.5rem" }}>
          <Button size="sm" kind="ghost" onClick={() => navigate("/dashboard")}>
            View Flows
          </Button>
          <Button size="sm" kind="ghost" onClick={() => navigate("/dashboard/runs")}>
            View Runs
          </Button>
          <Button size="sm" kind="ghost" onClick={() => navigate("/editor")}>
            Open Editor
          </Button>
          <Button size="sm" kind="ghost" onClick={() => navigate("/database")}>
            Database
          </Button>
        </div>
      </RailCard>
    </>
  );
}
