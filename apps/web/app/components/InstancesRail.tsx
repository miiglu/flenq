import { useMemo } from "react";
import { useNavigate } from "react-router";
import { RailCard, RailStat } from "~/components/RightRail";
import type { AgentRecord, InstanceRecord, RunRecord } from "~/lib/api";

function timeAgo(iso: string): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/** First segment of an instance id — ids are `flow:<agent>[:session]` or a UUID. */
function shortId(id: string): string {
  return id.length > 18 ? `${id.slice(0, 18)}…` : id;
}

/**
 * Right rail for the Instances tab — the "trail" card: health + counts, a
 * 7-day run activity sparkline, the busiest instances of the window, and a
 * recent-runs feed. Everything derives from the page's loaded runs (last ~200)
 * — no extra requests inside the rail.
 */
export function InstancesRail({
  instances,
  runs,
  running,
  agents,
}: {
  instances: InstanceRecord[];
  runs: RunRecord[];
  running: RunRecord[];
  agents: AgentRecord[];
}) {
  const navigate = useNavigate();
  const agentNames = useMemo(() => new Map(agents.map((a) => [a.id, a.name])), [agents]);
  const liveInstances = useMemo(() => new Set(running.map((r) => r.instanceId)), [running]);
  const active = instances.filter((i) => i.active !== false).length;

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

  const todayKey = new Date().toDateString();
  const todayRuns = runs.filter((r) => new Date(r.createdAt).toDateString() === todayKey);
  const todayFails = todayRuns.filter((r) => r.status === "error").length;

  // Busiest instances in the loaded window — the per-instance trail.
  const busiest = useMemo(() => {
    const counts = new Map<string, { n: number; agentId: string | null; status: RunRecord["status"] }>();
    for (const r of [...running, ...runs]) {
      const cur = counts.get(r.instanceId);
      counts.set(r.instanceId, {
        n: (cur?.n ?? 0) + 1,
        agentId: r.agentId ?? cur?.agentId ?? null,
        status: r.status === "error" || cur?.status === "error" ? "error" : r.status,
      });
    }
    return [...counts.entries()]
      .sort((a, b) => b[1].n - a[1].n)
      .slice(0, 5)
      .map(([instanceId, v]) => ({ instanceId, ...v }));
  }, [runs, running]);
  const busiestMax = Math.max(1, ...busiest.map((b) => b.n));

  const feed = [...running.slice(0, 3), ...runs].slice(0, 6);

  return (
    <>
      <RailCard title="Instances & trail">
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: "50%",
              display: "inline-block",
              background: liveInstances.size > 0 ? "var(--cds-info, #0f62fe)" : "var(--cds-support-success)",
            }}
          />
          <span style={{ fontSize: "0.875rem", fontWeight: 600 }}>
            {liveInstances.size > 0
              ? `${liveInstances.size} running now`
              : todayFails
                ? `${todayFails} failure${todayFails === 1 ? "" : "s"} today`
                : "All idle"}
          </span>
        </div>
        <div style={{ marginTop: "0.75rem" }}>
          <RailStat label="Instances" value={instances.length} />
          <RailStat label="Active" value={active} />
          <RailStat label="Flows covered" value={new Set(instances.map((i) => i.agentId)).size} />
          <RailStat label="Runs today" value={todayRuns.length} />
          <RailStat label="Failed today" value={todayFails} tone={todayFails > 0 ? "danger" : undefined} />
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

      <RailCard title="Busiest instances">
        {busiest.length === 0 ? (
          <p style={{ fontSize: "0.8125rem", color: "var(--cds-text-secondary)", margin: 0 }}>No runs yet.</p>
        ) : (
          busiest.map((b) => (
            <button
              key={b.instanceId}
              type="button"
              onClick={() => navigate(`/dashboard/runs?instance=${encodeURIComponent(b.instanceId)}`)}
              style={{ display: "block", width: "100%", background: "none", border: "none", padding: "0.35rem 0", cursor: "pointer", textAlign: "left", font: "inherit" }}
            >
              <span style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", fontSize: "0.75rem" }}>
                <span
                  style={{
                    fontFamily: "monospace",
                    color: b.status === "error" ? "var(--cds-support-error)" : "var(--cds-text-primary)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {shortId(b.instanceId)}
                </span>
                <span style={{ fontWeight: 700, flexShrink: 0 }}>{b.n}</span>
              </span>
              <span style={{ display: "block", height: 4, marginTop: 3, background: "var(--cds-border-subtle-02)", borderRadius: 2 }}>
                <span
                  style={{
                    display: "block",
                    height: 4,
                    borderRadius: 2,
                    width: `${Math.round((b.n / busiestMax) * 100)}%`,
                    background: b.status === "error" ? "var(--cds-support-error)" : "var(--cds-info, #0f62fe)",
                  }}
                />
              </span>
            </button>
          ))
        )}
      </RailCard>

      <RailCard title="Recent activity">
        {feed.length === 0 ? (
          <p style={{ fontSize: "0.8125rem", color: "var(--cds-text-secondary)", margin: 0 }}>No runs yet.</p>
        ) : (
          feed.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => navigate(`/dashboard/runs?instance=${encodeURIComponent(r.instanceId)}`)}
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
                {(r.agentId && agentNames.get(r.agentId)) || "Flow"}
              </span>
              <span
                style={{
                  fontFamily: "monospace",
                  fontSize: "0.6875rem",
                  color: "var(--cds-text-secondary)",
                  maxWidth: "38%",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  flexShrink: 1,
                }}
              >
                {shortId(r.instanceId)}
              </span>
              {r.status === "error" && (
                <span style={{ fontSize: "0.625rem", fontWeight: 700, color: "var(--cds-support-error)", flexShrink: 0 }}>FAIL</span>
              )}
              {r.status === "running" && (
                <span style={{ fontSize: "0.625rem", fontWeight: 700, color: "var(--cds-info, #0f62fe)", flexShrink: 0 }}>LIVE</span>
              )}
              <span style={{ fontSize: "0.6875rem", color: "var(--cds-text-secondary)", flexShrink: 0 }}>{timeAgo(r.createdAt)}</span>
            </button>
          ))
        )}
      </RailCard>
    </>
  );
}
