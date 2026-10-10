import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Button, ToastNotification, Header, HeaderName, HeaderNavigation, HeaderMenuItem, HeaderGlobalBar, HeaderGlobalAction, Theme, SkipToContent, Modal, TextInput, TextArea, ComboBox, Dropdown, Stack, InlineNotification, IconButton, CodeSnippet, Tag } from "@carbon/react";
import { Save, Play, PlayFilled, Undo, Redo, GroupObjects, ArrowLeft, Add, Flow, Edit, TrashCan, Restart, Download, Upload, Apps, Close, Rocket, StopOutline, History, Pin, Reset, Terminal } from "@carbon/icons-react";
import { InspectorShell } from "~/components/editor/InspectorShell";
import { TelegramStatusContext } from "~/components/editor/telegramStatus";
import { FlowTemplates } from "~/components/editor/FlowTemplates";
import { TEMPLATES, type Template } from "~/components/editor/templates";
import { HeaderThemeToggle, ProfileMenu } from "~/components/AppHeader";
import { BlockPalette } from "~/components/editor/BlockPalette";
import { PropertyInspector } from "~/components/editor/PropertyInspector";
import { computeBindSources } from "~/components/editor/property-renderers/bindings";
import { FlowCanvas } from "~/components/editor/FlowCanvas";
import { LiveViewOverlay } from "~/components/editor/LiveViewOverlay";
import VoiceBuilder from "~/components/editor/VoiceBuilder";
import { validateGraph, createNodeId, createEdgeId, fromReactFlow, toReactFlowNodes, toReactFlowEdges } from "~/lib/graph";
import { getAgent, createAgent, updateAgent, listAgents, deleteAgent, createFunction, getFunction, updateFunction, deleteFunction, createInstance, listInstances, getInstance, controlInstance, streamJournals, testNode, listRunningRuns, listVersions, getVersion, createVersion, updateVersion, deleteVersion, listChatPages, ensureChatPage, publishChatPage, unpublishChatPage, listTelegramIntegrations, createTelegramIntegration, connectTelegramIntegration } from "~/lib/api";
import type { JournalRecord, TelegramBotView, InstanceRecord } from "~/lib/api";
import { currentUser, isAuthenticated } from "~/lib/auth";
import { useAppTheme } from "~/lib/theme";
import type { AgentRecord, FlowVersionMeta } from "~/lib/api";
import { BLOCK_TYPES, parseFunctionInputs, TYPE_OPTIONS, getDeclaredFields, toCallableTool, AGENT_TOOL_BLOCK_KEYS, auditFlowGraph, type AuditFinding, type FunctionInputsSchema, type FlowNode, type FlowEdge } from "@flenq/shared";
import { FunctionSchemaEditor } from "~/components/editor/FunctionSchemaEditor";
import { useFunctionsList } from "~/components/editor/hooks/useFunctions";
import type { Node, Edge } from "@xyflow/react";
import styles from "./editor.module.scss";

export function meta() {
  return [{ title: "Flenq Flow — Editor" }];
}

/** User-facing labels for live workflow statuses shown in the Run Console. */
const RUN_STATUS_LABEL: Record<string, string> = {
  queued: "Queued",
  running: "Running",
  waiting: "Waiting",
  waitingForPause: "Pausing",
  paused: "Paused",
  complete: "Completed",
  terminated: "Terminated",
  errored: "Errored",
};

export default function Editor() {
  const [rfNodes, setRfNodesRaw] = useState<Node[]>([]);
  const [rfEdges, setRfEdgesRaw] = useState<Edge[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Flow-audit findings for the current canvas (debounced, pure client-side —
  // docs/flow-audit-v1.md). Drives node badges, red dashed wires, the header
  // strip, and the inspector's inline messages.
  const [auditFindings, setAuditFindings] = useState<AuditFinding[]>([]);
  const [auditPanelOpen, setAuditPanelOpen] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [agentId, setAgentId] = useState<string | null>(null);
  // Display name of the loaded agent (header). Null until loaded — the
  // header falls back to the agent list, then "Flow".
  const [headerName, setHeaderName] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<{ ok: boolean; msg: string } | null>(null);
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [functionName, setFunctionName] = useState("");
  const [createFunctionInputs, setCreateFunctionInputs] = useState<FunctionInputsSchema>({ inputSource: "passthrough" });
  const [createFunctionKind, setCreateFunctionKind] = useState<"custom_block" | "callable">("custom_block");
  const [createFunctionOutputs, setCreateFunctionOutputs] = useState<{ mode: "all" | "manual"; values: string[] }>({ mode: "all", values: [] });
  const [showGroupModal, setShowGroupModal] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [showSaveFlowModal, setShowSaveFlowModal] = useState(false);
  const [flowName, setFlowName] = useState("");
  const [showRenameModal, setShowRenameModal] = useState(false);
  const [renameName, setRenameName] = useState("");
  const [renameTarget, setRenameTarget] = useState<{ id: string; type: "flow" | "function" } | null>(null);
  const [showDeleteFlowModal, setShowDeleteFlowModal] = useState(false);
  const [editingFunctionId, setEditingFunctionId] = useState<string | null>(null);
  const [editingFunctionName, setEditingFunctionName] = useState<string>("");
  const [editingFunctionInputs, setEditingFunctionInputs] = useState<FunctionInputsSchema>({ inputSource: "passthrough" });
  const [editingFunctionKind, setEditingFunctionKind] = useState<"custom_block" | "callable">("custom_block");
  const [showFunctionInputsEditor, setShowFunctionInputsEditor] = useState(false);
  const [isEditingDirty, setIsEditingDirty] = useState(false);
  const [showDiscardModal, setShowDiscardModal] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState<"new" | "load" | "back" | "template" | null>(null);
  const [isSmallScreen, setIsSmallScreen] = useState(false);
  const [pendingLoadId, setPendingLoadId] = useState<string | null>(null);
  const pendingTemplateRef = useRef<Template | null>(null);
  const [mainFlowSnapshot, setMainFlowSnapshot] = useState<{ nodes: Node[]; edges: Edge[] } | null>(null);
  const [functionsRefreshKey, setFunctionsRefreshKey] = useState(0);
  const [agentList, setAgentList] = useState<AgentRecord[]>([]);
  const [runState, setRunState] = useState<{ running: boolean; ok: boolean; msg: string; instanceId?: string } | null>(null);
  const [runInstanceId, setRunInstanceId] = useState<string | null>(null);
  const [deployState, setDeployState] = useState<{ running: boolean; ok: boolean; msg: string; instanceId?: string } | null>(null);
  const [deployedInstance, setDeployedInstance] = useState<{ id: string; active: boolean } | null>(null);
  const [chatPage, setChatPage] = useState<{ id: string; published: boolean; instanceId: string | null } | null>(null);
  const [versions, setVersions] = useState<FlowVersionMeta[]>([]);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const versionsRef = useRef<HTMLDivElement | null>(null);
  const [execConsole, setExecConsole] = useState<JournalRecord[]>([]);
  const [lastOutputs, setLastOutputs] = useState<Record<string, unknown>>({});
  const [edgeExec, setEdgeExec] = useState<Record<string, "active" | "done">>({});
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  // Telegram bot wiring (flow-level): bot list, connect modal, save-then-connect
  // continuation for flows that aren't saved yet.
  const [tgBots, setTgBots] = useState<TelegramBotView[]>([]);
  const [tgConnectOpen, setTgConnectOpen] = useState(false);
  const [tgPickId, setTgPickId] = useState<string | null>(null);
  const [tgNewName, setTgNewName] = useState("");
  const [tgToken, setTgToken] = useState("");
  const [tgBusy, setTgBusy] = useState(false);
  const [tgError, setTgError] = useState<string | null>(null);
  const [pendingTg, setPendingTg] = useState<{ kind: "existing"; id: string } | { kind: "new" } | null>(null);
  // While true, the save pill is mid "Redeploying → Live" — generic clear
  // timers must not wipe it.
  const redeployPillRef = useRef(false);
  // Live instance facts for the open console: workflow status + in-flight
  // node/turn (same journal signal the canvas edge highlighting uses).
  const [runLive, setRunLive] = useState<{ status: string | null; currentNode: string | null; turn: number | null } | null>(null);
  const [flowInstanceCount, setFlowInstanceCount] = useState<number | null>(null);
  const execQueue = useRef<JournalRecord[]>([]);
  const execTimer = useRef<number | null>(null);

  const editing = editingFunctionId !== null;

  const customFunctions = useFunctionsList(undefined, functionsRefreshKey);
  const [isFlowDirty, setIsFlowDirty] = useState(false);
  const savedFlowRef = useRef<{ nodes: Node[]; edges: Edge[] } | null>(null);

  // Track main flow dirty state
  useEffect(() => {
    if (!savedFlowRef.current) {
      setIsFlowDirty(rfNodes.length > 0 || rfEdges.length > 0);
      return;
    }
    const saved = JSON.stringify(savedFlowRef.current);
    const current = JSON.stringify({ nodes: rfNodes, edges: rfEdges });
    setIsFlowDirty(saved !== current);
  }, [rfNodes, rfEdges]);

  // Warn on route change / reload when dirty
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (isFlowDirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isFlowDirty]);

  // In-app navigation guard: beforeunload only covers reloads/closing the tab,
  // not SPA link clicks. Intercept same-document link navigation while dirty
  // and confirm — plain window.confirm, links only (buttons/JS untouched).
  useEffect(() => {
    if (!isFlowDirty) return;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]");
      if (!a || a.getAttribute("target") === "_blank" || a.hasAttribute("download")) return;
      const href = a.getAttribute("href");
      if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) return;
      let url: URL;
      try {
        url = new URL(href, window.location.origin);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return; // external link
      if (url.pathname === window.location.pathname && url.search === window.location.search) return; // no-op
      if (!window.confirm("You have unsaved changes. Leave the editor and discard them?")) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [isFlowDirty]);

  // Track dirty state when editing a function
  const loadedRef = useRef(false);
  // Programmatic badge sync (below) must not re-mark a saved function as dirty.
  const skipDirtyRef = useRef(false);
  useEffect(() => {
    if (!editing) { loadedRef.current = false; return; }
    if (skipDirtyRef.current) { skipDirtyRef.current = false; return; }
    if (!loadedRef.current) { loadedRef.current = true; return; }
    setIsEditingDirty(true);
  }, [rfNodes, rfEdges, editing, editingFunctionInputs]);

  // ── Undo/redo history (coalesced, synced with inspector edits) ────────────
  const nodesRef = useRef(rfNodes);
  nodesRef.current = rfNodes;
  const edgesRef = useRef(rfEdges);
  edgesRef.current = rfEdges;
  const history = useRef<{ n: Node[]; e: Edge[] }[]>([]);
  const future = useRef<{ n: Node[]; e: Edge[] }[]>([]);
  const baseline = useRef<{ n: Node[]; e: Edge[] } | null>(null);
  const recTimer = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const syncFlags = useCallback(() => {
    setCanUndo(history.current.length > 0);
    setCanRedo(future.current.length > 0);
  }, []);

  const record = useCallback(() => {
    // Capture the pre-burst state once, then commit it shortly after edits settle
    // so a burst of keystrokes / a drag counts as a single undo step.
    if (!baseline.current) baseline.current = { n: nodesRef.current, e: edgesRef.current };
    if (recTimer.current) clearTimeout(recTimer.current);
    recTimer.current = window.setTimeout(() => {
      if (baseline.current) {
        history.current.push(baseline.current);
        if (history.current.length > 100) history.current.shift();
        future.current = [];
        baseline.current = null;
        syncFlags();
      }
    }, 400);
  }, [syncFlags]);

  // Clear execution traces (badges, edge animation, console) — called by the
  // console Reset button, when Run re-runs, and automatically when the canvas is
  // edited so stale results never misrepresent the current graph.
  const resetExecution = useCallback(() => {
    setRfNodesRaw((prev) =>
      prev.map((n) => {
        if (!(n.data as Record<string, unknown>)?.execState) return n;
        const { execState, ...rest } = n.data as Record<string, unknown>;
        return { ...n, data: rest };
      }),
    );
    setEdgeExec({});
    setExecConsole([]);
    setLastOutputs({});
  }, []);

  const setRfNodes = useCallback((updater: Node[] | ((prev: Node[]) => Node[])) => {
    record();
    resetExecution();
    setRfNodesRaw(updater);
  }, [record, resetExecution]);

  const setRfEdges = useCallback((updater: Edge[] | ((prev: Edge[]) => Edge[])) => {
    record();
    resetExecution();
    setRfEdgesRaw(updater);
  }, [record, resetExecution]);

  const undo = useCallback(() => {
    if (!history.current.length) return;
    const prev = history.current.pop()!;
    future.current.push({ n: nodesRef.current, e: edgesRef.current });
    baseline.current = null;
    if (recTimer.current) clearTimeout(recTimer.current);
    setRfNodesRaw(prev.n);
    setRfEdgesRaw(prev.e);
    syncFlags();
  }, [syncFlags]);

  const redo = useCallback(() => {
    if (!future.current.length) return;
    const next = future.current.pop()!;
    history.current.push({ n: nodesRef.current, e: edgesRef.current });
    baseline.current = null;
    if (recTimer.current) clearTimeout(recTimer.current);
    setRfNodesRaw(next.n);
    setRfEdgesRaw(next.e);
    syncFlags();
  }, [syncFlags]);

  // ── Voice-builder bridge (docs/voice-builder-v1.md §3.5) ────────────────
  // Agent "undo/redo" ride the SAME client undo stack as manual edits, and must
  // persist the restored graph so D1 + the DO's mirrored copy stay in sync
  // (normal saves would never fire again for an undone agent patch).
  const agentUndoRedo = useCallback(
    (dir: "undo" | "redo") => {
      let snapshot: { n: Node[]; e: Edge[] } | null = null;
      if (dir === "undo") {
        if (history.current.length) {
          snapshot = history.current.pop()!;
          future.current.push({ n: nodesRef.current, e: edgesRef.current });
        }
      } else if (future.current.length) {
        snapshot = future.current.pop()!;
        history.current.push({ n: nodesRef.current, e: edgesRef.current });
      }
      if (!snapshot) return;
      baseline.current = null;
      if (recTimer.current) clearTimeout(recTimer.current);
      setRfNodesRaw(snapshot.n);
      setRfEdgesRaw(snapshot.e);
      syncFlags();
      if (agentId) updateAgent(agentId, { flowGraph: fromReactFlow(snapshot.n, snapshot.e) }).catch(() => {});
    },
    [agentId, syncFlags],
  );

  const [focusRequest, setFocusRequest] = useState<{ nodeId: string; nonce: number } | null>(null);
  const [focusNonce, setFocusNonce] = useState(0);
  const agentFocusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Voice-builder attention: select the block (opens the inspector), pulse a
  // ring on it via data.agentFocus, and tell FlowCanvas to fit the viewport.
  const focusOnNode = useCallback(
    (nodeId: string) => {
      setSelectedId(nodeId);
      const nonce = focusNonce + 1;
      setFocusNonce(nonce);
      setFocusRequest({ nodeId, nonce });
      setRfNodesRaw((prev) =>
        prev.map((n) =>
          n.id === nodeId
            ? { ...n, selected: true, data: { ...n.data, agentFocus: nonce } }
            : { ...n, selected: false, data: (n.data as Record<string, unknown>)?.agentFocus ? { ...n.data, agentFocus: undefined } : n.data },
        ),
      );
      if (agentFocusTimer.current) clearTimeout(agentFocusTimer.current);
      agentFocusTimer.current = setTimeout(() => {
        setRfNodesRaw((prev) => prev.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, agentFocus: undefined } } : n)));
      }, 2600);
    },
    [focusNonce],
  );

  const applyAgentPatch = useCallback(
    (msg: unknown) => {
      if (!msg || typeof msg !== "object") return;
      const m = msg as Record<string, unknown>;
      if (m["type"] !== "graph") return;
      const op = String(m["op"] ?? "");

      if (op === "undo" || op === "redo") {
        agentUndoRedo(op);
        return;
      }
      if (op === "saved") {
        setSaveState({ ok: true, msg: "Draft saved (voice builder)" });
        setTimeout(() => setSaveState(null), 3000);
        return;
      }
      if (op === "sync") {
        // Server pushed the authoritative graph — on (re)connect and after every
        // builder mutation. Replace the canvas wholesale so anything this tab
        // missed (dropped/coalesced deltas, a socket blip) converges to the
        // DO's truth; preserve the current selection so the inspector doesn't
        // flicker while the agent works.
        const sn = m["nodes"];
        const se = m["edges"];
        if (Array.isArray(sn) && Array.isArray(se)) {
          setRfNodes((prev) => {
            const selected = new Set(prev.filter((n) => n.selected).map((n) => n.id));
            return toReactFlowNodes(sn as never).map((n) => (selected.has(n.id) ? { ...n, selected: true } : n));
          });
          setRfEdges(toReactFlowEdges(se as never));
        }
        return;
      }
      if (op === "flow_created") {
        // The voice builder made a brand-new flow from an idea. Switch the
        // editor to it (URL only — no localStorage) and fetch its fresh graph.
        const newId = m["flowId"] ? String(m["flowId"]) : "";
        const newName = m["name"] ? String(m["name"]) : "flow";
        if (newId) {
          setAgentId(newId);
          const url = new URL(window.location.href);
          url.searchParams.set("agent", newId);
          window.history.replaceState({}, "", url);
        }
        setSaveState({ ok: true, msg: `Created new flow "${newName}" — voice builder is building it` });
        setTimeout(() => setSaveState(null), 4000);
        return;
      }
      if (op === "test") {
        const nodeId = String(m["nodeId"] ?? "");
        const run = (m["run"] as Record<string, unknown>) ?? {};
        const ok = run["ok"] !== false;
        if (nodeId) {
          setRfNodesRaw((prev) => prev.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, execState: ok ? "success" : "error" } } : n)));
          focusOnNode(nodeId);
        }
        setSaveState({ ok, msg: ok ? `Block test passed` : `Block test failed — ${String(run["error"] ?? "")}` });
        setTimeout(() => setSaveState(null), 4500);
        return;
      }
      if (op === "run") {
        const run = (m["run"] as Record<string, unknown>) ?? {};
        const st = String(run["status"] ?? "");
        const instanceId = String(run["instanceId"] ?? "");
        if (st === "started") {
          setRunState({ running: true, ok: true, msg: "Voice test run started…", instanceId });
        } else if (st === "finished") {
          const ok = run["ok"] !== false;
          setRunState({ running: false, ok, msg: ok ? "Voice run passed" : `Voice run failed: ${String(run["error"] ?? "")}` });
          const failedId = run["failedNodeId"] ? String(run["failedNodeId"]) : null;
          if (failedId) {
            setRfNodesRaw((prev) => prev.map((n) => (n.id === failedId ? { ...n, data: { ...n.data, execState: "error" } } : n)));
          }
          setTimeout(() => setRunState((s) => (s && !s.running ? null : s)), 6000);
        } else if (st === "running") {
          setRunState({ running: true, ok: true, msg: "Voice run still running — watch the canvas…" });
        }
        return;
      }
      if (op === "apply") {
        const event = (m["event"] as { kind?: string; nodeId?: unknown }) ?? {};
        const removedNode = m["removedNodeId"] ? String(m["removedNodeId"]) : null;
        const removedEdge = m["removedEdgeId"] ? String(m["removedEdgeId"]) : null;
        if (m["node"]) {
          const rf = toReactFlowNodes([m["node"] as FlowNode])[0];
          setRfNodes((prev) =>
            prev.some((n) => n.id === rf.id)
              ? prev.map((n) => (n.id === rf.id ? { ...n, ...rf, data: { ...n.data, ...rf.data } } : n))
              : [...prev, rf],
          );
          const acted = event.nodeId && event.kind !== "delete" ? String(event.nodeId) : null;
          if (acted) focusOnNode(acted);
        } else if (removedNode && event.kind === "delete") {
          setRfNodes((prev) => prev.filter((n) => n.id !== removedNode));
          setRfEdges((prev) => prev.filter((e) => e.source !== removedNode && e.target !== removedNode));
        }
        if (m["edge"]) {
          const rf = toReactFlowEdges([m["edge"] as FlowEdge])[0];
          setRfEdges((prev) => (prev.some((e) => e.id === rf.id) ? prev.map((e) => (e.id === rf.id ? { ...e, ...rf } : e)) : [...prev, rf]));
        }
        if (removedEdge) setRfEdges((prev) => prev.filter((e) => e.id !== removedEdge));
        return;
      }
    },
    [agentUndoRedo, focusOnNode],
  );

  const voiceUserId = currentUser().id;
  // Flow-audit: recompute on every canvas change, debounced so drags stay
  // smooth (position changes don't affect findings anyway). Empty canvas →
  // no findings: the editor stays quiet until there is something to audit.
  useEffect(() => {
    if (rfNodes.length === 0) {
      setAuditFindings([]);
      return;
    }
    const t = setTimeout(() => {
      const res = validateGraph(fromReactFlow(rfNodes as never, rfEdges as never));
      setAuditFindings(res.ok ? auditFlowGraph(res.graph) : []);
    }, 300);
    return () => clearTimeout(t);
  }, [rfNodes, rfEdges]);

  const auditByNode = useMemo(() => {
    const m: Record<string, AuditFinding[]> = {};
    for (const f of auditFindings) {
      if (!f.nodeId) continue;
      (m[f.nodeId] ??= []).push(f);
    }
    return m;
  }, [auditFindings]);

  const auditByEdge = useMemo(() => {
    const m: Record<string, AuditFinding[]> = {};
    for (const f of auditFindings) {
      if (!f.edgeId) continue;
      (m[f.edgeId] ??= []).push(f);
    }
    return m;
  }, [auditFindings]);

  const auditErrorCount = useMemo(() => auditFindings.filter((f) => f.level === "error").length, [auditFindings]);
  const auditWarningCount = useMemo(() => auditFindings.length - auditErrorCount, [auditFindings, auditErrorCount]);

  const selectedIds = useMemo(() => rfNodes.filter((n) => n.selected).map((n) => n.id), [rfNodes]);
  const canGroup = selectedIds.length >= 2;

  const handleGroupIntoBlock = useCallback(async () => {
    if (!groupName.trim() || selectedIds.length < 2) return;
    const selectedSet = new Set(selectedIds);
    const internalNodes = rfNodes.filter((n) => selectedSet.has(n.id));
    const internalEdges = rfEdges.filter((e) => selectedSet.has(e.source) && selectedSet.has(e.target));
    const boundaryEdges = rfEdges.filter(
      (e) => (selectedSet.has(e.source) && !selectedSet.has(e.target)) || (!selectedSet.has(e.source) && selectedSet.has(e.target)),
    );
    const subgraph = fromReactFlow(internalNodes as never, internalEdges as never);
    const cx = internalNodes.reduce((s, n) => s + (n.position?.x ?? 0), 0) / internalNodes.length;
    const cy = internalNodes.reduce((s, n) => s + (n.position?.y ?? 0), 0) / internalNodes.length;
    let functionId: string | null = null;
    try {
      const row = await createFunction({ name: groupName.trim(), kind: "custom_block", graph: subgraph });
      functionId = row.id;
    } catch { }
    const groupId = createNodeId();
    const groupNode: Node = {
      id: groupId,
      type: "custom",
      position: { x: cx, y: cy },
      data: {
        label: groupName.trim(),
        config: functionId ? { subFlow: functionId } : { flow: subgraph },
      },
    };
    const remainingNodes = rfNodes.filter((n) => !selectedSet.has(n.id));
    const remainingEdges = rfEdges.filter((e) => !selectedSet.has(e.source) || !selectedSet.has(e.target));
    const reconnectedEdges = boundaryEdges.map((e) => {
      const isSource = selectedSet.has(e.source);
      return {
        ...e,
        id: createEdgeId(),
        source: isSource ? groupId : e.source,
        target: isSource ? e.target : groupId,
      };
    });
    setRfNodes([...remainingNodes, groupNode]);
    setRfEdges([...remainingEdges, ...reconnectedEdges]);
    setSelectedId(groupId);
    setShowGroupModal(false);
    setGroupName("");
    setFunctionsRefreshKey((k) => k + 1);
  }, [rfNodes, rfEdges, selectedIds, groupName]);

  const handleEditFunction = useCallback(async (fnId: string, fnName: string) => {
    // Save current flow state
    setMainFlowSnapshot({ nodes: rfNodes, edges: rfEdges });
    setEditingFunctionId(fnId);
    setEditingFunctionName(fnName);
    setEditingFunctionInputs({ inputSource: "passthrough" });
    setIsEditingDirty(false);
    loadedRef.current = false;
    // Load function graph (+ inputs schema §6.1)
    try {
      const row = await getFunction(fnId) as unknown as { graph?: { nodes?: unknown[]; edges?: unknown[] }; inputs?: unknown; kind?: "custom_block" | "callable" };
      const graph = row.graph as { nodes?: unknown[]; edges?: unknown[] } | undefined;
      if (graph?.nodes) setRfNodes(toReactFlowNodes(graph.nodes as never));
      if (graph?.edges) setRfEdges(toReactFlowEdges(graph.edges as never));
      setEditingFunctionInputs(parseFunctionInputs(row.inputs));
      setEditingFunctionKind(row.kind ?? "custom_block");
      setSelectedId(null);
    } catch (e) {
      setSaveState({ ok: false, msg: `Failed to load function: ${e instanceof Error ? e.message : String(e)}` });
      setTimeout(() => setSaveState(null), 3000);
    }
  }, [rfNodes, rfEdges]);

  const handleSaveFunction = useCallback(async () => {
    if (!editingFunctionId) return;
    const graph = fromReactFlow(rfNodes as never, rfEdges as never);
    try {
      await updateFunction(editingFunctionId, { graph: graph as never, inputs: editingFunctionInputs as never, kind: editingFunctionKind });
      setSaveState({ ok: true, msg: `Saved "${editingFunctionName}"` });
      setIsEditingDirty(false);
      setFunctionsRefreshKey((k) => k + 1);
      setTimeout(() => setSaveState(null), 3000);
    } catch (e) {
      setSaveState({ ok: false, msg: `Save failed: ${e instanceof Error ? e.message : String(e)}` });
      setTimeout(() => setSaveState(null), 3000);
    }
  }, [editingFunctionId, editingFunctionName, rfNodes, rfEdges, editingFunctionInputs, editingFunctionKind]);

  const handleDeleteFunction = useCallback(async (fnId: string) => {
    try {
      await deleteFunction(fnId);
      // Remove any Custom Block nodes referencing this function
      setRfNodes((prev) => prev.filter((n) => {
        if (n.type === "custom" && (n.data?.config as Record<string, unknown>)?.subFlow === fnId) {
          return false;
        }
        return true;
      }));
      setSelectedId(null);
      setSaveState({ ok: true, msg: "Function deleted" });
      setFunctionsRefreshKey((k) => k + 1);
      setTimeout(() => setSaveState(null), 3000);
    } catch (e) {
      setSaveState({ ok: false, msg: `Delete failed: ${e instanceof Error ? e.message : String(e)}` });
      setTimeout(() => setSaveState(null), 3000);
    }
  }, []);

  const handleDeleteFlow = useCallback(async (flowId: string) => {
    try {
      await deleteAgent(flowId);
      setAgentList((prev) => prev.filter((a) => a.id !== flowId));
      if (agentId === flowId) {
        setRfNodes([]);
        setRfEdges([]);
        setAgentId(null);
        localStorage.removeItem("flenq-agent-id");
        const url = new URL(window.location.href);
        url.searchParams.delete("agent");
        window.history.replaceState({}, "", url);
      }
      setSaveState({ ok: true, msg: "Flow deleted" });
      setTimeout(() => setSaveState(null), 3000);
    } catch (e) {
      setSaveState({ ok: false, msg: `Delete failed: ${e instanceof Error ? e.message : String(e)}` });
      setTimeout(() => setSaveState(null), 3000);
    }
  }, [agentId]);

  const handleBackToMain = useCallback(async () => {
    if (!editingFunctionId || !mainFlowSnapshot) return;
    if (isEditingDirty) {
      setPendingNavigation("back");
      setShowDiscardModal(true);
      return;
    }
    // Restore main flow without saving
    setRfNodes(mainFlowSnapshot.nodes);
    setRfEdges(mainFlowSnapshot.edges);
    setFunctionsRefreshKey((k) => k + 1);
    setEditingFunctionId(null);
    setEditingFunctionName("");
    setEditingFunctionInputs({ inputSource: "passthrough" });
    setShowFunctionInputsEditor(false);
    setMainFlowSnapshot(null);
    setIsEditingDirty(false);
    setSelectedId(null);
  }, [editingFunctionId, mainFlowSnapshot, isEditingDirty]);

  const handleDiscardConfirm = useCallback(async () => {
    setShowDiscardModal(false);
    if (isFlowDirty) {
      setIsFlowDirty(false);
    }
    if (editing) {
      // Discard function edits and restore main flow
      setRfNodes(mainFlowSnapshot!.nodes);
      setRfEdges(mainFlowSnapshot!.edges);
      setEditingFunctionId(null);
      setEditingFunctionName("");
      setEditingFunctionInputs({ inputSource: "passthrough" });
      setShowFunctionInputsEditor(false);
      setMainFlowSnapshot(null);
      setIsEditingDirty(false);
      setSelectedId(null);
    }
    // After discard, execute the pending navigation
    setTimeout(() => {
      if (pendingNavigation === "back" && mainFlowSnapshot) {
        // Restore main flow without saving
        setRfNodes(mainFlowSnapshot.nodes);
        setRfEdges(mainFlowSnapshot.edges);
        setFunctionsRefreshKey((k) => k + 1);
        setEditingFunctionId(null);
        setEditingFunctionName("");
        setEditingFunctionInputs({ inputSource: "passthrough" });
        setShowFunctionInputsEditor(false);
        setMainFlowSnapshot(null);
        setIsEditingDirty(false);
        setSelectedId(null);
      } else if (pendingNavigation === "new") {
        setRfNodes([]);
        setRfEdges([]);
        setSelectedId(null);
        setAgentId(null);
        localStorage.removeItem("flenq-agent-id");
        const url = new URL(window.location.href);
        url.searchParams.delete("agent");
        window.history.replaceState({}, "", url);
      } else if (pendingNavigation === "template") {
        const template = pendingTemplateRef.current;
        if (template) {
          setRfNodes(toReactFlowNodes(template.nodes as never));
          setRfEdges(template.edges as never);
          setSaveState({ ok: true, msg: `Loaded "${template.name}" template` });
          setTimeout(() => setSaveState(null), 3000);
          setIsFlowDirty(true);
        }
        pendingTemplateRef.current = null;
      } else if (pendingNavigation === "load" && pendingLoadId) {
        getAgent(pendingLoadId).then((row) => {
          if (row.flowGraph) {
            const fg = row.flowGraph as { nodes?: unknown[]; edges?: unknown[] };
            if (fg.nodes) setRfNodes(toReactFlowNodes(fg.nodes as never));
            if (fg.edges) setRfEdges(toReactFlowEdges(fg.edges as never));
            setSelectedId(null);
            setAgentId(pendingLoadId!);
            localStorage.setItem("flenq-agent-id", pendingLoadId!);
            const url = new URL(window.location.href);
            url.searchParams.set("agent", pendingLoadId!);
            window.history.replaceState({}, "", url);
          }
        }).catch(() => { });
      }
      setPendingNavigation(null);
      setPendingLoadId(null);
    }, 50);
  }, [editing, mainFlowSnapshot, pendingNavigation, pendingLoadId]);

  const handleDiscardSaveConfirm = useCallback(async () => {
    setShowDiscardModal(false);
    if (isFlowDirty) {
      await handleSave();
      setIsFlowDirty(false);
    }
    if (editing) {
      await handleSaveFunction();
      // Then execute pending navigation
      setTimeout(() => {
        setRfNodes(mainFlowSnapshot!.nodes);
        setRfEdges(mainFlowSnapshot!.edges);
        setEditingFunctionId(null);
        setEditingFunctionName("");
        setEditingFunctionInputs({ inputSource: "passthrough" });
        setShowFunctionInputsEditor(false);
        setMainFlowSnapshot(null);
        setIsEditingDirty(false);
        setSelectedId(null);

        if (pendingNavigation === "back" && mainFlowSnapshot) {
          setRfNodes(mainFlowSnapshot.nodes);
          setRfEdges(mainFlowSnapshot.edges);
          setFunctionsRefreshKey((k) => k + 1);
          setEditingFunctionId(null);
          setEditingFunctionName("");
          setEditingFunctionInputs({ inputSource: "passthrough" });
          setShowFunctionInputsEditor(false);
          setMainFlowSnapshot(null);
          setIsEditingDirty(false);
          setSelectedId(null);
        } else if (pendingNavigation === "new") {
          setRfNodes([]);
          setRfEdges([]);
          setAgentId(null);
          localStorage.removeItem("flenq-agent-id");
          const url = new URL(window.location.href);
          url.searchParams.delete("agent");
          window.history.replaceState({}, "", url);
        } else if (pendingNavigation === "load" && pendingLoadId) {
          getAgent(pendingLoadId).then((row) => {
            if (row.flowGraph) {
              const fg = row.flowGraph as { nodes?: unknown[]; edges?: unknown[] };
              if (fg.nodes) setRfNodes(toReactFlowNodes(fg.nodes as never));
              if (fg.edges) setRfEdges(toReactFlowEdges(fg.edges as never));
              setSelectedId(null);
              setAgentId(pendingLoadId!);
              localStorage.setItem("flenq-agent-id", pendingLoadId!);
              const url = new URL(window.location.href);
              url.searchParams.set("agent", pendingLoadId!);
              window.history.replaceState({}, "", url);
            }
          }).catch(() => { });
        }
        setPendingNavigation(null);
        setPendingLoadId(null);
      }, 100);
    }
  }, [editing, handleSaveFunction, mainFlowSnapshot, pendingNavigation, pendingLoadId]);

  const handleRename = useCallback(async () => {
    if (!renameTarget || !renameName.trim()) return;
    try {
      if (renameTarget.type === "flow") {
        await updateAgent(renameTarget.id, { name: renameName.trim() });
        setAgentList((prev) => prev.map((a) => a.id === renameTarget.id ? { ...a, name: renameName.trim() } : a));
        if (renameTarget.id === agentId) setHeaderName(renameName.trim());
      } else {
        await updateFunction(renameTarget.id, { name: renameName.trim() });
        setFunctionsRefreshKey((k) => k + 1);
      }
      setSaveState({ ok: true, msg: "Renamed" });
      setTimeout(() => setSaveState(null), 3000);
    } catch (e) {
      setSaveState({ ok: false, msg: `Rename failed: ${e instanceof Error ? e.message : String(e)}` });
      setTimeout(() => setSaveState(null), 3000);
    }
    setShowRenameModal(false);
    setRenameName("");
    setRenameTarget(null);
  }, [renameTarget, renameName, agentId]);

  const handleNewFlow = useCallback(() => {
    if (isFlowDirty) {
      setPendingNavigation("new");
      setShowDiscardModal(true);
      return;
    }
    if (editing) {
      if (isEditingDirty) {
        setPendingNavigation("new");
        setShowDiscardModal(true);
      } else {
        handleBackToMain();
        setTimeout(() => {
          setRfNodes([]);
          setRfEdges([]);
          setSelectedId(null);
          setAgentId(null);
          setHeaderName(null);
          localStorage.removeItem("flenq-agent-id");
          const url = new URL(window.location.href);
          url.searchParams.delete("agent");
          window.history.replaceState({}, "", url);
          savedFlowRef.current = { nodes: [], edges: [] };
          setIsFlowDirty(false);
        }, 50);
      }
      return;
    }
    setRfNodes([]);
    setRfEdges([]);
    setSelectedId(null);
    setAgentId(null);
    setHeaderName(null);
    localStorage.removeItem("flenq-agent-id");
    const url = new URL(window.location.href);
    url.searchParams.delete("agent");
    window.history.replaceState({}, "", url);
    savedFlowRef.current = { nodes: [], edges: [] };
    setIsFlowDirty(false);
  }, [editing, isEditingDirty, handleBackToMain, isFlowDirty]);

  const handleLoadFlow = useCallback(async (id: string) => {
    if (isFlowDirty) {
      setPendingNavigation("load");
      setPendingLoadId(id);
      setShowDiscardModal(true);
      return;
    }
    if (editing && isEditingDirty) {
      setPendingNavigation("load");
      setPendingLoadId(id);
      setShowDiscardModal(true);
      return;
    }
    if (editing) await handleBackToMain();
    try {
      const row = await getAgent(id);
      if (row.flowGraph) {
        const fg = row.flowGraph as { nodes?: unknown[]; edges?: unknown[] };
        if (fg.nodes) setRfNodes(toReactFlowNodes(fg.nodes as never));
        if (fg.edges) setRfEdges(toReactFlowEdges(fg.edges as never));
        setSelectedId(null);
        setAgentId(id);
        localStorage.setItem("flenq-agent-id", id);
        const url = new URL(window.location.href);
        url.searchParams.set("agent", id);
        window.history.replaceState({}, "", url);
      }
    } catch (e) {
      setSaveState({ ok: false, msg: `Load failed: ${e instanceof Error ? e.message : String(e)}` });
      setTimeout(() => setSaveState(null), 3000);
    }
  }, [editing, isEditingDirty, handleBackToMain]);

  const navigate = useNavigate();
  const { theme, toggleTheme } = useAppTheme();

  // Auth guard — redirect to login when no identity is stored.
  useEffect(() => {
    if (!isAuthenticated()) navigate("/login", { replace: true });
  }, [navigate]);

  const handleSaveAsFunction = useCallback(async () => {
    if (!functionName.trim()) return;
    const graph = fromReactFlow(rfNodes as never, rfEdges as never);
    const outputs = createFunctionOutputs.mode === "all" ? [] : createFunctionOutputs.values.filter(Boolean);
    try {
      await createFunction({ name: functionName.trim(), kind: createFunctionKind, graph, inputs: createFunctionInputs as never, outputs });
      setSaveState({ ok: true, msg: `Saved "${functionName.trim()}" as ${createFunctionKind === "callable" ? "Agent tool" : "Function"}` });
    } catch (e) {
      setSaveState({ ok: false, msg: `Save failed: ${e instanceof Error ? e.message : String(e)}` });
    }
    setShowSaveModal(false);
    setFunctionName("");
    setCreateFunctionKind("custom_block");
    setCreateFunctionInputs({ inputSource: "passthrough" });
    setCreateFunctionOutputs({ mode: "all", values: [] });
    setFunctionsRefreshKey((k) => k + 1);
    setTimeout(() => setSaveState(null), 3000);
  }, [rfNodes, rfEdges, functionName, createFunctionInputs, createFunctionKind, createFunctionOutputs]);
  const [validation, setValidation] = useState<{ ok: boolean; error?: string } | null>(null);
  const [paletteCollapsed, setPaletteCollapsed] = useState(false);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(true);
  const [inspectorLocked, setInspectorLocked] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<"props" | "functions" | "scripts" | "chat">("props");

  const hasWebChat = useMemo(
    () => rfNodes.some((n) => n.type === "chat_input" && (((n.data?.config as Record<string, unknown>)?.channel as string | undefined) ?? "web-chat") === "web-chat"),
    [rfNodes],
  );
  const chatSessionId = useMemo(() => {
    if (runInstanceId) return runInstanceId;
    return null;
  }, [runInstanceId]);
  const chatRunError = useMemo(() => {
    if (!runState || runState.ok) return null;
    return runState.msg;
  }, [runState]);

  // Live web-chat page link for the ChatPanel ("Open chat page" once deployed).
  const chatPageUrl = useMemo(() => (chatPage?.published && chatPage?.id ? `/chat/${encodeURIComponent(chatPage.id)}` : null), [chatPage]);

  const selectedNode = useMemo(() => {
    const n = rfNodes.find((n) => n.id === selectedId);
    if (!n) return null;
    return {
      id: n.id,
      type: n.type ?? "unknown",
      name: (n.data?.label as string) ?? n.type ?? "unknown",
      position: n.position,
      config: (n.data?.config as Record<string, unknown>) ?? {},
    };
  }, [rfNodes, selectedId]);

  const bindSources = useMemo(
    () => (selectedId ? computeBindSources(rfNodes as never, rfEdges as never, selectedId, customFunctions, lastOutputs) : []),
    [rfNodes, rfEdges, selectedId, customFunctions, lastOutputs],
  );

  // Auto-show inspector when a block is selected (initially closed on page load)
  // Skipped when inspector is locked (user dragged a block but wants rod to stay collapsed)
  useEffect(() => {
    if (selectedId && !inspectorLocked) setInspectorCollapsed(false);
  }, [selectedId, inspectorLocked]);

  // Do not auto-switch to chat on selection — let explicit Open Chat / FAB / tab click drive it.
  // Keeps the rod defaulting to Properties (props) on load. Chat is available but not pre-selected.

  // Fetch agent list for flow switcher
  useEffect(() => {
    listAgents()
      .then((rows) => { if (Array.isArray(rows)) setAgentList(rows); })
      .catch(() => { });
  }, [agentId]);

  // Check whether the current agent already has a live deployed instance.
  useEffect(() => {
    if (!agentId) { setDeployedInstance(null); return; }
    let cancelled = false;
    listInstances()
      .then((rows) => {
        if (cancelled) return;
        const live = Array.isArray(rows)
          ? rows.find(
              (r) => r.agentId === agentId
                && r.active !== false
                && !["terminated", "errored", "complete"].includes(r.status ?? ""),
            )
          : null;
        setDeployedInstance(live ? { id: live.id, active: true } : null);
      })
      .catch(() => { if (!cancelled) setDeployedInstance(null); });
    return () => { cancelled = true; };
  }, [agentId]);

  // ── Telegram bot wiring (flow-level) ─────────────────────────────────────
  const refreshTgBots = useCallback(() => {
    listTelegramIntegrations()
      .then((rows) => setTgBots(Array.isArray(rows) ? rows : []))
      .catch(() => {});
  }, []);
  useEffect(() => {
    refreshTgBots();
  }, [refreshTgBots]);

  const tgForFlow = useMemo(
    () => (agentId ? tgBots.find((b) => b.linked?.agentId === agentId) : undefined),
    [tgBots, agentId],
  );
  const tgStatusValue = useMemo(
    () => ({ connected: !!tgForFlow, botUsername: tgForFlow?.bot?.username ?? null }),
    [tgForFlow],
  );
  const tgUnlinkedBots = useMemo(() => tgBots.filter((b) => !b.linked), [tgBots]);

  /** Connect an existing bot to this flow (prompts save first when unsaved). */
  const tgConnectExisting = useCallback(
    async (id: string) => {
      if (!agentId) {
        setPendingTg({ kind: "existing", id });
        setTgConnectOpen(false);
        setFlowName("");
        setShowSaveFlowModal(true);
        return;
      }
      setTgBusy(true);
      setTgError(null);
      try {
        await connectTelegramIntegration(id, agentId);
        refreshTgBots();
        setTgConnectOpen(false);
        setSaveState({ ok: true, msg: "Bot connected" });
        setTimeout(() => setSaveState(null), 4000);
      } catch (e) {
        setTgError(e instanceof Error ? e.message : "Connect failed");
      } finally {
        setTgBusy(false);
      }
    },
    [agentId, refreshTgBots],
  );

  /**
   * Create a bot from a token. `withFlow` also wires it to this flow (and
   * deploys the flow's instance); without it the token is simply vaulted —
   * allowed even for unsaved flows.
   */
  const tgCreateBot = useCallback(
    async (withFlow: boolean) => {
      if (withFlow && !agentId) {
        setPendingTg({ kind: "new" });
        setTgConnectOpen(false);
        setFlowName("");
        setShowSaveFlowModal(true);
        return;
      }
      setTgBusy(true);
      setTgError(null);
      try {
        await createTelegramIntegration({
          name: tgNewName.trim() || "Telegram bot",
          botToken: tgToken.trim(),
          ...(withFlow && agentId ? { agentId } : {}),
        });
        refreshTgBots();
        setTgConnectOpen(false);
        setTgToken("");
        setTgNewName("");
        setSaveState({ ok: true, msg: withFlow ? "Bot connected" : "Bot added" });
        setTimeout(() => setSaveState(null), 4000);
      } catch (e) {
        setTgError(e instanceof Error ? e.message : "Bot add failed");
      } finally {
        setTgBusy(false);
      }
    },
    [agentId, tgNewName, tgToken, refreshTgBots],
  );

  /**
   * After a save: graph edits already reach live instances on their next turn
   * (each turn re-reads the saved canvas) — make that visible. Pill cycles
   * "Redeploying to N…" → "Live on N". No live instances → no pill.
   */
  const announceRedeploy = useCallback(async () => {
    const rows = await listInstances().catch(() => [] as InstanceRecord[]);
    const live = (Array.isArray(rows) ? rows : []).filter((i) => i.agentId === agentId && i.active !== false);
    if (live.length === 0) return;
    const n = live.length;
    redeployPillRef.current = true;
    setSaveState({ ok: true, msg: `Saved · Redeploying to ${n} live instance${n === 1 ? "" : "s"}…` });
    setTimeout(() => {
      setSaveState({ ok: true, msg: `Live on ${n} instance${n === 1 ? "" : "s"}` });
      setTimeout(() => {
        redeployPillRef.current = false;
        setSaveState(null);
      }, 2500);
    }, 2000);
  }, [agentId]);

  // Discover a chat page already attached to this agent (so the "Open chat page"
// link survives a reload) — pages are 1:1 with web-chat agents. If the agent is
// live but was deployed before pages existed (old flow, no page_config row), heal
// by attaching + publishing the deterministic page-<agentId> so the panel links
// to a working live URL instead of showing nothing.
  const healedPages = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!agentId) { setChatPage(null); return; }
    let cancelled = false;
    void (async () => {
      const rows = await listChatPages().catch(() => null);
      if (cancelled) return;
      if (Array.isArray(rows)) {
        const page = rows.find((r) => r.agentId === agentId);
        if (page) {
          setChatPage({ id: page.id, published: !!page.published, instanceId: page.instanceId });
          return;
        }
      }
      if (deployedInstance?.active && hasWebChat && !healedPages.current.has(agentId)) {
        healedPages.current.add(agentId);
        try {
          const { page: fresh } = await ensureChatPage(agentId);
          const pub = await publishChatPage(fresh.id);
          if (!cancelled) setChatPage({ id: fresh.id, published: true, instanceId: pub.instanceId });
        } catch {
          if (!cancelled) setChatPage(null);
        }
        return;
      }
      if (!cancelled) setChatPage(null);
    })();
    return () => { cancelled = true; };
  }, [agentId, deployedInstance, hasWebChat]);

  // Undo/redo keyboard shortcuts (Cmd/Ctrl+Z, Shift+Z or Ctrl+Y to redo).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (k === "y") {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  // Resolve which agent to load from the URL (?agent=) or the last-saved id.
  // Done in an effect (client-only) — `window` is unavailable during SSR.
  // `?new=1` (New Flow buttons) always starts blank: drop the last-saved id so
  // the previous flow can never bleed into a fresh canvas.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("new")) {
      params.delete("new");
      const clean = new URL(window.location.href);
      clean.search = params.toString();
      window.history.replaceState({}, "", clean.toString());
      localStorage.removeItem("flenq-agent-id");
      setAgentId(null);
      setHeaderName(null);
      setRfNodes([]);
      setRfEdges([]);
      savedFlowRef.current = null;
      setIsFlowDirty(false);
      return;
    }
    const id = params.get("agent") ?? localStorage.getItem("flenq-agent-id");
    if (id) setAgentId(id);
  }, []);

  // Deep link from the marketplace: /editor?template=<id> drops that starter
  // straight onto the canvas. Strip the param so a refresh doesn't re-apply it
  // on top of whatever the user has since edited.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const templateId = params.get("template");
    if (!templateId) return;
    params.delete("template");
    const clean = new URL(window.location.href);
    clean.search = params.toString();
    window.history.replaceState({}, "", clean.toString());
    const template = TEMPLATES.find((t) => t.id === templateId);
    if (!template) return;
    pendingTemplateRef.current = template;
    setPendingNavigation("template");
    setEditingFunctionId(null);
    setMainFlowSnapshot(null);
  }, []);

  // Load an existing flow when opened with ?agent=<id> (or the last saved id)
  useEffect(() => {
    if (!agentId) return;
    let cancelled = false;
    getAgent(agentId)
      .then((row) => {
        if (cancelled || !row.flowGraph) return;
        const fg = row.flowGraph as { nodes?: unknown[]; edges?: unknown[] };
        const nodes = fg.nodes ? toReactFlowNodes(fg.nodes as never) : [];
        const edges = fg.edges ? toReactFlowEdges(fg.edges as never) : [];
        setRfNodes(nodes);
        setRfEdges(edges);
        // A freshly loaded flow is clean: record the baseline the dirty check
        // compares against, and surface the real name in the header.
        savedFlowRef.current = { nodes, edges };
        setHeaderName(row.name ?? null);
      })
      .catch((e) => {
        // Agent doesn't exist here (different db/user or deleted) — drop the stale id
        // so Save/Run create a fresh flow instead of 404ing on it.
        localStorage.removeItem("flenq-agent-id");
        setAgentId(null);
        setHeaderName(null);
        const url = new URL(window.location.href);
        url.searchParams.delete("agent");
        window.history.replaceState({}, "", url);
        setSaveState({ ok: false, msg: `Load failed: ${e instanceof Error ? e.message : String(e)}` });
      });
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  // Load this flow's saved versions when the agent changes (best-effort; the
  // history dropdown degrades gracefully if the API/tables aren't up yet).
  useEffect(() => {
    if (!agentId) {
      setVersions([]);
      return;
    }
    let cancelled = false;
    listVersions(agentId)
      .then((v) => {
        if (!cancelled) setVersions(v);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  const refreshVersions = useCallback(async () => {
    if (!agentId) return;
    try {
      setVersions(await listVersions(agentId));
    } catch {
      // best-effort
    }
  }, [agentId]);

  // Close the history dropdown on outside click.
  useEffect(() => {
    if (!versionsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (versionsRef.current && e.target instanceof HTMLElement && !versionsRef.current.contains(e.target)) setVersionsOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [versionsOpen]);

  const handleSaveCurrentVersion = useCallback(async () => {
    if (!agentId) return;
    const g = validateGraph(fromReactFlow(rfNodes as never, rfEdges as never));
    if (!g.ok) {
      setSaveState({ ok: false, msg: `Snapshot failed: ${g.error}` });
      setTimeout(() => setSaveState(null), 3000);
      return;
    }
    try {
      await createVersion(agentId, { snapshot: g.graph });
      await refreshVersions();
      setSaveState({ ok: true, msg: "Snapshot saved" });
      setTimeout(() => setSaveState(null), 3000);
    } catch (e) {
      setSaveState({ ok: false, msg: `Snapshot failed: ${e instanceof Error ? e.message : String(e)}` });
      setTimeout(() => setSaveState(null), 3000);
    }
  }, [agentId, rfNodes, rfEdges, refreshVersions]);

  // Non-destructive restore: if there are unsaved canvas edits, snapshot them
  // first, then swap the canvas to the chosen version. The live bot is untouched
  // until the user Save/Deploys again.
  const handleRestoreVersion = useCallback(
    async (versionId: string) => {
      if (!agentId) return;
      try {
        if (isFlowDirty) {
          const g = validateGraph(fromReactFlow(rfNodes as never, rfEdges as never));
          if (g.ok) await createVersion(agentId, { snapshot: g.graph }).catch(() => {});
        }
        const version = await getVersion(agentId, versionId);
        const fg = version.snapshot as { nodes?: unknown[]; edges?: unknown[] };
        if (fg?.nodes) setRfNodes(toReactFlowNodes(fg.nodes as never));
        if (fg?.edges) setRfEdges(toReactFlowEdges(fg.edges as never));
        setSaveState({ ok: true, msg: `Restored version ${new Date(version.createdAt).toLocaleString()}` });
        setTimeout(() => setSaveState(null), 3000);
        setVersionsOpen(false);
        await refreshVersions();
      } catch (e) {
        setSaveState({ ok: false, msg: `Restore failed: ${e instanceof Error ? e.message : String(e)}` });
        setTimeout(() => setSaveState(null), 3000);
      }
    },
    [agentId, isFlowDirty, rfNodes, rfEdges, refreshVersions],
  );

  const handleTogglePinVersion = useCallback(
    async (versionId: string, pinned: boolean) => {
      if (!agentId) return;
      try {
        await updateVersion(agentId, versionId, { pinned: !pinned });
        await refreshVersions();
      } catch {
        // best-effort
      }
    },
    [agentId, refreshVersions],
  );

  const handleDeleteVersion = useCallback(
    async (versionId: string) => {
      if (!agentId) return;
      try {
        await deleteVersion(agentId, versionId);
        await refreshVersions();
      } catch {
        // best-effort
      }
    },
    [agentId, refreshVersions],
  );

  const handleDownloadVersion = useCallback(
    async (versionId: string) => {
      if (!agentId) return;
      try {
        const version = await getVersion(agentId, versionId);
        const blob = new Blob([JSON.stringify({ flowGraph: version.snapshot, savedAt: version.createdAt, savedBy: version.createdBy }, null, 2)], {
          type: "application/json",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `flenq-flow-${new Date(version.createdAt).toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
      } catch {
        // best-effort
      }
    },
    [agentId],
  );

  const handleAddBlock = useCallback((type: string, initialConfig?: Record<string, unknown>) => {
    const def = BLOCK_TYPES[type];
    const id = createNodeId();
    const offset = rfNodes.length * 24;
    const defaultConfig = Object.fromEntries(
      (def?.properties ?? [])
        .filter((p) => p.defaultValue !== undefined)
        .map((p) => [p.name, p.defaultValue]),
    );
    const n: Node = {
      id,
      type,
      position: { x: 360 + offset, y: 180 + offset },
      data: {
        label: initialConfig?.label ?? def?.displayName ?? type,
        config: { ...defaultConfig, ...initialConfig },
        ...(type === "custom"
          ? {
              subFlowId: (initialConfig?.subFlow as string | undefined) ?? null,
              fnKind: customFunctions.find((f) => f.id === (initialConfig?.subFlow as string | undefined))?.kind ?? "custom_block",
            }
          : {}),
      },
    };
    setRfNodes((prev) => [...prev, n]);
    setSelectedId(id);
  }, [rfNodes.length, customFunctions]);

  // Keep Function nodes' kind badge/icon in sync with the live function records,
  // e.g. after flipping a function to Agent tool in the function editor.
  useEffect(() => {
    setRfNodesRaw((prev) => {
      let changed = false;
      const next = prev.map((n) => {
        if (n.type === "custom") {
          const subFlowId = (n.data?.config as Record<string, unknown> | undefined)?.subFlow as string | undefined;
          if (subFlowId) {
            const kind = customFunctions.find((f) => f.id === subFlowId)?.kind;
            if (kind && n.data?.fnKind !== kind) {
              changed = true;
              return { ...n, data: { ...n.data, fnKind: kind } };
            }
          }
          return n;
        }
        if (n.type === "agent") {
          const config = (n.data?.config ?? {}) as Record<string, unknown>;
          const tools = config.tools as unknown[] | undefined;
          if (!Array.isArray(tools) || !tools.length) return n;
          const taken = new Set<string>([...AGENT_TOOL_BLOCK_KEYS]);
          let tChanged = false;
          const nextTools = tools.map((t) => {
            if (!t || typeof t !== "object") return t;
            const o = t as Record<string, unknown>;
            const subFlowId = (o.subFlow ?? o.ref) as string | undefined;
            if (typeof subFlowId !== "string") return t;
            const fn = customFunctions.find((f) => f.id === subFlowId);
            if (!fn) return t;
            const spec = toCallableTool(fn, taken);
            const sameSchema = JSON.stringify(o.schema ?? []) === JSON.stringify(spec.schema);
            if (o.name === spec.name && (o.label ?? "") === spec.label && sameSchema) return t;
            tChanged = true;
            return { ...spec };
          });
          if (!tChanged) return n;
          changed = true;
          return { ...n, data: { ...n.data, config: { ...config, tools: nextTools } } };
        }
        return n;
      });
      if (!changed) return prev;
      skipDirtyRef.current = true;
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [functionsRefreshKey, customFunctions]);

  // Bridge ReactFlow nodes/edges to FlowGraph for validation
  const handleValidate = useCallback(() => {
    const graph = fromReactFlow(rfNodes as never, rfEdges as never);
    const res = validateGraph(graph);
    if (res.ok) setValidation({ ok: true });
    else setValidation({ ok: false, error: res.error });
    // auto-dismiss toast after 3s — overlay, not pushing layout
    setTimeout(() => setValidation(null), 3000);
  }, [rfNodes, rfEdges]);

  const handleSave = useCallback(async () => {
    const res = validateGraph(fromReactFlow(rfNodes as never, rfEdges as never));
    if (!res.ok) {
      setValidation({ ok: false, error: res.error });
      setTimeout(() => setValidation(null), 3000);
      return;
    }
    if (!agentId) {
      // New flow — prompt for name
      setFlowName("");
      setShowSaveFlowModal(true);
      return;
    }
    setSaveState({ ok: true, msg: "Saving…" });
    try {
      const payload = { name: agentId ? (agentList.find((a) => a.id === agentId)?.name ?? "Flow") : "Flow", flowGraph: res.graph };
      const row = await updateAgent(agentId, payload);
      const id = (row as { id: string }).id ?? agentId;
      if (id) {
        setAgentId(id);
        localStorage.setItem("flenq-agent-id", id);
      }
      setHeaderName(payload.name);
      savedFlowRef.current = { nodes: rfNodes, edges: rfEdges };
      setSaveState({ ok: true, msg: "Saved" });
      // Persist a version snapshot of the saved graph (best-effort — history is
      // non-critical; the agent row is the source of truth).
      await createVersion(id || agentId, { snapshot: res.graph }).catch(() => {});
      await refreshVersions();
      await announceRedeploy();
    } catch (e) {
      setSaveState({ ok: false, msg: `Save failed: ${e instanceof Error ? e.message : String(e)}` });
    }
    setTimeout(() => {
      if (!redeployPillRef.current) setSaveState(null);
    }, 3000);
  }, [agentId, rfNodes, rfEdges, agentList, refreshVersions, announceRedeploy]);

  const handleSaveNewFlow = useCallback(async () => {
    if (!flowName.trim()) return;
    const res = validateGraph(fromReactFlow(rfNodes as never, rfEdges as never));
    if (!res.ok) return;
    setShowSaveFlowModal(false);
    setSaveState({ ok: true, msg: "Saving…" });
    try {
      const row = await createAgent({ name: flowName.trim(), flowGraph: res.graph });
      const id = (row as { id: string }).id;
      if (id) {
        setAgentId(id);
        localStorage.setItem("flenq-agent-id", id);
        const url = new URL(window.location.href);
        url.searchParams.set("agent", id);
        window.history.replaceState({}, "", url);
      }
      setHeaderName(flowName.trim());
      savedFlowRef.current = { nodes: rfNodes, edges: rfEdges };
      setSaveState({ ok: true, msg: "Saved" });
      setFunctionsRefreshKey((k) => k + 1);
      // Save-then-connect: the connect modal offered to save first — finish it.
      if (pendingTg && id) {
        const pending = pendingTg;
        setPendingTg(null);
        void (async () => {
          try {
            if (pending.kind === "existing") await connectTelegramIntegration(pending.id, id);
            else {
              await createTelegramIntegration({
                name: tgNewName.trim() || "Telegram bot",
                botToken: tgToken.trim(),
                agentId: id,
              });
              setTgToken("");
              setTgNewName("");
            }
            refreshTgBots();
            setSaveState({ ok: true, msg: "Saved · Bot connected" });
            setTimeout(() => setSaveState(null), 4000);
          } catch (e) {
            setSaveState({ ok: false, msg: `Bot connect failed: ${e instanceof Error ? e.message : String(e)}` });
            setTimeout(() => setSaveState(null), 5000);
          }
        })();
      } else {
        await announceRedeploy();
      }
    } catch (e) {
      setSaveState({ ok: false, msg: `Save failed: ${e instanceof Error ? e.message : String(e)}` });
    }
    setFlowName("");
    setTimeout(() => {
      if (!redeployPillRef.current) setSaveState(null);
    }, 3000);
  }, [flowName, rfNodes, rfEdges, pendingTg, tgNewName, tgToken, refreshTgBots, announceRedeploy]);

  const handleRun = useCallback(async () => {
    // Re-running always clears the previous trace first — one click = clean run.
    resetExecution();
    const res = validateGraph(fromReactFlow(rfNodes as never, rfEdges as never));
    if (!res.ok) {
      setValidation({ ok: false, error: res.error });
      setTimeout(() => setValidation(null), 3000);
      return;
    }
    if (!agentId) {
      // Not saved yet — save first so the instance has a graph snapshot.
      setFlowName("");
      setShowSaveFlowModal(true);
      return;
    }
    setRunState({ running: true, ok: true, msg: "Provisioning instance…" });
    try {
      const instance = await createInstance({ agentId, flowGraph: res.graph });
      setRunInstanceId(instance.id);
      setRunState({ running: false, ok: true, msg: "Instance running", instanceId: instance.id });
    } catch (e) {
      setRunState({ running: false, ok: false, msg: `Run failed: ${e instanceof Error ? e.message : String(e)}` });
    }
    setTimeout(() => setRunState(null), 6000);
  }, [agentId, rfNodes, rfEdges, resetExecution]);

  const handleDeploy = useCallback(async () => {
    const res = validateGraph(fromReactFlow(rfNodes as never, rfEdges as never));
    if (!res.ok) {
      setValidation({ ok: false, error: res.error });
      setTimeout(() => setValidation(null), 3000);
      return;
    }
    if (!agentId) {
      setFlowName("");
      setShowSaveFlowModal(true);
      return;
    }
    // Live bot → clicking Stop unpublishes it.
    if (deployedInstance) {
      try {
        setDeployState({ running: true, ok: false, msg: "Stopping…" });
        await controlInstance(deployedInstance.id, "deactivate");
        if (chatPage) {
          await unpublishChatPage(chatPage.id).catch(() => {});
          setChatPage((p) => (p ? { ...p, published: false } : p));
        }
        setDeployState({ running: false, ok: true, msg: "Stopped — bot is offline" });
        setDeployedInstance(null);
      } catch (err) {
        setDeployState({ running: false, ok: false, msg: `Stop failed: ${err instanceof Error ? err.message : String(err)}` });
      }
      setTimeout(() => setDeployState(null), 4000);
      return;
    }
    // Offline bot → Deploy saves the canvas and creates/resumes the
    // deterministic flow-<agentId> instance. Idempotent, never destructive.
    setDeployState({ running: true, ok: true, msg: "Saving + deploying…" });
    try {
      const payload = { name: agentList.find((a) => a.id === agentId)?.name ?? "Flow", flowGraph: res.graph };
      await updateAgent(agentId, payload);
      setHeaderName(payload.name);
      savedFlowRef.current = { nodes: rfNodes, edges: rfEdges };
      const instance = await createInstance({ agentId, mode: "resume_or_create" });
      setDeployState({ running: false, ok: true, msg: "Deployed", instanceId: instance.id });
      setDeployedInstance({ id: instance.id, active: true });
      // Web-chat flows get a live chat page too: attach the draft (page-<agentId>)
      // then publish it, so the ChatPanel can link to yourapp/chat/<pageId>.
      if (hasWebChat) {
        try {
          const page = chatPage ?? (await ensureChatPage(agentId)).page;
          const pub = await publishChatPage(page.id);
          setChatPage({ id: page.id, published: true, instanceId: pub.instanceId });
        } catch (e) {
          setDeployState({ running: false, ok: false, msg: `Chat page publish failed: ${e instanceof Error ? e.message : String(e)}` });
        }
      }
      // Deploy is a meaningful checkpoint — snapshot it (no-op dedupe guards
      // against the immediately-preceding Save creating a duplicate).
      await createVersion(agentId, { snapshot: res.graph }).catch(() => {});
      await refreshVersions();
    } catch (e) {
      setDeployState({ running: false, ok: false, msg: `Deploy failed: ${e instanceof Error ? e.message : String(e)}` });
    }
    setTimeout(() => setDeployState(null), 6000);
  }, [agentId, rfNodes, rfEdges, agentList, deployedInstance, chatPage, hasWebChat, refreshVersions]);

  const handleExport = useCallback(() => {
    const graph = fromReactFlow(rfNodes as never, rfEdges as never);
    const payload = { name: agentList.find((a) => a.id === agentId)?.name ?? "flow", flowGraph: graph, exportedAt: new Date().toISOString() };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `flenq-flow-${(payload.name as string).replace(/\s+/g, "-")}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [rfNodes, rfEdges, agentList, agentId]);

  const handleImport = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result));
        const graph = (data.flowGraph ?? data) as { nodes?: unknown[]; edges?: unknown[] };
        if (graph?.nodes) setRfNodes(toReactFlowNodes(graph.nodes as never));
        if (graph?.edges) setRfEdges(toReactFlowEdges(graph.edges as never));
        setSaveState({ ok: true, msg: `Imported ${graph.nodes?.length ?? 0} blocks` });
        setTimeout(() => setSaveState(null), 3000);
      } catch (err) {
        setSaveState({ ok: false, msg: `Import failed: ${err instanceof Error ? err.message : String(err)}` });
        setTimeout(() => setSaveState(null), 3000);
      }
      if (fileInputRef.current) fileInputRef.current.value = "";
    };
    reader.readAsText(file);
  }, []);

  const handleSelectTemplate = useCallback(
    (template: Template) => {
      if (isFlowDirty) {
        pendingTemplateRef.current = template;
        setPendingNavigation("template");
        setShowDiscardModal(true);
        return;
      }
      setRfNodes(toReactFlowNodes(template.nodes as never));
      setRfEdges(template.edges as never);
      setSaveState({ ok: true, msg: `Loaded "${template.name}" template` });
      setTimeout(() => setSaveState(null), 3000);
      setIsFlowDirty(true);
    },
    [isFlowDirty],
  );

  const handleTestNode = useCallback(async (nodeId: string) => {
    const node = rfNodes.find((n) => n.id === nodeId) as unknown as { id: string; type?: string; data?: { config?: Record<string, unknown> } } | undefined;
    if (!node) return;
    const type = (node as { type?: string }).type ?? "unknown";
    const config = (node as { data?: { config?: Record<string, unknown> } }).data?.config ?? {};
    // light up running
    setRfNodesRaw((prev) => prev.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, execState: "running" } } : n)));
    setConsoleOpen(true);
    const started: JournalRecord = { id: Date.now(), instanceId: "test", nodeId, success: 0, error: null, outputJson: "{}", status: "running", startedAt: new Date().toISOString(), fromEdge: null, turn: 0, createdAt: new Date().toISOString() };
    setExecConsole((prev) => [...prev, started]);
    try {
      const res = await testNode({ type, config, nodeId });
      const success = res.ok;
      const outputJson = JSON.stringify(res.output ?? res.error ?? {});
      const journal: JournalRecord = { id: Date.now() + 1, instanceId: "test", nodeId, success: success ? 1 : 0, error: res.error ?? null, outputJson, status: success ? "success" : "error", startedAt: started.startedAt, fromEdge: null, turn: 0, createdAt: new Date().toISOString() };
      setExecConsole((prev) => [...prev.filter((j) => j.id !== started.id), journal]);
      setRfNodesRaw((prev) => prev.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, execState: success ? "success" : "error" } } : n)));
      if (success && res.output && typeof res.output === "object") {
        setLastOutputs((prev) => ({ ...prev, [nodeId]: res.output as Record<string, unknown> }));
        // Auto-populate declared outputs so the picker shows live fields immediately
        // for the next node — replaces curated, not merged.
        const keys = Object.keys(res.output as Record<string, unknown>).slice(0, 20);
        if (keys.length > 0) {
          setRfNodesRaw((prev) =>
            prev.map((n) => {
              if (n.id !== nodeId) return n;
              const cfg = (n.data?.config as Record<string, unknown>) ?? {};
              return { ...n, data: { ...n.data, config: { ...cfg, declaredOutputs: keys } } };
            }),
          );
        }
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const journal: JournalRecord = { id: Date.now() + 1, instanceId: "test", nodeId, success: 0, error: msg, outputJson: JSON.stringify({ error: msg }), status: "error", startedAt: started.startedAt, fromEdge: null, turn: 0, createdAt: new Date().toISOString() };
      setExecConsole((prev) => [...prev.filter((j) => j.id !== started.id), journal]);
      setRfNodesRaw((prev) => prev.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, execState: "error" } } : n)));
    }
  }, [rfNodes]);

  // Execution tracing — live SSE stream from the engine (via API proxy). Journal
  // events are applied one-by-one with pacing (~380ms) so fast flows still narrate
  // a sequence: node pulses → check, edge animates as the token travels along the
  // real path (fromEdge), run.started/run.finished bound the console.

  const applyExecJournal = useCallback((j: JournalRecord) => {
    if (j.nodeId === "run.started") {
      setExecConsole([]);
      setEdgeExec({});
      return;
    }
    if (j.nodeId === "run.finished") {
      try {
        const parsed = JSON.parse(j.outputJson) as { ok?: boolean; error?: string; failedNodeId?: string };
        if (parsed.ok === false) {
          const msg = parsed.error ?? `Node ${parsed.failedNodeId ?? "unknown"} failed`;
          setRunState((s) => (s ? { ...s, running: false, ok: false, msg } : { running: false, ok: false, msg }));
          // Also push a synthetic error entry so console shows it even if window scrolled
          const synthetic: JournalRecord = {
            id: j.id,
            instanceId: j.instanceId,
            nodeId: parsed.failedNodeId ?? "run",
            success: 0,
            error: msg,
            outputJson: j.outputJson,
            status: "error",
            startedAt: j.startedAt,
            fromEdge: null,
            turn: j.turn,
            createdAt: j.createdAt,
          };
          setExecConsole((prev) => [...prev, synthetic]);
          setConsoleOpen(true);
          return;
        }
      } catch {}
      setRunState((s) => (s ? { ...s, running: false, ok: true, msg: s.msg } : s));
      return;
    }
    // Node state: running → pulse, success/error → check/cross.
    setRfNodesRaw((prev) =>
      prev.map((n) => {
        if (n.id !== j.nodeId) return n;
        const cur = (n.data?.execState as string | undefined) ?? null;
        if (j.status === cur) return n;
        return { ...n, data: { ...n.data, execState: j.status } };
      }),
    );
    // Edge activation: the token just traveled this edge into the node.
    const fromEdge = j.fromEdge;
    if (fromEdge) {
      setEdgeExec((prev) => ({ ...prev, [fromEdge]: "active" }));
      // After the node completes, the edge settles to "done".
      if (j.status === "success" || j.status === "error") {
        setEdgeExec((prev) => ({ ...prev, [fromEdge]: "done" }));
      }
    }
    setExecConsole((prev) => [...prev, j]);
    // Surface node-level error immediately in banner — don't wait for run.finished idle timeout
    if (j.status === "error" && j.error) {
      setRunState((s) => (s ? { ...s, ok: false, msg: j.error! } : s));
      setConsoleOpen(true);
    }
    if (j.status === "success" && j.outputJson) {
      try {
        const out = JSON.parse(j.outputJson);
        if (out && typeof out === "object") setLastOutputs((prev) => ({ ...prev, [j.nodeId]: out as Record<string, unknown> }));
      } catch {}
    }
  }, []);

  const pumpExecQueue = useCallback(() => {
    const next = execQueue.current.shift();
    if (!next) {
      execTimer.current = null;
      return;
    }
    applyExecJournal(next);
    execTimer.current = window.setTimeout(pumpExecQueue, 380);
  }, [applyExecJournal]);

  // Live console facts: poll the current test instance every 5s while the
  // console is open — workflow status + the node/turn currently executing
  // (same in-flight journal rows that drive the canvas edge highlighting).
  useEffect(() => {
    if (!consoleOpen || !runInstanceId) {
      setRunLive(null);
      return;
    }
    let alive = true;
    const tick = () => {
      void Promise.all([
        getInstance(runInstanceId).catch(() => null),
        listRunningRuns().catch(() => []),
      ]).then(([inst, runningRows]) => {
        if (!alive) return;
        const row = (Array.isArray(runningRows) ? runningRows : []).find((r) => r.instanceId === runInstanceId);
        setRunLive({
          status: inst && "workflowStatus" in inst ? (inst.workflowStatus ?? null) : null,
          // Running rows carry the current node in failedNode (API mapping).
          currentNode: row?.failedNode ?? null,
          turn: row ? (row.turn ?? null) : null,
        });
      });
    };
    void tick();
    const iv = setInterval(tick, 5000);
    return () => {
      alive = false;
      clearInterval(iv);
    };
  }, [consoleOpen, runInstanceId]);

  // Flow-level instance count (for the console's "N instances" chip →
  // Instances tab filtered to this flow). One fetch per console session.
  useEffect(() => {
    if (!consoleOpen || !agentId) {
      setFlowInstanceCount(null);
      return;
    }
    let alive = true;
    listInstances()
      .then((rows) => {
        if (alive) setFlowInstanceCount((Array.isArray(rows) ? rows : []).filter((i) => i.agentId === agentId).length);
      })
      .catch(() => {
        if (alive) setFlowInstanceCount(null);
      });
    return () => {
      alive = false;
    };
  }, [consoleOpen, agentId]);

  useEffect(() => {
    if (!runInstanceId) return;
    let cancelled = false;
    const controller = new AbortController();
    setExecConsole([]);
    setEdgeExec({});
    setConsoleOpen(true);
    (async () => {
      try {
        await streamJournals(runInstanceId, (j) => {
          if (cancelled) return;
          execQueue.current.push(j);
          if (!execTimer.current) pumpExecQueue();
        }, 0, controller.signal);
      } catch {
        // Stream closed or failed — flush remaining queued events.
        if (!cancelled && execQueue.current.length > 0 && !execTimer.current) pumpExecQueue();
      } finally {
        if (!cancelled) {
          // Flush anything still queued, then settle the console.
          const flush = () => {
            if (execQueue.current.length > 0) {
              const j = execQueue.current.shift()!;
              applyExecJournal(j);
              execTimer.current = window.setTimeout(flush, 380);
            } else {
              execTimer.current = null;
              setRunState((s) => (s ? { ...s, running: false } : s));
            }
          };
          if (!execTimer.current) flush();
        }
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
      if (execTimer.current) clearTimeout(execTimer.current);
      execTimer.current = null;
      execQueue.current = [];
    };
  }, [runInstanceId, pumpExecQueue, applyExecJournal]);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 1023px)");
    const onChange = () => setIsSmallScreen(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  if (isSmallScreen) {
    return (
      <Theme theme={theme}>
        <div
          style={{
            minHeight: "100dvh",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "1.5rem",
            background: "var(--cds-background)",
          }}
        >
          <div style={{ textAlign: "center", maxWidth: 420 }}>
            <h1 style={{ fontSize: "1.6rem", fontWeight: 700, marginBottom: "0.75rem" }}>Continue on desktop</h1>
            <p style={{ color: "var(--cds-text-secondary)", lineHeight: 1.6, marginBottom: "1.5rem" }}>
              The Flenq canvas is built for a bigger screen. Open Flenq on your computer to build, edit and watch your flows.
            </p>
            <div style={{ display: "flex", gap: "0.75rem", justifyContent: "center", flexWrap: "wrap" }}>
              <Button onClick={() => navigate("/dashboard")}>Back to dashboard</Button>
              <Button kind="secondary" onClick={() => navigate("/")}>
                Back to home
              </Button>
            </div>
          </div>
        </div>
      </Theme>
    );
  }

  return (
    <TelegramStatusContext.Provider value={tgStatusValue}>
    <Theme theme={theme}>
      <div className={styles.editor}>
        <Header aria-label="Flenq">
          <SkipToContent />
          <HeaderGlobalAction
            aria-label={paletteCollapsed ? "Expand palette" : "Collapse palette"}
            tooltipAlignment="end"
            onClick={() => setPaletteCollapsed((v) => !v)}
            className={paletteCollapsed ? undefined : "palette-active"}
          >
            {paletteCollapsed ? <Apps size={20} /> : <Close size={20} />}
          </HeaderGlobalAction>
          <HeaderName href="/" prefix="">
            Flenq
          </HeaderName>
          <HeaderNavigation aria-label="Main">
            <HeaderMenuItem href="/dashboard">
              Flows
            </HeaderMenuItem>
            <HeaderMenuItem href="/editor" isCurrentPage>
              Editor
            </HeaderMenuItem>
            <HeaderMenuItem href="/settings">Settings</HeaderMenuItem>
            <HeaderMenuItem>
              <ComboBox
                id="flow-list-combobox"
                placeholder={agentList.length === 0 ? "No flows yet" : "Select or search flows..."}
                aria-label="Flows"
                items={agentList.length === 0 ? [{ id: "__empty", label: "No flows yet — create one with Save" }] : agentList.map((a) => ({ id: a.id, label: a.name }))}
                itemToString={(item: { id: string; label: string } | null) => item?.label ?? ""}
                itemToElement={(item: { id: string; label: string } | null) =>
                  item ? (
                    item.id === "__empty" ? (
                      <div style={{ color: "var(--cds-text-secondary)", fontSize: "0.875rem", fontStyle: "italic" }}>{item.label}</div>
                    ) : (
                      <span>{item.label}</span>
                    )
                  ) : null
                }
                onChange={({ selectedItem }) => {
                  if (selectedItem && selectedItem.id !== "__empty") handleLoadFlow(selectedItem.id);
                }}
                size="sm"
              />
            </HeaderMenuItem>
          </HeaderNavigation>
          <div style={{ flex: 1 }} />
          {editingFunctionId && (
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginRight: "1rem" }}>
              <span style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)" }}>
                Editing: {editingFunctionName}
                {isEditingDirty && " (unsaved)"}
              </span>
              <Dropdown
                id="edit-fn-kind"
                titleText=""
                label={editingFunctionKind === "callable" ? "Agent tool" : "Function"}
                items={[
                  { id: "custom_block", text: "Function" },
                  { id: "callable", text: "Agent tool" },
                ]}
                itemToString={(i) => (i ? i.text : "")}
                selectedItem={editingFunctionKind === "callable" ? { id: "callable", text: "Agent tool" } : { id: "custom_block", text: "Function" }}
                onChange={({ selectedItem }) => {
                  if (selectedItem?.id) setEditingFunctionKind(selectedItem.id as "custom_block" | "callable");
                }}
                size="sm"
              />
              <Button kind="ghost" size="sm" onClick={() => setShowFunctionInputsEditor(true)}>
                Inputs
              </Button>
              <Button kind="ghost" size="sm" renderIcon={ArrowLeft} onClick={handleBackToMain}>
                Back
              </Button>
            </div>
          )}
          {agentId && !editing && (
            <div style={{ display: "flex", alignItems: "center", gap: "0.25rem", marginRight: "1rem" }}>
              <span style={{ fontSize: "0.875rem", color: "var(--cds-text-primary)", fontWeight: 500 }}>
                {headerName ?? agentList.find((a) => a.id === agentId)?.name ?? "Flow"}
              </span>
              <Button
                kind="ghost"
                size="sm"
                renderIcon={Edit}
                iconDescription="Rename flow"
                tooltipPosition="bottom"
                hasIconOnly
                onClick={() => {
                  const name = headerName ?? agentList.find((a) => a.id === agentId)?.name ?? "Flow";
                  setRenameTarget({ id: agentId, type: "flow" });
                  setRenameName(name);
                  setShowRenameModal(true);
                }}
              />
              <Button
                kind="danger--ghost"
                size="sm"
                renderIcon={TrashCan}
                iconDescription="Delete flow"
                tooltipPosition="bottom"
                hasIconOnly
                onClick={() => setShowDeleteFlowModal(true)}
              />
            </div>
          )}
          <div style={{ display: "flex", gap: "0.25rem", alignItems: "center", paddingRight: "1rem" }}>
            <Button kind="ghost" size="sm" renderIcon={Undo} disabled={!canUndo} iconDescription="Undo (Ctrl+Z)" tooltipPosition="bottom" hasIconOnly onClick={undo} />
            <Button kind="ghost" size="sm" renderIcon={Redo} disabled={!canRedo} iconDescription="Redo (Ctrl+Shift+Z)" tooltipPosition="bottom" hasIconOnly onClick={redo} />
            <Button kind="ghost" size="sm" renderIcon={GroupObjects} disabled={!canGroup} iconDescription="Group into block" tooltipPosition="bottom" hasIconOnly onClick={() => setShowGroupModal(true)} />
            <Button kind="tertiary" size="sm" renderIcon={PlayFilled} onClick={handleRun} disabled={editing || rfNodes.length === 0}>
              {runState?.running ? "Running…" : "Run"}
            </Button>
            <Button
              kind={deployedInstance ? "danger--tertiary" : "primary"}
              size="sm"
              renderIcon={deployedInstance ? StopOutline : Rocket}
              onClick={handleDeploy}
              disabled={editing || rfNodes.length === 0}
            >
              {deployState?.running
                ? (deployedInstance ? "Stopping…" : "Deploying…")
                : (deployedInstance ? "Stop" : "Deploy")}
            </Button>
            {deployedInstance ? (
              <Tag type="green" size="sm">
                ● Live
              </Tag>
            ) : (
              <Tag type="gray" size="sm">
                Offline
              </Tag>
            )}
            {/* Flow-audit strip — counts by severity; click for the findings
                list (docs/flow-audit-v1.md). Each row jumps to the block. */}
            {(auditErrorCount > 0 || auditWarningCount > 0) && (
              <div style={{ position: "relative", display: "inline-flex" }}>
                <Button
                  kind="ghost"
                  size="sm"
                  onClick={() => setAuditPanelOpen((o) => !o)}
                  style={{
                    display: "flex",
                    gap: "0.35rem",
                    color: auditErrorCount > 0 ? "#da1e28" : "#8e6a00",
                    fontWeight: 600,
                  }}
                >
                  <span>
                    {auditErrorCount > 0 ? `${auditErrorCount} ${auditErrorCount === 1 ? "error" : "errors"}` : `${auditWarningCount} ${auditWarningCount === 1 ? "warning" : "warnings"}`}
                    {auditErrorCount > 0 && auditWarningCount > 0 ? ` · ${auditWarningCount} warn` : ""}
                  </span>
                </Button>
                {auditPanelOpen && (
                  <div
                    style={{
                      position: "absolute",
                      top: "100%",
                      right: 0,
                      marginTop: 4,
                      zIndex: 40,
                      width: 360,
                      maxHeight: 340,
                      overflowY: "auto",
                      background: "var(--cds-layer-02)",
                      border: "1px solid var(--cds-border-strong-01)",
                      borderRadius: 6,
                      boxShadow: "0 6px 20px rgba(0,0,0,0.25)",
                      padding: "0.5rem",
                    }}
                  >
                    {auditFindings.map((f, i) => {
                      const targetId =
                        f.nodeId ?? (f.edgeId ? (rfEdges.find((e) => e.id === f.edgeId)?.target ?? null) : null);
                      return (
                        <button
                          key={`${f.code}-${f.nodeId ?? f.edgeId ?? i}-${i}`}
                          onClick={() => {
                            if (targetId) {
                              setSelectedId(targetId);
                              setInspectorCollapsed(false);
                              setFocusRequest({ nodeId: targetId, nonce: Date.now() });
                            }
                            setAuditPanelOpen(false);
                          }}
                          style={{
                            display: "block",
                            width: "100%",
                            textAlign: "left",
                            background: "none",
                            border: "none",
                            borderBottom: i > 0 ? "1px solid var(--cds-border-subtle-01)" : "none",
                            padding: "0.4rem 0.35rem",
                            cursor: targetId ? "pointer" : "default",
                            fontSize: "0.72rem",
                            lineHeight: 1.35,
                            color: f.level === "error" ? "#da1e28" : "#8e6a00",
                          }}
                        >
                          {f.level === "error" ? "✕" : "⚠"} {f.message}
                          {f.fix && (
                            <span style={{ display: "block", marginTop: 2, color: "var(--cds-text-secondary)" }}>
                              {f.fix}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
            {agentId && !editing && (
              <div style={{ position: "relative", display: "inline-flex" }} ref={versionsRef}>
                <Button
                  kind="ghost"
                  size="sm"
                  renderIcon={History}
                  iconDescription="Flow history"
                  tooltipPosition="bottom"
                  hasIconOnly
                  onClick={() => setVersionsOpen((o) => !o)}
                />
                {versionsOpen && (
                  <div className={styles.versionPanel}>
                    <div className={styles.versionPanelHeader}>
                      <span>Flow history</span>
                      <Button kind="ghost" size="sm" renderIcon={Add} hasIconOnly iconDescription="Save snapshot now" tooltipPosition="left" onClick={handleSaveCurrentVersion} />
                    </div>
                    {versions.length === 0 ? (
                      <div className={styles.versionEmpty}>
                        No saved versions yet. Snapshots are created automatically when you Save or Deploy.
                      </div>
                    ) : (
                      <ul className={styles.versionList}>
                        {versions.map((v) => (
                          <li key={v.id} className={styles.versionItem}>
                            <button type="button" className={styles.versionItemMain} onClick={() => handleRestoreVersion(v.id)} title="Restore this version">
                              <span className={styles.versionSummary}>{v.summary || "Version"}</span>
                              <span className={styles.versionMeta}>
                                {new Date(v.createdAt).toLocaleString()}
                                {v.pinned ? " · pinned" : ""}
                              </span>
                            </button>
                            <div className={styles.versionActions}>
                              <IconButton label="Restore" size="sm" kind="ghost" onClick={() => handleRestoreVersion(v.id)}>
                                <Reset />
                              </IconButton>
                              <IconButton
                                label={v.pinned ? "Unpin (allows auto-prune)" : "Pin (keep forever)"}
                                size="sm"
                                kind="ghost"
                                onClick={() => handleTogglePinVersion(v.id, v.pinned)}
                              >
                                <Pin />
                              </IconButton>
                              <IconButton label="Download JSON" size="sm" kind="ghost" onClick={() => handleDownloadVersion(v.id)}>
                                <Download />
                              </IconButton>
                              <IconButton label="Delete" size="sm" kind="ghost" onClick={() => handleDeleteVersion(v.id)}>
                                <TrashCan />
                              </IconButton>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className={styles.versionPanelFoot}>Keep last 30 versions · pinned versions are kept forever</div>
                  </div>
                )}
              </div>
            )}
            {execConsole.length > 0 && (
              <Button kind="ghost" size="sm" renderIcon={Restart} iconDescription="Reset execution trace" tooltipPosition="bottom" hasIconOnly onClick={resetExecution} />
            )}
            <Button kind="ghost" size="sm" renderIcon={Download} iconDescription="Export flow" tooltipPosition="bottom" hasIconOnly onClick={handleExport} disabled={rfNodes.length === 0} />
            <Button kind="ghost" size="sm" renderIcon={Upload} iconDescription="Import flow" tooltipPosition="bottom" hasIconOnly onClick={() => fileInputRef.current?.click()} />
            <FlowTemplates isFlowDirty={isFlowDirty} onSelect={handleSelectTemplate} disabled={editing} />
            <Button kind="ghost" size="sm" renderIcon={Play} onClick={handleValidate}>
              Validate
            </Button>
            <Button kind="ghost" size="sm" renderIcon={Add} onClick={handleNewFlow} disabled={editing}>
              New
            </Button>
            {!editing && (
              <Button kind="ghost" size="sm" renderIcon={Flow} onClick={() => setShowSaveModal(true)} disabled={rfNodes.length === 0}>
                Create Function
              </Button>
            )}
            <Button size="sm" renderIcon={Save} onClick={editing ? handleSaveFunction : handleSave} disabled={editing && !isEditingDirty}>
              {editing ? "Save Function" : "Save"}
            </Button>
          </div>
          <HeaderGlobalBar>
            <HeaderThemeToggle theme={theme} onToggle={toggleTheme} />
            <ProfileMenu />
          </HeaderGlobalBar>
        </Header>
        <input ref={fileInputRef} type="file" accept=".json" style={{ display: "none" }} onChange={handleImport} />

        {/* Content wrapper offset by fixed header (3rem) — toast overlay */}
        <div className={styles.content}>
          {/* Overlay toast — does NOT push editor, fixes gaping */}
          {validation && (
            <div className={styles.toast}>
              <ToastNotification
                kind={validation.ok ? "success" : "error"}
                title={validation.ok ? "Graph valid" : "Validation failed"}
                subtitle={validation.error ?? (validation.ok ? "Ready to save" : "")}
                timeout={3000}
                onCloseButtonClick={() => setValidation(null)}
                lowContrast
              />
            </div>
          )}
          {saveState && (
            <div className={styles.toast}>
              <ToastNotification
                kind={saveState.ok ? "success" : "error"}
                title={saveState.ok ? "Flow" : "Save error"}
                subtitle={saveState.msg}
                timeout={3000}
                onCloseButtonClick={() => setSaveState(null)}
                lowContrast
              />
            </div>
          )}
          {runState && !runState.running && (
            <div className={styles.toast}>
              <ToastNotification
                kind={runState.ok ? "success" : "error"}
                title={runState.ok ? "Instance running" : "Run failed"}
                subtitle={runState.ok && runState.instanceId ? `${runState.msg} (${runState.instanceId})` : runState.msg}
                timeout={5000}
                onCloseButtonClick={() => setRunState(null)}
                lowContrast
              />
            </div>
          )}
          {deployState && !deployState.running && (
            <div className={styles.toast}>
              <ToastNotification
                kind={deployState.ok ? "success" : "error"}
                title={deployState.ok ? "Deployed" : "Deploy failed"}
                subtitle={deployState.ok && deployState.instanceId ? `${deployState.msg} (${deployState.instanceId})` : deployState.msg}
                timeout={5000}
                onCloseButtonClick={() => setDeployState(null)}
                lowContrast
              />
            </div>
          )}

          <div className={styles.main}>
            <BlockPalette onAdd={handleAddBlock} collapsed={paletteCollapsed} refreshKey={functionsRefreshKey} onToggle={() => setPaletteCollapsed((v) => !v)} />

            <FlowCanvas
              nodes={rfNodes}
              edges={rfEdges}
              edgeExec={edgeExec}
              auditByNode={auditByNode}
              auditByEdge={auditByEdge}
              onNodesChange={setRfNodes}
              onEdgesChange={setRfEdges}
              onSelectionChange={setSelectedId}
              onNodeDoubleClick={(id) => { setInspectorLocked(false); setSelectedId(id); }}
              onAdd={handleAddBlock}
              onTestNode={handleTestNode}
              focusRequest={focusRequest}
            />

            <InspectorShell
              collapsed={inspectorCollapsed}
              locked={inspectorLocked}
              tab={inspectorTab}
              node={selectedNode}
              findings={selectedId ? (auditByNode[selectedId] ?? []) : []}
              bindSources={bindSources}
              functionsRefreshKey={functionsRefreshKey}
              lastOutput={selectedId ? lastOutputs[selectedId] : undefined}
              hasWebChat={hasWebChat}
              chatSessionId={chatSessionId}
              chatInstanceId={runInstanceId}
              chatRunError={chatRunError}
              livePageUrl={chatPageUrl}
              onCollapse={() => setInspectorCollapsed(true)}
              onExpand={() => setInspectorCollapsed(false)}
              onToggleLock={() => setInspectorLocked((v) => !v)}
              onTabChange={setInspectorTab}
              onTest={handleTestNode}
              onEditFunction={handleEditFunction}
              onDeleteFunction={handleDeleteFunction}
              onRefreshScripts={() => setFunctionsRefreshKey((k) => k + 1)}
              telegram={tgStatusValue}
              onConnectTelegram={() => {
                setTgError(null);
                setTgConnectOpen(true);
              }}
              onChange={(patch) => {
                if (!selectedId) return;
                setRfNodes((prev) =>
                  prev.map((n) => {
                    if (n.id !== selectedId) return n;
                    const config = patch.config
                      ? { ...(n.data?.config as Record<string, unknown>), ...patch.config }
                      : (n.data?.config as Record<string, unknown>);
                    const schema =
                      n.type === "switch" && config && typeof config.cases === "object" && config.cases !== null
                        ? (config.cases as { default?: string; cases?: Array<{ name?: string }> })
                        : undefined;
                    return {
                      ...n,
                      data: {
                        ...n.data,
                        ...(patch.name !== undefined ? { label: patch.name } : {}),
                        ...(patch.config ? { config } : {}),
                        ...(schema
                          ? {
                              cases: Array.isArray(schema.cases) ? schema.cases : [],
                              default: schema.default ?? "default",
                            }
                          : {}),
                      },
                    };
                  }),
                );
              }}
              onDelete={() => {
                if (!selectedId) return;
                setRfNodes((prev) => prev.filter((n) => n.id !== selectedId));
                setRfEdges((prev) => prev.filter((e) => e.source !== selectedId && e.target !== selectedId));
                setSelectedId(null);
              }}
              onImportNode={(imported) => {
                if (!selectedId) return;
                setRfNodes((prev) =>
                  prev.map((n) =>
                    n.id === selectedId
                      ? { ...n, type: imported.type, data: { ...n.data, label: imported.name, config: imported.config } }
                      : n,
                  ),
                );
              }}
            />
            <LiveViewOverlay sessionId={chatSessionId} visible={!!hasWebChat} />
          </div>

          {consoleOpen && (
            <div style={{ borderTop: "1px solid var(--cds-border-subtle-01)", background: "var(--cds-layer-02)", flexShrink: 0, display: "flex", flexDirection: "column", maxHeight: "240px", overflow: "hidden" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", padding: "0.35rem 1rem", borderBottom: "1px solid var(--cds-border-subtle-01)", flexWrap: "wrap" }}>
                <span style={{ fontSize: "0.75rem", fontWeight: 600, color: "var(--cds-text-primary)", fontFamily: "Geist" }}>Run Console</span>
                <span style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)" }}>
                  {execConsole.length} steps
                  {execConsole.filter((j) => j.status === "success").length > 0 ? ` · ${execConsole.filter((j) => j.status === "success").length} ok` : ""}
                  {execConsole.filter((j) => j.status === "error").length > 0 ? ` · ${execConsole.filter((j) => j.status === "error").length} failed` : ""}
                </span>
                {runInstanceId && (
                  <span style={{ fontSize: "0.7rem", fontFamily: "monospace", color: "var(--cds-text-secondary)" }} title={runInstanceId}>
                    · {runInstanceId.length > 22 ? `${runInstanceId.slice(0, 20)}…` : runInstanceId}
                  </span>
                )}
                {runLive?.status && (
                  <span style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)" }}>
                    · {RUN_STATUS_LABEL[runLive.status] ?? runLive.status}
                    {runLive.currentNode ? ` · ${runLive.currentNode}` : ""}
                    {runLive.turn != null ? ` · turn ${runLive.turn}` : ""}
                  </span>
                )}
                {agentId && flowInstanceCount != null && flowInstanceCount > 0 && (
                  <a
                    href={`/instances?flow=${encodeURIComponent(agentId)}`}
                    target="_blank"
                    rel="noreferrer"
                    style={{ fontSize: "0.7rem", color: "var(--cds-link)", textDecoration: "none" }}
                  >
                    {flowInstanceCount} instance{flowInstanceCount === 1 ? "" : "s"} ↗
                  </a>
                )}
                <div style={{ flex: 1 }} />
                {runInstanceId && (
                  <a
                    href={`/dashboard/runs?instance=${encodeURIComponent(runInstanceId)}`}
                    target="_blank"
                    rel="noreferrer"
                    style={{ fontSize: "0.7rem", color: "var(--cds-link)", textDecoration: "none", fontWeight: 600 }}
                  >
                    Open run ↗
                  </a>
                )}
                <button type="button" onClick={() => setConsoleOpen(false)} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--cds-text-secondary)", fontSize: "0.75rem" }}>Close</button>
              </div>
              <div style={{ overflowY: "auto", padding: "0.25rem 0" }}>
                {execConsole.length === 0 && (
                  <div style={{ padding: "0.75rem 1rem", fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>Waiting for execution events…</div>
                )}
                {execConsole.map((j, i) => {
                  const isExpanded = expandedId === j.id;
                  let pretty = j.outputJson;
                  try {
                    const parsed = JSON.parse(j.outputJson);
                    pretty = JSON.stringify(parsed, null, 2);
                  } catch {}
                  return (
                    <div key={`${j.id}-${i}`} style={{ borderBottom: "1px solid var(--cds-border-subtle-01)" }}>
                      <div
                        style={{ display: "flex", gap: "0.5rem", alignItems: "flex-start", padding: "0.3rem 1rem", cursor: "pointer" }}
                        onClick={() => {
                          setSelectedId(j.nodeId);
                          setExpandedId(isExpanded ? null : j.id);
                        }}
                      >
                        <span style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)", width: 42, flexShrink: 0, paddingTop: "0.15rem" }}>
                          {j.status === "running" ? "⏳" : j.status === "success" ? "✓" : "✕"}
                        </span>
                        <span style={{ fontSize: "0.75rem", fontFamily: "Geist", fontWeight: 600, minWidth: 110, flexShrink: 0 }}>{j.nodeId}</span>
                        <span style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", minWidth: 46, flexShrink: 0 }}>T{j.turn}</span>
                        {j.error ? (
                          <span style={{ fontSize: "0.7rem", color: "var(--cds-support-error)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{j.error}</span>
                        ) : (
                          <span style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{j.outputJson.slice(0, 80)}</span>
                        )}
                      </div>
                      {isExpanded && (
                        <div style={{ padding: "0 1rem 0.5rem 3.2rem" }}>
                          {j.error ? (
                            <CodeSnippet type="multi" feedback="Copied to clipboard">{j.error}</CodeSnippet>
                          ) : (
                            <CodeSnippet type="multi" feedback="Copied to clipboard">{pretty}</CodeSnippet>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div style={{ borderTop: "1px solid var(--cds-border-subtle-01)", padding: "0.5rem 1rem", fontSize: "0.75rem", color: "var(--cds-text-secondary)", background: "var(--cds-layer-01)", flexShrink: 0, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span>
              {rfNodes.length} nodes • {rfEdges.length} edges • {validation?.ok ? "Valid ✓" : "Draft"}
            </span>
            <span style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <button
                type="button"
                onClick={() => setConsoleOpen((v) => !v)}
                title={consoleOpen ? "Hide run console" : "Show run console"}
                aria-label="Run console"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.3rem",
                  background: "none",
                  border: `1px solid ${consoleOpen ? "var(--cds-border-strong-01)" : "var(--cds-border-subtle-01)"}`,
                  borderRadius: 4,
                  padding: "0.15rem 0.45rem",
                  cursor: "pointer",
                  color: consoleOpen ? "var(--cds-text-primary)" : "var(--cds-text-secondary)",
                  fontSize: "0.7rem",
                }}
              >
                <Terminal size={16} />
                {execConsole.length > 0 ? execConsole.length : ""}
              </button>
              <span style={{ opacity: 0.6 }}>Flenq Flow</span>
            </span>
          </div>
        </div>
      </div>
      <Modal
        open={showSaveModal}
        size="sm"
        onRequestClose={() => { setShowSaveModal(false); setFunctionName(""); setCreateFunctionKind("custom_block"); setCreateFunctionInputs({ inputSource: "passthrough" }); setCreateFunctionOutputs({ mode: "all", values: [] }); }}
        onRequestSubmit={handleSaveAsFunction}
        modalHeading="Create Function"
        primaryButtonText="Save"
        secondaryButtonText="Cancel"
        primaryButtonDisabled={!functionName.trim()}
      >
        <Stack gap={4}>
          <TextInput
            id="function-name"
            labelText="Function name"
            placeholder="My custom function"
            value={functionName}
            onChange={(e) => setFunctionName((e.target as HTMLInputElement).value)}
            size="sm"
          />
          <div>
            <p style={{ fontSize: "0.7rem", fontWeight: 600, margin: "0 0 0.3rem" }}>Use as</p>
            <div style={{ display: "flex", gap: "0.4rem" }}>
              {(["custom_block", "callable"] as const).map((k) => {
                const active = createFunctionKind === k;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setCreateFunctionKind(k)}
                    style={{
                      flex: 1,
                      fontSize: "0.7rem",
                      padding: "4px 8px",
                      borderRadius: 4,
                      border: active ? "1px solid var(--cds-focus)" : "1px solid var(--cds-border-subtle-01)",
                      background: active ? "var(--cds-layer-02)" : "transparent",
                      color: "var(--cds-text-primary)",
                      cursor: "pointer",
                    }}
                  >
                    {k === "callable" ? "Agent tool" : "Function"}
                  </button>
                );
              })}
            </div>
            <p className="cds--label-description" style={{ marginTop: "0.3rem" }}>
              {createFunctionKind === "callable"
                ? "The AI Agent can call this by name as a tool."
                : "Appears in the Functions list as a block you wire into a flow."}
            </p>
          </div>
          <Dropdown
            id="create-fn-input-source"
            titleText="Input data mode"
            label={createFunctionInputs.inputSource === "workflowInputs" ? "Define using fields below" : createFunctionInputs.inputSource === "jsonExample" ? "Define using JSON example" : "Accept all data"}
            items={[
              { id: "workflowInputs", text: "Define using fields below" },
              { id: "jsonExample", text: "Define using JSON example" },
              { id: "passthrough", text: "Accept all data" },
            ]}
            itemToString={(i) => (i ? i.text : "")}
            selectedItem={
              createFunctionInputs.inputSource === "workflowInputs" ? { id: "workflowInputs", text: "Define using fields below" } :
                createFunctionInputs.inputSource === "jsonExample" ? { id: "jsonExample", text: "Define using JSON example" } :
                  { id: "passthrough", text: "Accept all data" }
            }
            onChange={({ selectedItem }) => {
              if (!selectedItem) return;
              if (selectedItem.id === "workflowInputs") {
                const cur = createFunctionInputs.inputSource === "workflowInputs" ? createFunctionInputs.workflowInputs.values : [];
                setCreateFunctionInputs({ inputSource: "workflowInputs", workflowInputs: { values: cur as never } });
              } else if (selectedItem.id === "jsonExample") {
                setCreateFunctionInputs({ inputSource: "jsonExample", jsonExample: '{\n  "aField": "a string",\n  "aNumber": 123\n}' });
              } else setCreateFunctionInputs({ inputSource: "passthrough" });
            }}
            size="sm"
          />
          {createFunctionInputs.inputSource === "workflowInputs" && (
            <>
              <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>Typed fields the caller will map. Inside the function read via <code>{"{{globals._input.name}}"}</code>.</p>
              <Stack gap={3}>
                {(createFunctionInputs.workflowInputs.values.length === 0) && <p style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>No fields yet — add one below.</p>}
                {createFunctionInputs.workflowInputs.values.map((f, i) => (
                  <div key={i} style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
                    <TextInput id={`create-fn-field-name-${i}`} labelText="" placeholder="field name" value={f.name} onChange={(e) => {
                      const nxt = [...createFunctionInputs.workflowInputs.values];
                      nxt[i] = { ...nxt[i], name: (e.target as HTMLInputElement).value };
                      setCreateFunctionInputs({ inputSource: "workflowInputs", workflowInputs: { values: nxt as never } });
                    }} size="sm" />
                    <Dropdown id={`create-fn-field-type-${i}`} titleText="" label={f.type} items={TYPE_OPTIONS.map((o) => ({ id: o.value, text: o.name }))} itemToString={(it) => (it ? it.text : "")} selectedItem={{ id: f.type, text: TYPE_OPTIONS.find((o) => o.value === f.type)?.name ?? f.type }} onChange={({ selectedItem }) => {
                      if (!selectedItem) return;
                      const nxt = [...createFunctionInputs.workflowInputs.values];
                      nxt[i] = { ...nxt[i], type: selectedItem.id };
                      setCreateFunctionInputs({ inputSource: "workflowInputs", workflowInputs: { values: nxt as never } });
                    }} size="sm" />
                    <IconButton kind="ghost" label="Remove field" onClick={() => {
                      const nxt = createFunctionInputs.workflowInputs.values.filter((_, j) => j !== i);
                      setCreateFunctionInputs({ inputSource: "workflowInputs", workflowInputs: { values: nxt as never } });
                    }}><TrashCan /></IconButton>
                  </div>
                ))}
              </Stack>
              <Button kind="ghost" size="sm" renderIcon={Add} onClick={() => setCreateFunctionInputs({ inputSource: "workflowInputs", workflowInputs: { values: [...createFunctionInputs.workflowInputs.values, { name: "", type: "string" } as never] } })}>Add field</Button>
            </>
          )}
          {createFunctionInputs.inputSource === "jsonExample" && (
            <>
              <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>Provide an example object; types are inferred. Use <code>null</code> for any type.</p>
              <TextArea id="create-fn-json-example" labelText="JSON Example" value={(createFunctionInputs as { jsonExample: string }).jsonExample} onChange={(e) => setCreateFunctionInputs({ inputSource: "jsonExample", jsonExample: (e.target as HTMLTextAreaElement).value })} rows={4} />
              {(() => { try { JSON.parse((createFunctionInputs as { jsonExample: string }).jsonExample); return null; } catch (err) { return <InlineNotification kind="error" title="Invalid JSON" subtitle={(err as Error).message} hideCloseButton lowContrast />; } })()}
              {getDeclaredFields(createFunctionInputs).length > 0 && <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>Inferred: {getDeclaredFields(createFunctionInputs).map((f) => `${f.name}:${f.type}`).join(", ")}</p>}
            </>
          )}
          {createFunctionInputs.inputSource === "passthrough" && <InlineNotification kind="info" title="Accept all data" subtitle="Whatever flows into the Function block is passed through automatically. No fields to map — add a schema for auto-populated, selective inputs." hideCloseButton lowContrast />}
          <div style={{ borderTop: "1px solid var(--cds-border-subtle-01)", paddingTop: "0.75rem" }}>
            <Dropdown
              id="create-fn-output-mode"
              titleText="Outputs"
              label={createFunctionOutputs.mode === "all" ? "All nodes (auto-fill after Test)" : "Manual (declare nodes)"}
              items={[{ id: "all", text: "All nodes (auto-fill after Test)" }, { id: "manual", text: "Manual (declare nodes)" }]}
              itemToString={(i) => (i ? i.text : "")}
              selectedItem={createFunctionOutputs.mode === "all" ? { id: "all", text: "All nodes (auto-fill after Test)" } : { id: "manual", text: "Manual (declare nodes)" }}
              onChange={({ selectedItem }) => {
                if (!selectedItem) return;
                if (selectedItem.id === "all") setCreateFunctionOutputs({ mode: "all", values: [] });
                else setCreateFunctionOutputs({ mode: "manual", values: createFunctionOutputs.values.length ? createFunctionOutputs.values : [] });
              }}
              size="sm"
            />
            {createFunctionOutputs.mode === "all" ? (
              <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: "0.35rem 0 0" }}>Every node output is available downstream under the Function block id. After Test/Run open the inspector to see live fields and pick them declaratively.</p>
            ) : (
              <div style={{ marginTop: "0.5rem", display: "flex", flexDirection: "column", gap: "0.4rem" }}>
                <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)", margin: 0 }}>Declare node ids whose outputs to expose. <strong>Test</strong> auto-fills from live run; inspector shows each with → value preview.</p>
                {createFunctionOutputs.values.length === 0 && <p style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>No outputs declared — add one or auto-fill.</p>}
                {createFunctionOutputs.values.map((v, i) => (
                  <div key={i} style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
                    <TextInput id={`create-fn-output-${i}`} labelText="" placeholder="node id e.g. n_http" value={v} onChange={(e) => {
                      const next = [...createFunctionOutputs.values];
                      next[i] = (e.target as HTMLInputElement).value;
                      setCreateFunctionOutputs({ mode: "manual", values: next });
                    }} size="sm" />
                    <IconButton kind="ghost" label="Remove output" onClick={() => setCreateFunctionOutputs({ mode: "manual", values: createFunctionOutputs.values.filter((_, j) => j !== i) })}><TrashCan /></IconButton>
                  </div>
                ))}
                <div style={{ display: "flex", gap: "0.4rem" }}>
                  <Button kind="ghost" size="sm" renderIcon={Add} onClick={() => setCreateFunctionOutputs({ mode: "manual", values: [...createFunctionOutputs.values, ""] })}>Add output</Button>
                  <Button kind="ghost" size="sm" onClick={() => {
                    // Auto-fill from current graph nodes (or lastOutputs keys if a run happened)
                    const graphIds = rfNodes.map((n) => n.id).filter(Boolean);
                    const liveKeys = Object.keys(lastOutputs);
                    const ids = liveKeys.length ? liveKeys : graphIds;
                    const uniq = Array.from(new Set(ids)).slice(0, 20);
                    if (uniq.length) setCreateFunctionOutputs({ mode: "manual", values: uniq });
                  }}>Auto-fill from graph</Button>
                </div>
              </div>
            )}
          </div>
        </Stack>
      </Modal>

      <Modal
        open={showGroupModal}
        size="sm"
        onRequestClose={() => { setShowGroupModal(false); setGroupName(""); }}
        onRequestSubmit={handleGroupIntoBlock}
        modalHeading="Group into block"
        primaryButtonText="Create"
        secondaryButtonText="Cancel"
        primaryButtonDisabled={!groupName.trim()}
      >
        <TextInput
          id="group-name"
          labelText="Block name"
          placeholder="My grouped block"
          value={groupName}
          onChange={(e) => setGroupName((e.target as HTMLInputElement).value)}
          size="sm"
        />
      </Modal>

      <Modal
        open={showDiscardModal}
        size="sm"
        onRequestClose={() => { setShowDiscardModal(false); setPendingNavigation(null); setPendingLoadId(null); }}
        onSecondarySubmit={() => { handleDiscardConfirm(); }}
        onRequestSubmit={handleDiscardSaveConfirm}
        modalHeading="Unsaved changes"
        primaryButtonText="Save & exit"
        secondaryButtonText="Discard"
      >
        <p style={{ marginBottom: "1rem" }}>
          You have unsaved changes in <strong>{editing ? editingFunctionName : "Flow"}</strong>.
        </p>
      </Modal>

      <Modal
        open={showSaveFlowModal}
        size="sm"
        onRequestClose={() => { setShowSaveFlowModal(false); setFlowName(""); setPendingTg(null); }}
        onRequestSubmit={handleSaveNewFlow}
        modalHeading="Save flow"
        primaryButtonText="Save"
        secondaryButtonText="Cancel"
        primaryButtonDisabled={!flowName.trim()}
      >
        <TextInput
          id="flow-name"
          labelText="Flow name"
          placeholder="My flow"
          value={flowName}
          onChange={(e) => setFlowName((e.target as HTMLInputElement).value)}
          size="sm"
        />
      </Modal>

      <Modal
        open={showRenameModal}
        size="sm"
        onRequestClose={() => { setShowRenameModal(false); setRenameName(""); setRenameTarget(null); }}
        onRequestSubmit={handleRename}
        modalHeading={`Rename ${renameTarget?.type === "flow" ? "flow" : "function"}`}
        primaryButtonText="Rename"
        secondaryButtonText="Cancel"
        primaryButtonDisabled={!renameName.trim()}
      >
        <TextInput
          id="rename-name"
          labelText="Name"
          value={renameName}
          onChange={(e) => setRenameName((e.target as HTMLInputElement).value)}
          size="sm"
        />
      </Modal>
      <Modal
        open={showDeleteFlowModal}
        size="sm"
        onRequestClose={() => setShowDeleteFlowModal(false)}
        onRequestSubmit={() => { handleDeleteFlow(agentId ?? ""); setShowDeleteFlowModal(false); }}
        modalHeading="Delete flow"
        primaryButtonText="Delete"
        secondaryButtonText="Cancel"
        danger
      >
        <p>Are you sure you want to delete this flow? This action cannot be undone.</p>
      </Modal>

      <FunctionSchemaEditor
        open={showFunctionInputsEditor}
        schema={editingFunctionInputs}
        onChange={setEditingFunctionInputs}
        onSave={() => setShowFunctionInputsEditor(false)}
        onClose={() => setShowFunctionInputsEditor(false)}
      />

      <Modal
        open={tgConnectOpen}
        size="sm"
        onRequestClose={() => {
          if (tgBusy) return;
          setTgConnectOpen(false);
          setTgError(null);
        }}
        onRequestSubmit={() => {
          if (tgBusy) return;
          setTgConnectOpen(false);
          setTgError(null);
        }}
        modalHeading="Connect Telegram bot"
        primaryButtonText={tgBusy ? "Working…" : "Close"}
      >
        <Stack gap={4}>
          {!agentId && (
            <InlineNotification
              kind="info"
              title="Flow not saved yet"
              subtitle="Connect actions will ask you to save the flow first, then finish automatically."
              hideCloseButton
              lowContrast
            />
          )}
          {tgError && (
            <InlineNotification kind="error" title="Connect failed" subtitle={tgError} hideCloseButton lowContrast />
          )}
          {tgForFlow ? (
            <p style={{ fontSize: "0.8125rem", color: "var(--cds-support-success)", fontWeight: 600 }}>
              Connected as @{tgForFlow.bot?.username ?? "bot"} ✓
            </p>
          ) : (
            <>
              <div>
                <p style={{ fontSize: "0.8125rem", fontWeight: 600, marginBottom: "0.5rem" }}>Your bots</p>
                {tgUnlinkedBots.length === 0 ? (
                  <p style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>No unlinked bots — create one below.</p>
                ) : (
                  <>
                    <Dropdown
                      id="tg-pick-bot"
                      titleText=""
                      label="Select a bot"
                      size="sm"
                      items={tgUnlinkedBots}
                      itemToString={(b) => (b ? (b.bot?.username ? `@${b.bot.username} — ${b.name}` : b.name) : "")}
                      selectedItem={tgUnlinkedBots.find((b) => b.id === tgPickId) ?? tgUnlinkedBots[0]}
                      onChange={({ selectedItem }) => setTgPickId(selectedItem?.id ?? null)}
                    />
                    <Button
                      size="sm"
                      disabled={tgBusy || tgUnlinkedBots.length === 0}
                      onClick={() => void tgConnectExisting(tgPickId ?? tgUnlinkedBots[0]?.id)}
                      style={{ marginTop: "0.5rem" }}
                    >
                      Connect selected bot
                    </Button>
                  </>
                )}
              </div>
              <div style={{ borderTop: "1px solid var(--cds-border-subtle-01)", paddingTop: "0.75rem" }}>
                <p style={{ fontSize: "0.8125rem", fontWeight: 600, marginBottom: "0.5rem" }}>New bot</p>
                <Stack gap={3}>
                  <TextInput
                    id="tg-new-name"
                    labelText="Bot name"
                    size="sm"
                    value={tgNewName}
                    onChange={(e) => setTgNewName((e.target as HTMLInputElement).value)}
                  />
                  <TextInput
                    id="tg-new-token"
                    labelText="Bot token (from BotFather)"
                    size="sm"
                    type="password"
                    value={tgToken}
                    onChange={(e) => setTgToken((e.target as HTMLInputElement).value)}
                  />
                  <div style={{ display: "flex", gap: "0.5rem" }}>
                    <Button size="sm" disabled={tgBusy || !tgToken.trim()} onClick={() => void tgCreateBot(true)}>
                      Create &amp; connect
                    </Button>
                    <Button kind="ghost" size="sm" disabled={tgBusy || !tgToken.trim()} onClick={() => void tgCreateBot(false)}>
                      Add bot only
                    </Button>
                  </div>
                </Stack>
              </div>
            </>
          )}
          <p style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)" }}>
            Connecting makes the bot live immediately — messages start reaching this flow. Later edits still apply: every turn re-reads your saved canvas.
          </p>
        </Stack>
      </Modal>

      <VoiceBuilder userId={voiceUserId} flowId={agentId} onAgentMessage={applyAgentPatch} />
    </Theme>
    </TelegramStatusContext.Provider>
  );
}
