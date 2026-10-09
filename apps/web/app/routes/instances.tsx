import { useCallback, useEffect, useMemo, useState } from "react";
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
  TableToolbarSearch,
  Dropdown,
  InlineLoading,
  InlineNotification,
  Tag,
} from "@carbon/react";
import { ArrowLeft, Pause, Play, Restart, Stop } from "@carbon/icons-react";
import { listAgents, listInstances, listRuns, listRunningRuns, controlInstance } from "~/lib/api";
import type { AgentRecord, InstanceRecord, RunRecord } from "~/lib/api";
import { AppHeader } from "~/components/AppHeader";
import { DashboardNav } from "~/components/DashboardNav";
import { ContentWithRail } from "~/components/RightRail";
import { InstancesRail } from "~/components/InstancesRail";
import { PageNav } from "~/components/PageNav";
import { useAppTheme } from "~/lib/theme";
import { isAuthenticated } from "~/lib/auth";

function fmtTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/**
 * Live status tag: the workflow's real state (queued/running/waiting/paused/
 * complete/…) when the engine reports it, with the active-flag fallback for
 * instances whose workflow no longer exists (e.g. pruned test runs).
 */
function statusTag(inst: InstanceRecord, isRunning: boolean): { label: string; kind: string } {
  switch (inst.workflowStatus) {
    case "running":
      return { label: "Running", kind: "teal" };
    case "queued":
      return { label: "Queued", kind: "gray" };
    case "waiting":
      return { label: "Waiting", kind: "blue" };
    case "waitingForPause":
      return { label: "Pausing", kind: "gray" };
    case "paused":
      return { label: "Paused", kind: "gray" };
    case "complete":
      return { label: "Completed", kind: "green" };
    case "terminated":
      return { label: "Terminated", kind: "gray" };
    case "errored":
      return { label: "Errored", kind: "red" };
  }
  if (isRunning) return { label: "Running", kind: "teal" };
  if (inst.active === false) return { label: "Inactive", kind: "gray" };
  return { label: "Active", kind: "green" };
}

const TERMINAL_STATUSES = new Set(["complete", "terminated", "errored"]);

const headers = [
  { key: "instance", header: "Instance" },
  { key: "flow", header: "Flow" },
  { key: "status", header: "Status" },
  { key: "created", header: "Created" },
  { key: "runs", header: "Runs" },
  { key: "actions", header: "" },
];

/** Client-side page size for the instances table (list is fully loaded). */
const INST_PAGE_SIZE = 50;

export default function Instances() {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useAppTheme();
  const [searchParams] = useSearchParams();
  const flowId = searchParams.get("flow");

  const [instances, setInstances] = useState<InstanceRecord[]>([]);
  const [agents, setAgents] = useState<AgentRecord[]>([]);
  const [recentRuns, setRecentRuns] = useState<RunRecord[]>([]);
  const [runningRuns, setRunningRuns] = useState<RunRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Any flow/search change returns to the first page.
  useEffect(() => {
    setPage(0);
  }, [flowId, query]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [instRows, agentRows, runRows, runningRows] = await Promise.all([
        listInstances(),
        listAgents(),
        listRuns({ limit: 200 }).catch(() => [] as RunRecord[]),
        listRunningRuns().catch(() => [] as RunRecord[]),
      ]);
      setInstances(Array.isArray(instRows) ? instRows : []);
      setAgents(Array.isArray(agentRows) ? agentRows : []);
      setRecentRuns(Array.isArray(runRows) ? runRows : []);
      setRunningRuns(Array.isArray(runningRows) ? runningRows : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load instances");
    } finally {
      setLoading(false);
    }
  }, []);

  // Instance lifecycle control (pause/resume/restart/terminate) — engine
  // workflow binding via the API. Refreshes the list so tags reflect the new
  // live status immediately.
  const runAction = useCallback(
    async (id: string, action: "pause" | "resume" | "restart" | "terminate") => {
      setBusyId(id);
      setError(null);
      try {
        await controlInstance(id, action);
        await load();
      } catch (e) {
        setError(e instanceof Error ? e.message : `Failed to ${action} instance`);
      } finally {
        setBusyId(null);
      }
    },
    [load],
  );

  useEffect(() => {
    if (!isAuthenticated()) {
      navigate("/login", { replace: true });
      return;
    }
    void load();
  }, [load, navigate]);

  // Realtime (Option A): refresh the run feed + live instance statuses every
  // 10s while the tab is visible — status tags and counts stay current
  // without a manual table reload.
  useEffect(() => {
    const iv = setInterval(() => {
      if (document.hidden) return;
      void Promise.all([
        listInstances().catch(() => null as InstanceRecord[] | null),
        listRuns({ limit: 200 }).catch(() => [] as RunRecord[]),
        listRunningRuns().catch(() => [] as RunRecord[]),
      ]).then(([instRows, recent, runRows]) => {
        if (Array.isArray(instRows)) setInstances(instRows);
        if (Array.isArray(recent)) setRecentRuns(recent);
        if (Array.isArray(runRows)) setRunningRuns(runRows);
      });
    }, 10000);
    return () => clearInterval(iv);
  }, []);

  const agentNames = useMemo(() => new Map(agents.map((a) => [a.id, a.name])), [agents]);
  const runningSet = useMemo(() => new Set(runningRuns.map((r) => r.instanceId)), [runningRuns]);

  // Recent + in-flight runs per instance — the Runs column.
  const runsByInstance = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of [...recentRuns, ...runningRuns]) m.set(r.instanceId, (m.get(r.instanceId) ?? 0) + 1);
    return m;
  }, [recentRuns, runningRuns]);

  const filtered = useMemo(() => {
    let out = instances;
    if (flowId) out = out.filter((i) => i.agentId === flowId);
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      out = out.filter((i) => i.id.toLowerCase().includes(q) || (agentNames.get(i.agentId) ?? "").toLowerCase().includes(q));
    }
    return out;
  }, [instances, flowId, query, agentNames]);

  const paged = useMemo(() => filtered.slice(page * INST_PAGE_SIZE, (page + 1) * INST_PAGE_SIZE), [filtered, page]);

  const flowItems = useMemo(
    () => [{ id: "all", text: "All flows" }, ...agents.map((a) => ({ id: a.id, text: a.name }))],
    [agents],
  );
  const selectedFlow = flowItems.find((i) => i.id === (flowId ?? "all")) ?? flowItems[0];

  // The trail card follows the page's current view: with a flow/search filter
  // active, stats/sparkline/busiest/feed scope to the visible instances only.
  const filteredRail = flowId || query.trim().length > 0;
  const visibleIds = useMemo(() => new Set(filtered.map((i) => i.id)), [filtered]);
  const railRuns = useMemo(
    () => (filteredRail ? recentRuns.filter((r) => visibleIds.has(r.instanceId)) : recentRuns),
    [filteredRail, recentRuns, visibleIds],
  );
  const railRunning = useMemo(
    () => (filteredRail ? runningRuns.filter((r) => visibleIds.has(r.instanceId)) : runningRuns),
    [filteredRail, runningRuns, visibleIds],
  );

  const rail = <InstancesRail instances={filtered} runs={railRuns} running={railRunning} agents={agents} />;

  const gotoFlow = useCallback(
    (id: string) => {
      const next = new URLSearchParams();
      if (id !== "all") next.set("flow", id);
      navigate(next.toString() ? `/instances?${next.toString()}` : "/instances");
    },
    [navigate],
  );

  return (
    <Theme theme={theme}>
      <AppHeader theme={theme} onToggleTheme={toggleTheme} current="dashboard" />
      <DashboardNav current="instances" />

      <main style={{ padding: "7.5rem clamp(1.25rem, 6vw, 7rem) 3rem", background: "var(--cds-background)", minHeight: "100vh" }}>
        <ContentWithRail stickyTop={104} rail={rail}>
          <Stack gap={6}>
            <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between" }}>
              <div>
                <h1 style={{ fontFamily: "Geist", fontSize: "1.75rem", fontWeight: 700, margin: 0 }}>Instances</h1>
                <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.875rem", marginTop: "0.25rem" }}>
                  {flowId ? `Instances of ${agentNames.get(flowId) ?? flowId}.` : "Every deployed and test instance across your flows."}
                </p>
              </div>
              <div style={{ display: "flex", gap: "0.5rem" }}>
                {flowId && (
                  <Button kind="ghost" onClick={() => gotoFlow("all")}>
                    Show all instances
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
                <InlineLoading description="Loading instances…" />
              </div>
            ) : (
              <DataTable rows={paged.map((i) => ({ id: i.id })) as never} headers={headers as never}>
                {({ rows: trows, getHeaderProps, getTableProps, getRowProps }) => (
                  <TableContainer title="" description="">
                    <TableToolbar>
                      <TableToolbarContent style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
                        <Dropdown
                          id="instance-flow-filter"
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
                        <TableToolbarSearch
                          onChange={(_e, value) => setQuery(value ?? "")}
                          placeholder="Search instances or flows"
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
                            const inst = paged.find((i) => i.id === tr.id);
                            if (!inst) return null;
                            const isRunning = runningSet.has(inst.id);
                            const status = statusTag(inst, isRunning);
                            const ws = inst.workflowStatus;
                            const terminal = ws != null && TERMINAL_STATUSES.has(ws);
                            const canPause = !terminal && ws !== "paused" && ws !== "waitingForPause";
                            const canResume = ws === "paused" || ws === "waitingForPause";
                            const busy = busyId === inst.id;
                            const rp = getRowProps({ row: tr }) as Record<string, unknown>;
                            const { key: _rk, ...rowRest } = rp;
                            return (
                              <TableRow key={inst.id} {...(rowRest as object)}>
                                <TableCell style={{ fontFamily: "monospace", fontSize: "0.75rem" }}>{inst.id}</TableCell>
                                <TableCell>{agentNames.get(inst.agentId) ?? inst.agentId}</TableCell>
                                <TableCell>
                                  <Tag type={status.kind as never} size="sm">
                                    {status.label}
                                  </Tag>
                                </TableCell>
                                <TableCell>{fmtTime(inst.createdAt)}</TableCell>
                                <TableCell>{runsByInstance.get(inst.id) ?? 0}</TableCell>
                                <TableCell>
                                  <div style={{ display: "flex", gap: "0.25rem", alignItems: "center" }}>
                                    <Button
                                      kind="ghost"
                                      size="sm"
                                      onClick={() => navigate(`/dashboard/runs?instance=${encodeURIComponent(inst.id)}`)}
                                      style={{ minWidth: 76, justifyContent: "flex-start" }}
                                    >
                                      View runs
                                    </Button>
                                    <Button
                                      kind="ghost"
                                      size="sm"
                                      hasIconOnly
                                      renderIcon={canResume ? Play : Pause}
                                      iconDescription={canResume ? "Resume" : "Pause"}
                                      disabled={busy || !(canPause || canResume)}
                                      onClick={() => void runAction(inst.id, canResume ? "resume" : "pause")}
                                    />
                                    <Button
                                      kind="ghost"
                                      size="sm"
                                      hasIconOnly
                                      renderIcon={Restart}
                                      iconDescription="Restart"
                                      disabled={busy}
                                      onClick={() => void runAction(inst.id, "restart")}
                                    />
                                    <Button
                                      kind="ghost"
                                      size="sm"
                                      hasIconOnly
                                      renderIcon={Stop}
                                      iconDescription="Terminate"
                                      disabled={busy || terminal}
                                      onClick={() => void runAction(inst.id, "terminate")}
                                    />
                                  </div>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                    {filtered.length === 0 && (
                      <div style={{ padding: "2rem", textAlign: "center", color: "var(--cds-text-secondary)", fontSize: "0.875rem" }}>
                        {flowId || query ? "No instances match the current filters." : "No instances yet — deploy a flow or run it from the editor."}
                      </div>
                    )}
                    {filtered.length > INST_PAGE_SIZE && (
                      <PageNav
                        page={page}
                        hasPrev={page > 0}
                        hasNext={(page + 1) * INST_PAGE_SIZE < filtered.length}
                        onPage={setPage}
                        range={`${page * INST_PAGE_SIZE + 1}-${Math.min((page + 1) * INST_PAGE_SIZE, filtered.length)} of ${filtered.length}`}
                      />
                    )}
                  </TableContainer>
                )}
              </DataTable>
            )}
          </Stack>
        </ContentWithRail>
      </main>
    </Theme>
  );
}
