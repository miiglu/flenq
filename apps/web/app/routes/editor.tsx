import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, ToastNotification, Header, HeaderName, HeaderNavigation, HeaderMenuItem, HeaderMenuButton, Theme, SkipToContent } from "@carbon/react";
import { Save, Play, Sun, Moon, Undo, Redo } from "@carbon/icons-react";
import { BlockPalette } from "~/components/editor/BlockPalette";
import { PropertyInspector } from "~/components/editor/PropertyInspector";
import { computeBindSources } from "~/components/editor/property-renderers/bindings";
import { FlowCanvas } from "~/components/editor/FlowCanvas";
import { validateGraph, createNodeId, fromReactFlow, toReactFlowNodes, toReactFlowEdges } from "~/lib/graph";
import { getAgent, createAgent, updateAgent } from "~/lib/api";
import { BLOCK_TYPES } from "@flenq/shared";
import type { Node, Edge } from "@xyflow/react";
import styles from "./editor.module.scss";

export function meta() {
  return [{ title: "Flenq Flow — Editor" }];
}

export default function Editor() {
  const [rfNodes, setRfNodesRaw] = useState<Node[]>([]);
  const [rfEdges, setRfEdgesRaw] = useState<Edge[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [agentId, setAgentId] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<{ ok: boolean; msg: string } | null>(null);

  // ── Undo/redo history (coalesced, synced with inspector edits) ────────────
  const nodesRef = useRef(rfNodes);
  nodesRef.current = rfNodes;
  const edgesRef = useRef(rfEdges);
  edgesRef.current = rfEdges;
  const history = useRef<{ n: Node[]; e: Edge[] }[]>([]);
  const future = useRef<{ n: Node[]; e: Edge[] }[]>([]);
  const baseline = useRef<{ n: Node[]; e: Edge[] } | null>(null);
  const recTimer = useRef<number | null>(null);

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

  const setRfNodes = useCallback((updater: Node[] | ((prev: Node[]) => Node[])) => {
    record();
    setRfNodesRaw(updater);
  }, [record]);

  const setRfEdges = useCallback((updater: Edge[] | ((prev: Edge[]) => Edge[])) => {
    record();
    setRfEdgesRaw(updater);
  }, [record]);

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
  const [theme, setTheme] = useState<"white" | "g100">("white");
  const [validation, setValidation] = useState<{ ok: boolean; error?: string } | null>(null);
  const [paletteCollapsed, setPaletteCollapsed] = useState(false);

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
    () => (selectedId ? computeBindSources(rfNodes as never, rfEdges as never, selectedId) : []),
    [rfNodes, rfEdges, selectedId],
  );

  useEffect(() => {
    const saved = localStorage.getItem("flenq-theme") as "white" | "g100" | null;
    const sysDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const t = saved ?? (sysDark ? "g100" : "white");
    setTheme(t);
    document.documentElement.setAttribute("data-carbon-theme", t);
    if (t === "g100") document.documentElement.classList.add("dark");
    else document.documentElement.classList.remove("dark");
  }, []);

  const toggleTheme = useCallback(() => {
    const next = theme === "white" ? "g100" : "white";
    setTheme(next);
    localStorage.setItem("flenq-theme", next);
    document.documentElement.setAttribute("data-carbon-theme", next);
    document.documentElement.classList.toggle("dark", next === "g100");
  }, [theme]);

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
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("agent");
    const id = fromUrl ?? localStorage.getItem("flenq-agent-id");
    if (id) setAgentId(id);
  }, []);

  // Load an existing flow when opened with ?agent=<id> (or the last saved id)
  useEffect(() => {
    if (!agentId) return;
    let cancelled = false;
    getAgent(agentId)
      .then((row: { flowGraph?: { nodes?: unknown[]; edges?: unknown[] } }) => {
        if (cancelled || !row.flowGraph) return;
        if (row.flowGraph.nodes) setRfNodes(toReactFlowNodes(row.flowGraph.nodes as never));
        if (row.flowGraph.edges) setRfEdges(toReactFlowEdges(row.flowGraph.edges as never));
      })
      .catch((e) => setSaveState({ ok: false, msg: `Load failed: ${e instanceof Error ? e.message : String(e)}` }));
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  const handleAddBlock = useCallback((type: string) => {
    const def = BLOCK_TYPES[type];
    const id = createNodeId();
    const offset = rfNodes.length * 24;
    const n: Node = {
      id,
      type,
      position: { x: 360 + offset, y: 180 + offset },
      data: {
        label: def?.displayName ?? type,
        config: Object.fromEntries(
          (def?.properties ?? [])
            .filter((p) => p.defaultValue !== undefined)
            .map((p) => [p.name, p.defaultValue]),
        ),
      },
    };
    setRfNodes((prev) => [...prev, n]);
    setSelectedId(id);
  }, [rfNodes.length]);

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
    setSaveState({ ok: true, msg: "Saving…" });
    try {
      const payload = { name: "Flow", flowGraph: res.graph };
      const row = agentId ? await updateAgent(agentId, payload) : await createAgent(payload);
      const id = (row as { id: string }).id ?? agentId;
      if (id) {
        setAgentId(id);
        localStorage.setItem("flenq-agent-id", id);
        const url = new URL(window.location.href);
        url.searchParams.set("agent", id);
        window.history.replaceState({}, "", url);
      }
      setSaveState({ ok: true, msg: "Saved" });
    } catch (e) {
      setSaveState({ ok: false, msg: `Save failed: ${e instanceof Error ? e.message : String(e)}` });
    }
    setTimeout(() => setSaveState(null), 3000);
  }, [agentId, rfNodes, rfEdges]);

  return (
    <Theme theme={theme}>
      <div className={styles.editor}>
        <Header aria-label="Flenq">
          <SkipToContent />
          <HeaderMenuButton aria-label={paletteCollapsed ? "Expand palette" : "Collapse palette"} onClick={() => setPaletteCollapsed((v) => !v)} isActive={!paletteCollapsed} isCollapsible />
          <HeaderName href="/" prefix="Miiglu">
            Flenq
          </HeaderName>
          <HeaderNavigation aria-label="Main">
            <HeaderMenuItem href="/editor" isCurrentPage>
              Editor
            </HeaderMenuItem>
            <HeaderMenuItem href="/">Marketplace</HeaderMenuItem>
          </HeaderNavigation>
          <div style={{ flex: 1 }} />
          <div style={{ display: "flex", gap: "0.25rem", alignItems: "center", paddingRight: "1rem" }}>
            <Button kind="ghost" size="sm" renderIcon={Undo} disabled={!canUndo} iconDescription="Undo (Ctrl+Z)" tooltipPosition="bottom" hasIconOnly onClick={undo} />
            <Button kind="ghost" size="sm" renderIcon={Redo} disabled={!canRedo} iconDescription="Redo (Ctrl+Shift+Z)" tooltipPosition="bottom" hasIconOnly onClick={redo} />
            <Button kind="ghost" size="sm" renderIcon={theme === "white" ? Moon : Sun} iconDescription="Toggle theme" tooltipPosition="bottom" hasIconOnly onClick={toggleTheme} />
            <Button kind="ghost" size="sm" renderIcon={Play} onClick={handleValidate}>
              Validate
            </Button>
            <Button size="sm" renderIcon={Save} onClick={handleSave}>
              Save
            </Button>
          </div>
        </Header>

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

          <div className={styles.main}>
            <BlockPalette onAdd={handleAddBlock} collapsed={paletteCollapsed} onToggle={() => setPaletteCollapsed((v) => !v)} />

            <FlowCanvas
              nodes={rfNodes}
              edges={rfEdges}
              onNodesChange={setRfNodes}
              onEdgesChange={setRfEdges}
              onSelectionChange={setSelectedId}
              onAdd={handleAddBlock}
            />

            <PropertyInspector
              node={selectedNode}
              bindSources={bindSources}
              onChange={(patch) => {
                if (!selectedId) return;
                setRfNodes((prev) =>
                  prev.map((n) =>
                    n.id === selectedId
                      ? {
                          ...n,
                          ...(patch.name ? { data: { ...n.data, label: patch.name } } : {}),
                          data: {
                            ...n.data,
                            ...(patch.config ? { config: { ...(n.data?.config as Record<string, unknown>), ...patch.config } } : {}),
                          },
                        }
                      : n,
                  ),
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
          </div>

          <div style={{ borderTop: "1px solid var(--cds-border-subtle-01)", padding: "0.5rem 1rem", fontSize: "0.75rem", color: "var(--cds-text-secondary)", background: "var(--cds-layer-01)", flexShrink: 0, display: "flex", justifyContent: "space-between" }}>
            <span>
              {rfNodes.length} nodes • {rfEdges.length} edges • {validation?.ok ? "Valid ✓" : "Draft"}
            </span>
            <span style={{ opacity: 0.6 }}>Flenq Flow</span>
          </div>
        </div>
      </div>
    </Theme>
  );
}
