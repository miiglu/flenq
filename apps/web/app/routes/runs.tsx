import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from "react";
import { useNavigate, useSearchParams } from "react-router";
import {
  Theme,
  Stack,
  Button,
  DataTable,
  Table,
  TableHead,
  TableRow,
  TableHeader,
  TableBody,
  TableCell,
  TableContainer,
  TableToolbar,
  TableToolbarContent,
  InlineLoading,
  InlineNotification,
  Tag,
  Checkbox,
  Modal,
} from "@carbon/react";
import { ArrowRight, ArrowLeft } from "@carbon/icons-react";
import { listRuns, listJournals, getAgent, listAgents } from "~/lib/api";
import type { RunRecord, JournalRecord, AgentRecord } from "~/lib/api";
import { AppHeader } from "~/components/AppHeader";
import { DashboardNav } from "~/components/DashboardNav";
import { ContentWithRail } from "~/components/RightRail";
import { FlowRail } from "~/components/FlowRail";
import { useAppTheme } from "~/lib/theme";
import { isAuthenticated } from "~/lib/auth";

export function meta() {
  return [{ title: "Flenq — Runs" }];
}

function fmtDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

const STATUS_TAG: Record<string, { label: string; kind: "green" | "red" }> = {
  success: { label: "Success", kind: "green" },
  error: { label: "Error", kind: "red" },
};

export default function Runs() {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useAppTheme();
  const [searchParams] = useSearchParams();
  const agentId = searchParams.get("agent");

  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [failuresOnly, setFailuresOnly] = useState(true);
  const [flowName, setFlowName] = useState<string | null>(null);

  // Timeline drawer (large modal): journals of the selected run's instance.
  const [selected, setSelected] = useState<RunRecord | null>(null);
  const [timeline, setTimeline] = useState<JournalRecord[] | null>(null);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [timelineError, setTimelineError] = useState<string | null>(null);

  // Rail data: independent of the table filters (always all statuses, all flows).
  const [railRuns, setRailRuns] = useState<RunRecord[]>([]);
  const [railAgents, setRailAgents] = useState<AgentRecord[]>([]);

  useEffect(() => {
    let alive = true;
    Promise.all([listRuns({ limit: 200 }).catch(() => [] as RunRecord[]), listAgents().catch(() => [] as AgentRecord[])]).then(
      ([railRows, agents]) => {
        if (!alive) return;
        setRailRuns(Array.isArray(railRows) ? railRows : []);
        setRailAgents(Array.isArray(agents) ? agents : []);
      },
    );
    return () => {
      alive = false;
    };
  }, []);

  const railNames = useMemo(() => new Map(railAgents.map((a) => [a.id, a.name])), [railAgents]);
  const rail = <FlowRail runs={railRuns} agentNames={railNames} />;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await listRuns({
        agentId: agentId ?? undefined,
        status: failuresOnly ? "error" : undefined,
        limit: 100,
      });
      setRuns(Array.isArray(rows) ? rows : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load runs");
    } finally {
      setLoading(false);
    }
  }, [agentId, failuresOnly]);

  useEffect(() => {
    if (!isAuthenticated()) {
      navigate("/login", { replace: true });
      return;
    }
    void load();
  }, [load, navigate]);

  useEffect(() => {
    if (!agentId) {
      setFlowName(null);
      return;
    }
    let alive = true;
    getAgent(agentId)
      .then((a) => {
        if (alive) setFlowName(a.name);
      })
      .catch(() => {
        if (alive) setFlowName(null);
      });
    return () => {
      alive = false;
    };
  }, [agentId]);

  const openRun = useCallback(async (run: RunRecord) => {
    setSelected(run);
    setTimeline(null);
    setTimelineError(null);
    setTimelineLoading(true);
    try {
      const rows = await listJournals(run.instanceId, 100);
      // Oldest first — the timeline reads top-down as the run happened.
      setTimeline([...(Array.isArray(rows) ? rows : [])].reverse());
    } catch (e) {
      setTimelineError(e instanceof Error ? e.message : "Failed to load timeline");
    } finally {
      setTimelineLoading(false);
    }
  }, []);

  const headers = useMemo(
    () => [
      { key: "started", header: "Started" },
      { key: "status", header: "Status" },
      { key: "failedNode", header: "Failed node" },
      { key: "duration", header: "Duration" },
      { key: "instance", header: "Instance" },
      { key: "actions", header: "" },
    ],
    [],
  );

  return (
    <Theme theme={theme}>
      <AppHeader theme={theme} onToggleTheme={toggleTheme} current="dashboard" />
      <DashboardNav current="runs" />

      <main style={{ padding: "7.5rem clamp(1.25rem, 6vw, 7rem) 3rem", background: "var(--cds-background)", minHeight: "100vh" }}>
        <ContentWithRail stickyTop={104} rail={rail}>
          <Stack gap={6}>
            <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between" }}>
              <div>
                <h1 style={{ fontFamily: "Geist", fontSize: "1.75rem", fontWeight: 700, margin: 0 }}>Runs</h1>
                <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.875rem", marginTop: "0.25rem" }}>
                  {flowName ? `Recent runs of ${flowName}.` : "Recent runs across your flows."} Kept 30 days.
                </p>
              </div>
              <Button kind="ghost" renderIcon={ArrowLeft} onClick={() => navigate("/dashboard")}>
                Back to flows
              </Button>
            </div>

            {error && (
              <InlineNotification kind="error" title="Action failed" subtitle={error} onCloseButtonClick={() => setError(null)} lowContrast />
            )}

            {loading ? (
              <div style={{ padding: "2rem" }}>
                <InlineLoading description="Loading runs…" />
              </div>
            ) : (
              <DataTable rows={runs.map((r) => ({ id: String(r.id) })) as never} headers={headers as never}>
                {({ rows: trows, getHeaderProps, getTableProps, getRowProps }) => (
                  <TableContainer title="" description="">
                    <TableToolbar>
                      <TableToolbarContent style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
                        <Checkbox
                          id="failures-only"
                          labelText="Failures only"
                          checked={failuresOnly}
                          onChange={(e: ChangeEvent<HTMLInputElement>) => setFailuresOnly(e.target.checked)}
                        />
                      </TableToolbarContent>
                    </TableToolbar>
                    <div style={{ overflowX: "auto" }}>
                      <Table {...getTableProps()}>
                        <TableHead>
                          <TableRow>
                            {headers.map((h) => {
                              const hp = getHeaderProps({ header: h }) as Record<string, unknown>;
                              const { key: _hk, ...headerRest } = hp;
                              return <TableHeader key={h.key} {...(headerRest as object)}>{h.header}</TableHeader>;
                            })}
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {trows.map((tr) => {
                            const run = runs.find((r) => String(r.id) === tr.id);
                            if (!run) return null;
                            const rp = getRowProps({ row: tr }) as Record<string, unknown>;
                            const { key: _rk, ...rowRest } = rp;
                            const tag = STATUS_TAG[run.status] ?? { label: run.status, kind: "gray" as const };
                            return (
                              <TableRow key={run.id} {...(rowRest as object)}>
                                <TableCell>{fmtTime(run.startedAt)}</TableCell>
                                <TableCell>
                                  <Tag type={tag.kind as never} size="sm">{tag.label}</Tag>
                                </TableCell>
                                <TableCell>{run.failedNode ?? (run.status === "error" ? "run error" : "n/a")}</TableCell>
                                <TableCell>{fmtDuration(run.durationMs)}</TableCell>
                                <TableCell style={{ fontFamily: "monospace", fontSize: "0.75rem" }}>{run.instanceId}</TableCell>
                                <TableCell>
                                  <Button kind="ghost" size="sm" renderIcon={ArrowRight} onClick={() => void openRun(run)}>
                                    View
                                  </Button>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                    {runs.length === 0 && (
                      <div style={{ padding: "2rem", textAlign: "center", color: "var(--cds-text-secondary)", fontSize: "0.875rem" }}>
                        {failuresOnly ? "No failures. Uncheck “Failures only” to see all runs." : "No runs yet — runs appear here once a flow executes."}
                      </div>
                    )}
                  </TableContainer>
                )}
              </DataTable>
            )}
          </Stack>
        </ContentWithRail>
      </main>

      <Modal
        open={!!selected}
        size="lg"
        onRequestClose={() => setSelected(null)}
        onRequestSubmit={() => setSelected(null)}
        modalHeading={selected ? `Run timeline · ${selected.status === "error" ? "failed" : "ok"}` : "Run timeline"}
        primaryButtonText="Close"
      >
        {selected && (
          <Stack gap={3}>
            <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.8125rem", margin: 0 }}>
              {fmtTime(selected.startedAt)} · turn {selected.turn} · {fmtDuration(selected.durationMs)} · {selected.instanceId}
            </p>
            {selected.status === "error" && selected.error && (
              <InlineNotification
                kind="error"
                title={selected.failedNode ? `Failed at ${selected.failedNode}` : "Run failed"}
                subtitle={selected.error}
                lowContrast
              />
            )}
            {timelineLoading && <InlineLoading description="Loading timeline…" />}
            {timelineError && (
              <InlineNotification kind="error" title="Timeline unavailable" subtitle={timelineError} lowContrast />
            )}
            {timeline?.map((j) => {
              const isLifecycle = j.nodeId.startsWith("run.");
              const state = j.status === "running" ? "…" : j.success ? "✓" : "✗";
              const color = j.success ? "var(--cds-support-success)" : j.status === "running" ? "var(--cds-text-secondary)" : "var(--cds-support-error)";
              const dur =
                j.startedAt && j.createdAt ? fmtDuration(Math.max(0, new Date(j.createdAt).getTime() - new Date(j.startedAt).getTime())) : null;
              return (
                <details key={j.id} style={{ borderBottom: "1px solid var(--cds-border-subtle-01)", paddingBottom: "0.5rem" }}>
                  <summary style={{ cursor: "pointer", display: "flex", gap: "0.75rem", alignItems: "center", listStyle: "none", fontSize: "0.8125rem" }}>
                    <span style={{ color, fontWeight: 700, width: "1rem" }}>{state}</span>
                    <span style={{ fontFamily: "monospace", fontWeight: isLifecycle ? 400 : 600 }}>{j.nodeId}</span>
                    <span style={{ color: "var(--cds-text-secondary)" }}>{dur}</span>
                    <span style={{ color: "var(--cds-text-secondary)" }}>turn {j.turn}</span>
                  </summary>
                  {j.error && (
                    <p style={{ color: "var(--cds-support-error)", fontSize: "0.75rem", margin: "0.4rem 0 0 1.75rem" }}>{j.error}</p>
                  )}
                  <pre
                    style={{
                      margin: "0.4rem 0 0 1.75rem",
                      padding: "0.5rem",
                      background: "var(--cds-layer-01)",
                      borderRadius: "4px",
                      fontSize: "0.6875rem",
                      overflowX: "auto",
                      maxHeight: 240,
                    }}
                  >
                    {(() => {
                      try {
                        const parsed = JSON.parse(j.outputJson) as unknown;
                        return JSON.stringify(parsed, null, 2);
                      } catch {
                        return j.outputJson;
                      }
                    })()}
                  </pre>
                </details>
              );
            })}
            {timeline && timeline.length === 0 && (
              <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.8125rem" }}>No journal rows for this instance.</p>
            )}
          </Stack>
        )}
      </Modal>
    </Theme>
  );
}
