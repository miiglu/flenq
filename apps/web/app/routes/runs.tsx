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
  Dropdown,
  Modal,
} from "@carbon/react";
import { ArrowRight, ArrowLeft } from "@carbon/icons-react";
import { listRuns, listRunningRuns, listJournals, getAgent, listAgents, listInstances } from "~/lib/api";
import type { RunRecord, JournalRecord, AgentRecord, InstanceRecord } from "~/lib/api";
import { AppHeader } from "~/components/AppHeader";
import { DashboardNav } from "~/components/DashboardNav";
import { ContentWithRail } from "~/components/RightRail";
import { FlowRail } from "~/components/FlowRail";
import { PageNav } from "~/components/PageNav";
import { RunGraph } from "~/components/RunGraph";
import type { RunGraphModel, RunGraphNodeStatus } from "~/components/RunGraph";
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

/** Server page size — fetched as size+1 so the extra row detects "has more". */
const PAGE_SIZE = 50;

const STATUS_TAG: Record<string, { label: string; kind: "green" | "red" | "teal" }> = {
  success: { label: "Success", kind: "green" },
  error: { label: "Error", kind: "red" },
  running: { label: "Running", kind: "teal" },
};

export default function Runs() {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useAppTheme();
  const [searchParams] = useSearchParams();
  const agentId = searchParams.get("agent");
  const instanceId = searchParams.get("instance");

  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [running, setRunning] = useState<RunRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [failuresOnly, setFailuresOnly] = useState(false);
  const [flowName, setFlowName] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [instances, setInstances] = useState<InstanceRecord[]>([]);

  // Timeline drawer (large modal): journals of the selected run's instance.
  const [selected, setSelected] = useState<RunRecord | null>(null);
  const [timeline, setTimeline] = useState<JournalRecord[] | null>(null);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [timelineError, setTimelineError] = useState<string | null>(null);
  const [runGraph, setRunGraph] = useState<RunGraphModel | null>(null);
  const [graphSelected, setGraphSelected] = useState<string | null>(null);

  // Rail data: independent of the table filters (always all statuses, all flows).
  const [railRuns, setRailRuns] = useState<RunRecord[]>([]);
  const [railAgents, setRailAgents] = useState<AgentRecord[]>([]);

  // Rail runs: all statuses (independent of "Failures only") but scoped to the
  // page's flow/instance filter — the rail reflects the view you're looking at.
  useEffect(() => {
    let alive = true;
    listRuns({ agentId: agentId ?? undefined, instanceId: instanceId ?? undefined, limit: 200 })
      .catch(() => [] as RunRecord[])
      .then((railRows) => {
        if (alive) setRailRuns(Array.isArray(railRows) ? railRows : []);
      });
    return () => {
      alive = false;
    };
  }, [agentId, instanceId]);

  useEffect(() => {
    let alive = true;
    listAgents()
      .catch(() => [] as AgentRecord[])
      .then((agents) => {
        if (alive) setRailAgents(Array.isArray(agents) ? agents : []);
      });
    return () => {
      alive = false;
    };
  }, []);

  const railNames = useMemo(() => new Map(railAgents.map((a) => [a.id, a.name])), [railAgents]);
  const rail = <FlowRail runs={railRuns} running={running} agentNames={railNames} />;

  // Flow filter by name — URL-driven (?agent=) like the rest of the page.
  const flowItems = useMemo(
    () => [{ id: "all", text: "All flows" }, ...railAgents.map((a) => ({ id: a.id, text: a.name }))],
    [railAgents],
  );
  // Effective flow for the current view: explicit ?agent= wins; otherwise the
  // owning flow of the selected instance (e.g. arriving from the Instances
  // tab). Derived locally — never rewrites the URL, so no double load.
  const effectiveAgentId = useMemo(
    () => agentId ?? instances.find((i) => i.id === instanceId)?.agentId ?? null,
    [agentId, instances, instanceId],
  );
  const selectedFlow = flowItems.find((i) => i.id === (effectiveAgentId ?? "all")) ?? flowItems[0];
  const gotoFlow = useCallback(
    (id: string) => {
      navigate(id === "all" ? "/dashboard/runs" : `/dashboard/runs?agent=${encodeURIComponent(id)}`);
    },
    [navigate],
  );

  // Instance filter — scoped to the selected flow's instances (all of the
  // caller's instances when no flow is picked). URL-driven (?instance=).
  useEffect(() => {
    let alive = true;
    listInstances()
      .catch(() => [] as InstanceRecord[])
      .then((rows) => {
        if (alive) setInstances(Array.isArray(rows) ? rows : []);
      });
    return () => {
      alive = false;
    };
  }, []);

  const instanceScope = useMemo(
    () => (effectiveAgentId ? instances.filter((i) => i.agentId === effectiveAgentId) : instances),
    [instances, effectiveAgentId],
  );
  const instanceItems = useMemo(
    () => [{ id: "all", text: "All instances" }, ...instanceScope.map((i) => ({ id: i.id, text: i.id }))],
    [instanceScope],
  );
  const selectedInstance = instanceItems.find((i) => i.id === (instanceId ?? "all")) ?? instanceItems[0];
  const gotoInstance = useCallback(
    (id: string) => {
      if (id === "all") {
        navigate(agentId ? `/dashboard/runs?agent=${encodeURIComponent(agentId)}` : "/dashboard/runs");
        return;
      }
      // Keep both filters in sync: an instance always belongs to one flow.
      const flow = agentId ?? instances.find((i) => i.id === id)?.agentId;
      const q = new URLSearchParams();
      if (flow) q.set("agent", flow);
      q.set("instance", id);
      navigate(`/dashboard/runs?${q.toString()}`);
    },
      [navigate, agentId, instances],
  );

  const load = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) setLoading(true);
      setError(null);
      try {
        // Running rows are unfiltered upstream — scope them to this page's
        // filters (flow/instance/failures) before display.
        const scoped = (rows: RunRecord[]) =>
          rows.filter(
            (r) =>
              (!agentId || r.agentId === agentId) &&
              (!instanceId || r.instanceId === instanceId) &&
              (!failuresOnly || r.status === "error"),
          );
        const [rows, runRows] = await Promise.all([
          listRuns({
            agentId: agentId ?? undefined,
            instanceId: instanceId ?? undefined,
            status: failuresOnly ? "error" : undefined,
            limit: PAGE_SIZE + 1,
            offset: page * PAGE_SIZE,
          }),
          listRunningRuns().catch(() => [] as RunRecord[]),
        ]);
        const pageRows = Array.isArray(rows) ? rows : [];
        setHasMore(pageRows.length > PAGE_SIZE);
        setRuns(pageRows.slice(0, PAGE_SIZE));
        setRunning(scoped(Array.isArray(runRows) ? runRows : []));
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load runs");
      } finally {
        if (!opts?.silent) setLoading(false);
      }
    },
    [agentId, instanceId, failuresOnly, page],
  );

  // Any filter change returns to the first page.
  useEffect(() => {
    setPage(0);
  }, [agentId, instanceId, failuresOnly]);

  useEffect(() => {
    if (!isAuthenticated()) {
      navigate("/login", { replace: true });
      return;
    }
    void load();
  }, [load, navigate]);

  // Realtime (Option A): silent refresh every 8s while the tab is visible —
  // hidden tabs skip it entirely, so an idle tab costs ~0 rows read.
  useEffect(() => {
    const iv = setInterval(() => {
      if (!document.hidden) void load({ silent: true });
    }, 8000);
    return () => clearInterval(iv);
  }, [load]);

  // Live duration tick for in-flight rows (off when nothing is running).
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (running.length === 0) return;
    const iv = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(iv);
  }, [running.length]);

  useEffect(() => {
    if (!effectiveAgentId) {
      setFlowName(null);
      return;
    }
    let alive = true;
    getAgent(effectiveAgentId)
      .then((a) => {
        if (alive) setFlowName(a.name);
      })
      .catch(() => {
        if (alive) setFlowName(null);
      });
    return () => {
      alive = false;
    };
  }, [effectiveAgentId]);

  const openRun = useCallback(
    async (run: RunRecord) => {
      setSelected(run);
      setTimeline(null);
      setTimelineError(null);
      setTimelineLoading(true);
      setRunGraph(null);
      setGraphSelected(null);
      // Schematic for the run modal. Deployed runs draw their deploy-time
      // snapshot (exact wiring the run executed); test/fresh runs fall back to
      // the flow's current graph.
      const toModel = (fg: { nodes?: Array<{ id: string; type?: string; name?: string }>; edges?: Array<{ source: string; target: string }> } | null | undefined) => {
        if (!Array.isArray(fg?.nodes) || fg.nodes.length === 0) return null;
        return {
          nodes: fg.nodes.map((n) => ({ id: n.id, type: n.type, name: n.name })),
          edges: (Array.isArray(fg.edges) ? fg.edges : []).filter((e) => e?.source && e?.target),
        };
      };
      const snapshot = toModel(
        (instances.find((i) => i.id === run.instanceId)?.flowGraph ?? null) as {
          nodes?: Array<{ id: string; type?: string; name?: string }>;
          edges?: Array<{ source: string; target: string }>;
        } | null,
      );
      if (snapshot) {
        setRunGraph(snapshot);
      } else if (run.agentId) {
        void getAgent(run.agentId)
          .then((a) => setRunGraph(toModel(a.flowGraph as never)))
          .catch(() => {
            /* schematic optional */
          });
      }
      try {
        const rows = await listJournals(run.instanceId, 100);
        // Oldest first — the timeline reads top-down as the run happened.
        setTimeline([...(Array.isArray(rows) ? rows : [])].reverse());
      } catch (e) {
        setTimelineError(e instanceof Error ? e.message : "Failed to load timeline");
      } finally {
        setTimelineLoading(false);
      }
    },
    [instances],
  );

  // Node statuses for the schematic: this run's turn only, last write wins
  // (retries re-journal the same node). Lifecycle rows (run.*) have no box.
  const graphStatusByNode = useMemo(() => {
    const m = new Map<string, RunGraphNodeStatus>();
    if (!selected || !timeline) return m;
    for (const j of timeline) {
      if (j.turn !== selected.turn || j.nodeId.startsWith("run.")) continue;
      m.set(j.nodeId, j.status === "running" ? "running" : j.success ? "success" : "error");
    }
    return m;
  }, [timeline, selected]);

  // Live timeline: while a RUNNING run's timeline is open, re-poll journals
  // every 2s (visible tabs only) so node states and outputs land in realtime.
  // The SSE journal stream still works untouched — polling here is deliberate:
  // the modal is short-lived and the SSE loop polls D1 continuously per viewer.
  useEffect(() => {
    if (!selected || selected.status !== "running") return;
    const iv = setInterval(() => {
      if (document.hidden) return;
      void listJournals(selected.instanceId, 100)
        .then((rows) => setTimeline([...(Array.isArray(rows) ? rows : [])].reverse()))
        .catch(() => {
          /* keep last good timeline */
        });
    }, 2000);
    return () => clearInterval(iv);
  }, [selected]);

  const headers = useMemo(
    () => [
      { key: "started", header: "Started" },
      { key: "status", header: "Status" },
      { key: "failedNode", header: "Failed / current node" },
      { key: "duration", header: "Duration" },
      { key: "retries", header: "Retries" },
      { key: "instance", header: "Instance" },
      { key: "actions", header: "" },
    ],
    [],
  );

  // In-flight runs pinned above finished ones — page 1 only.
  const displayRows = useMemo(() => (page === 0 ? [...running, ...runs] : runs), [running, runs, page]);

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
                  {flowName
                    ? `Recent runs of ${flowName}.`
                    : instanceId
                      ? `Recent runs of instance ${instanceId}.`
                      : "Recent runs across your flows."}{" "}
                  Kept 30 days.
                </p>
              </div>
              <div style={{ display: "flex", gap: "0.5rem" }}>
                {(agentId || instanceId) && (
                  <Button kind="ghost" onClick={() => navigate("/dashboard/runs")}>
                    Show all runs
                  </Button>
                )}
                <Button kind="ghost" renderIcon={ArrowLeft} onClick={() => navigate("/dashboard")}>
                  Back to flows
                </Button>
              </div>
            </div>

            {error && (
              <InlineNotification kind="error" title="Action failed" subtitle={error} onCloseButtonClick={() => setError(null)} lowContrast />
            )}

            {loading ? (
              <div style={{ padding: "2rem" }}>
                <InlineLoading description="Loading runs…" />
              </div>
            ) : (
              <DataTable rows={displayRows.map((r) => ({ id: String(r.id) })) as never} headers={headers as never}>
                {({ rows: trows, getHeaderProps, getTableProps, getRowProps }) => (
                  <TableContainer title="" description="">
                    <TableToolbar>
                      <TableToolbarContent style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
                        <Dropdown
                          id="runs-flow-filter"
                          titleText=""
                          label="All flows"
                          size="sm"
                          items={flowItems}
                          itemToString={(i) => (i ? i.text : "")}
                          selectedItem={selectedFlow}
                          onChange={({ selectedItem }) => {
                            if (selectedItem?.id) gotoFlow(String(selectedItem.id));
                          }}
                        />
                        <Dropdown
                          id="runs-instance-filter"
                          titleText=""
                          label="All instances"
                          size="sm"
                          items={instanceItems}
                          itemToString={(i) => (i ? i.text : "")}
                          selectedItem={selectedInstance}
                          onChange={({ selectedItem }) => {
                            if (selectedItem?.id) gotoInstance(String(selectedItem.id));
                          }}
                        />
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
                            const run = displayRows.find((r) => String(r.id) === tr.id);
                            if (!run) return null;
                            const rp = getRowProps({ row: tr }) as Record<string, unknown>;
                            const { key: _rk, ...rowRest } = rp;
                            const tag = STATUS_TAG[run.status] ?? { label: run.status, kind: "gray" as const };
                            const isRunning = run.status === "running";
                            return (
                              <TableRow key={run.id} {...(rowRest as object)}>
                                <TableCell>{fmtTime(run.startedAt)}</TableCell>
                                <TableCell>
                                  <Tag type={tag.kind as never} size="sm">{tag.label}</Tag>
                                </TableCell>
                                <TableCell>{run.failedNode ?? (run.status === "error" ? "run error" : isRunning ? "…" : "n/a")}</TableCell>
                                <TableCell>{isRunning ? fmtDuration(Math.max(0, now - Date.parse(run.startedAt))) : fmtDuration(run.durationMs)}</TableCell>
                                <TableCell>{isRunning ? "—" : run.retries}</TableCell>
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
                    {displayRows.length === 0 && (
                      <div style={{ padding: "2rem", textAlign: "center", color: "var(--cds-text-secondary)", fontSize: "0.875rem" }}>
                        {failuresOnly ? "No failures. Uncheck “Failures only” to see all runs." : "No runs yet — runs appear here once a flow executes."}
                      </div>
                    )}
                    {(page > 0 || hasMore) && <PageNav page={page} hasPrev={page > 0} hasNext={hasMore} onPage={setPage} />}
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
        modalHeading={
          selected
            ? `Run timeline · ${selected.status === "running" ? "running" : selected.status === "error" ? "failed" : "ok"}`
            : "Run timeline"
        }
        primaryButtonText="Close"
      >
        {selected && (
          <Stack gap={3}>
            <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.8125rem", margin: 0 }}>
              {fmtTime(selected.startedAt)} · turn {selected.turn} · {fmtDuration(selected.durationMs)} · {selected.retries} retries ·{" "}
              {selected.instanceId}
            </p>
            {selected.status === "error" && selected.error && (
              <InlineNotification
                kind="error"
                title={selected.failedNode ? `Failed at ${selected.failedNode}` : "Run failed"}
                subtitle={selected.error}
                lowContrast
              />
            )}
            {runGraph && (
              <div>
                <div style={{ fontSize: "0.7rem", fontWeight: 600, color: "var(--cds-text-secondary)", marginBottom: "0.15rem" }}>
                  Flow path
                </div>
                <RunGraph graph={runGraph} statusByNode={graphStatusByNode} selectedNodeId={graphSelected} onSelect={setGraphSelected} />
              </div>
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
                <details
                  key={j.id}
                  open={graphSelected === j.nodeId || undefined}
                  style={{
                    borderBottom: "1px solid var(--cds-border-subtle-01)",
                    paddingBottom: "0.5rem",
                    borderLeft: graphSelected === j.nodeId ? "2px solid var(--cds-accent)" : "2px solid transparent",
                    paddingLeft: "0.5rem",
                  }}
                >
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
