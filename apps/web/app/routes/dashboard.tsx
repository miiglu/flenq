import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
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
  InlineLoading,
  InlineNotification,
  Tag,
  Dropdown,
} from "@carbon/react";
import { Add, ArrowRight, TrashCan } from "@carbon/icons-react";
import { listAgents, listInstances, deleteAgent, controlInstance, createInstance, listRuns, listRunningRuns } from "~/lib/api";
import { AppHeader } from "~/components/AppHeader";
import { DashboardNav } from "~/components/DashboardNav";
import { ContentWithRail } from "~/components/RightRail";
import { PageNav } from "~/components/PageNav";
import { FlowRail } from "~/components/FlowRail";
import { useAppTheme } from "~/lib/theme";
import type { AgentRecord, InstanceRecord, RunRecord } from "~/lib/api";
import { isAuthenticated } from "~/lib/auth";

export function meta() {
  return [{ title: "Flenq — Flows" }];
}

type FlowStatus = "live" | "draft" | "inactive" | "tested";

interface FlowRow {
  agent: AgentRecord;
  instances: InstanceRecord[];
  deployed: InstanceRecord | null;
  status: FlowStatus;
}

function deriveStatus(row: FlowRow): FlowStatus {
  if (row.instances.length === 0) return "draft";
  const deployed = row.instances.find((i) => i.id.startsWith("flow-"));
  row.deployed = deployed ?? null;
  if (deployed && deployed.active) return "live";
  if (deployed && !deployed.active) return "inactive";
  return "tested";
}

/** Client-side page size for the flows table (list is fully loaded). */
const FLOW_PAGE_SIZE = 25;

const STATUS_TAG: Record<FlowStatus, { label: string; kind: "green" | "gray" | "red" | "teal" }> = {
  live: { label: "Live", kind: "green" },
  draft: { label: "Draft", kind: "gray" },
  inactive: { label: "Inactive", kind: "red" },
  tested: { label: "Tested", kind: "teal" },
};

export default function Dashboard() {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useAppTheme();
  const [rows, setRows] = useState<FlowRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | FlowStatus>("all");
  const [flowPage, setFlowPage] = useState(0);

  // Any search/status change returns to the first page.
  useEffect(() => {
    setFlowPage(0);
  }, [query, filter]);
  const [recentRuns, setRecentRuns] = useState<RunRecord[]>([]);
  const [runningRuns, setRunningRuns] = useState<RunRecord[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [agents, instances, recent, runRows] = await Promise.all([
        listAgents(),
        listInstances(),
        listRuns({ limit: 200 }).catch(() => [] as RunRecord[]),
        listRunningRuns().catch(() => [] as RunRecord[]),
      ]);
      setRecentRuns(recent);
      setRunningRuns(Array.isArray(runRows) ? runRows : []);
      const byAgent = new Map<string, InstanceRecord[]>();
      for (const inst of instances) {
        const list = byAgent.get(inst.agentId) ?? [];
        list.push(inst);
        byAgent.set(inst.agentId, list);
      }
      const built: FlowRow[] = (Array.isArray(agents) ? agents : []).map((agent) => {
        const r: FlowRow = { agent, instances: byAgent.get(agent.id) ?? [], deployed: null, status: "draft" };
        r.status = deriveStatus(r);
        return r;
      });
      setRows(built);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load flows");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isAuthenticated()) {
      navigate("/login", { replace: true });
      return;
    }
    load();
  }, [load, navigate]);

  // Realtime (Option A): refresh only the rail feed every 10s while visible —
  // new runs and in-flight runs appear without a full table reload. Hidden
  // tabs skip it entirely (idle cost ≈ 0 rows read).
  useEffect(() => {
    const iv = setInterval(() => {
      if (document.hidden) return;
      void Promise.all([
        listRuns({ limit: 200 }).catch(() => [] as RunRecord[]),
        listRunningRuns().catch(() => [] as RunRecord[]),
      ]).then(([recent, runRows]) => {
        if (Array.isArray(recent)) setRecentRuns(recent);
        if (Array.isArray(runRows)) setRunningRuns(runRows);
      });
    }, 10000);
    return () => clearInterval(iv);
  }, []);

  const filtered = useMemo(() => {
    let out = rows;
    if (filter !== "all") out = out.filter((r) => r.status === filter);
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      out = out.filter((r) => r.agent.name.toLowerCase().includes(q) || r.agent.id.toLowerCase().includes(q));
    }
    return out;
  }, [rows, query, filter]);

  const paged = useMemo(() => filtered.slice(flowPage * FLOW_PAGE_SIZE, (flowPage + 1) * FLOW_PAGE_SIZE), [filtered, flowPage]);

  const handleOpen = useCallback((id: string) => navigate(`/editor?agent=${id}`), [navigate]);

  const handleDeploy = useCallback(async (row: FlowRow) => {
    setBusyId(row.agent.id);
    setError(null);
    try {
      if (row.deployed) {
        // Already deployed → unpublish (deactivate).
        await controlInstance(row.deployed.id, "deactivate");
      } else {
        await createInstance({ agentId: row.agent.id, mode: "resume_or_create" });
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Deploy failed");
    } finally {
      setBusyId(null);
    }
  }, [load]);

  const handleDelete = useCallback(async (row: FlowRow) => {
    if (!window.confirm(`Delete flow "${row.agent.name}"? This stops all its live instances and removes them.`)) return;
    setBusyId(row.agent.id);
    setError(null);
    try {
      await deleteAgent(row.agent.id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusyId(null);
    }
  }, [load]);

  const headers = [
  { key: "flow", header: "Flows" },
  { key: "status", header: "Status" },
  { key: "instances", header: "Instances" },
  { key: "runs", header: "Runs" },
  { key: "actions", header: "" },
];

  // Right-rail derivations — everything here comes from data already loaded.
  const agentNames = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) m.set(r.agent.id, r.agent.name);
    return m;
  }, [rows]);

  const railStats = useMemo(
    () => ({
      total: rows.length,
      live: rows.filter((r) => r.status === "live").length,
      drafts: rows.filter((r) => r.status === "draft").length,
      instances: rows.reduce((n, r) => n + r.instances.length, 0),
    }),
    [rows],
  );

  // Recent + in-flight runs per flow — drives the flows table's Runs column.
  const runsByAgent = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of [...recentRuns, ...runningRuns]) {
      if (!r.agentId) continue;
      m.set(r.agentId, (m.get(r.agentId) ?? 0) + 1);
    }
    return m;
  }, [recentRuns, runningRuns]);

  const rail = <FlowRail runs={recentRuns} running={runningRuns} stats={railStats} agentNames={agentNames} />;

  return (
    <Theme theme={theme}>
      <AppHeader theme={theme} onToggleTheme={toggleTheme} current="dashboard" />
      <DashboardNav current="flows" />

      <main style={{ padding: "7.5rem clamp(1.25rem, 6vw, 7rem) 3rem", background: "var(--cds-background)", minHeight: "100vh" }}>
        <ContentWithRail stickyTop={104} rail={rail}>
          <Stack gap={6}>
            <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between" }}>
              <div>
                <h1 style={{ fontFamily: "Geist", fontSize: "1.75rem", fontWeight: 700, margin: 0 }}>Flows</h1>
                <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.875rem", marginTop: "0.25rem" }}>
                  Your automation flows and their live instances.
                </p>
              </div>
              <Button renderIcon={Add} onClick={() => navigate("/editor?new=1")}>
                New Flow
              </Button>
            </div>

              {error && (
                <InlineNotification kind="error" title="Action failed" subtitle={error} onCloseButtonClick={() => setError(null)} lowContrast />
              )}

              {loading ? (
                <div style={{ padding: "2rem" }}>
                  <InlineLoading description="Loading flows…" />
                </div>
              ) : (
                <DataTable rows={paged.map((r) => ({ id: r.agent.id })) as never} headers={headers as never} isSortable>
                  {({ rows: trows, getHeaderProps, getTableProps, getRowProps }) => (
                    <TableContainer title="" description="">
                      <TableToolbar>
                        <TableToolbarContent style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                          <Dropdown
                            id="status-filter"
                            titleText=""
                            label="All statuses"
                            items={[
                              { id: "all", text: "All statuses" },
                              { id: "live", text: "Live" },
                              { id: "draft", text: "Draft" },
                              { id: "inactive", text: "Inactive" },
                              { id: "tested", text: "Tested" },
                            ]}
                            itemToString={(i) => (i ? i.text : "")}
                            selectedItem={{ id: filter, text: filter === "all" ? "All statuses" : STATUS_TAG[filter].label }}
                            onChange={({ selectedItem }) => {
                              if (selectedItem?.id) setFilter(selectedItem.id as never);
                            }}
                            size="sm"
                          />
                          <TableToolbarSearch onChange={(_e, value) => setQuery(value ?? "")} placeholder="Search flows" />
                        </TableToolbarContent>
                      </TableToolbar>
                      <div style={{ overflowX: "auto" }}>
                      <Table {...getTableProps()}>
                        <TableHead>
                          <TableRow>
                            {headers.map((h) => {
                              const hp = getHeaderProps({ header: h }) as Record<string, unknown>;
                              const { key: _hk, ...headerRest } = hp;
                              return (
                                <TableHeader key={h.key} {...(headerRest as object)}>
                                  {h.header}
                                </TableHeader>
                              );
                            })}
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {trows.map((tr) => {
                            const row = paged.find((f) => f.agent.id === tr.id);
                            if (!row) return null;
                            const tag = STATUS_TAG[row.status];
                            const runs = runsByAgent.get(row.agent.id) ?? 0;
                            const rp = getRowProps({ row: tr }) as Record<string, unknown>;
                            const { key: _rk, ...rowRest } = rp;
                            return (
                              <TableRow key={row.agent.id} {...(rowRest as object)}>
                                <TableCell>
                                  <button
                                    type="button"
                                    onClick={() => handleOpen(row.agent.id)}
                                    style={{ background: "none", border: "none", cursor: "pointer", color: "var(--cds-link-primary)", font: "inherit", fontWeight: 600, textAlign: "left" }}
                                  >
                                    {row.agent.name}
                                  </button>
                                </TableCell>
                                <TableCell>
                                  <Tag type={tag.kind as never} size="sm">
                                    {tag.label}
                                  </Tag>
                                </TableCell>
                                <TableCell>
                                  <button
                                    type="button"
                                    onClick={() => navigate(`/instances?flow=${encodeURIComponent(row.agent.id)}`)}
                                    style={{ background: "none", border: "none", cursor: "pointer", color: "var(--cds-link-primary)", font: "inherit", textAlign: "left" }}
                                    title="View instances of this flow"
                                  >
                                    {row.instances.length}
                                  </button>
                                </TableCell>
                                <TableCell>{runs}</TableCell>
                                <TableCell>
                                  <div style={{ display: "flex", gap: "0.25rem", alignItems: "center", whiteSpace: "nowrap" }}>
                                    <Button
                                      kind="ghost"
                                      size="sm"
                                      renderIcon={ArrowRight}
                                      onClick={() => handleOpen(row.agent.id)}
                                      style={{ minWidth: 76, justifyContent: "flex-start" }}
                                    >
                                      Open
                                    </Button>
                                    <Button kind="ghost" size="sm" onClick={() => navigate(`/dashboard/runs?agent=${encodeURIComponent(row.agent.id)}`)} style={{ minWidth: 76, justifyContent: "flex-start" }}>
                                      Runs
                                    </Button>
                                    {row.status === "live" || row.status === "inactive" ? (
                                      <Button kind="ghost" size="sm" disabled={busyId === row.agent.id} onClick={() => handleDeploy(row)} style={{ minWidth: 96, justifyContent: "flex-start" }}>
                                        {row.status === "live" ? "Unpublish" : "Activate"}
                                      </Button>
                                    ) : (
                                      <Button kind="ghost" size="sm" disabled={busyId === row.agent.id} onClick={() => handleDeploy(row)} style={{ minWidth: 96, justifyContent: "flex-start" }}>
                                        {busyId === row.agent.id ? "Working…" : "Deploy"}
                                      </Button>
                                    )}
                                    <TrashCan
                                      size={16}
                                      aria-label="Delete flow"
                                      onClick={() => handleDelete(row)}
                                      style={{ cursor: "pointer", color: "var(--cds-text-secondary)", flexShrink: 0 }}
                                      onMouseEnter={(e) => {
                                        e.currentTarget.style.color = "var(--cds-support-error)";
                                      }}
                                      onMouseLeave={(e) => {
                                        e.currentTarget.style.color = "var(--cds-text-secondary)";
                                      }}
                                    />
                                  </div>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                          {trows.length === 0 && (
                            <TableRow>
                              <TableCell colSpan={5} style={{ textAlign: "center", color: "var(--cds-text-secondary)", padding: "1.5rem" }}>
                                No flows found — create one in the editor.
                              </TableCell>
                            </TableRow>
                          )}
                        </TableBody>
                      </Table>
                      </div>
                      {filtered.length > FLOW_PAGE_SIZE && (
                        <PageNav
                          page={flowPage}
                          hasPrev={flowPage > 0}
                          hasNext={(flowPage + 1) * FLOW_PAGE_SIZE < filtered.length}
                          onPage={setFlowPage}
                          range={`${flowPage * FLOW_PAGE_SIZE + 1}-${Math.min((flowPage + 1) * FLOW_PAGE_SIZE, filtered.length)} of ${filtered.length}`}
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