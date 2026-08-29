import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, ToastNotification, Header, HeaderName, HeaderNavigation, HeaderMenuItem, HeaderMenuButton, Theme, SkipToContent, Tooltip } from "@carbon/react";
import { Save, Play, Sun, Moon } from "@carbon/icons-react";
import { BlockPalette } from "~/components/editor/BlockPalette";
import { PropertyInspector } from "~/components/editor/PropertyInspector";
import { FlowCanvas } from "~/components/editor/FlowCanvas";
import { validateGraph, createNodeId, fromReactFlow } from "~/lib/graph";
import { BLOCK_TYPES } from "@flenq/shared";
import type { FlowNode, FlowEdge } from "@flenq/shared";
import type { Node, Edge } from "@xyflow/react";
import styles from "./editor.module.scss";

export function meta() {
  return [{ title: "Flenq Flow — Editor" }];
}

export default function Editor() {
  const [nodes, setNodes] = useState<FlowNode[]>([]);
  const [edges, setEdges] = useState<FlowEdge[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [theme, setTheme] = useState<"white" | "g100">("white");
  const [validation, setValidation] = useState<{ ok: boolean; error?: string } | null>(null);
  const [paletteCollapsed, setPaletteCollapsed] = useState(false);

  const selectedNode = useMemo(() => nodes.find((n) => n.id === selectedId) ?? null, [nodes, selectedId]);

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

  const handleAddBlock = useCallback((type: string) => {
    const def = BLOCK_TYPES[type];
    const id = createNodeId();
    // Viewport center with slight stagger to avoid stacking — works for collapsed rail click
    const offset = nodes.length * 24;
    const n: FlowNode = {
      id,
      type,
      position: { x: 360 + offset, y: 180 + offset },
      name: def?.displayName ?? type,
      config: Object.fromEntries(
        (def?.properties ?? [])
          .filter((p) => p.defaultValue !== undefined)
          .map((p) => [p.name, p.defaultValue]),
      ),
    };
    setNodes((prev) => [...prev, n]);
    setSelectedId(id);
  }, [nodes.length]);

  // Bridge ReactFlow nodes/edges to FlowGraph for validation
  const rfNodes: Node[] = useMemo(
    () =>
      nodes.map((n) => ({
        id: n.id,
        type: n.type,
        position: n.position,
        data: { label: n.name ?? n.type, config: n.config, description: n.description },
      })),
    [nodes],
  );
  const rfEdges: Edge[] = useMemo(
    () =>
      edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle,
        targetHandle: e.targetHandle,
      })),
    [edges],
  );

  const handleValidate = useCallback(() => {
    const graph = { nodes, edges };
    const res = validateGraph(graph);
    if (res.ok) setValidation({ ok: true });
    else setValidation({ ok: false, error: res.error });
    // auto-dismiss toast after 3s — overlay, not pushing layout
    setTimeout(() => setValidation(null), 3000);
  }, [nodes, edges]);

  const handleSave = useCallback(async () => {
    handleValidate();
    // TODO: POST to apps/api /agents/:id/graph — toast will show validate result as overlay
  }, [handleValidate]);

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
            <Tooltip label="Toggle theme">
              <Button kind="ghost" size="sm" renderIcon={theme === "white" ? Moon : Sun} iconDescription="Toggle theme" hasIconOnly onClick={toggleTheme} />
            </Tooltip>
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

          <div className={styles.main}>
            <BlockPalette onAdd={handleAddBlock} collapsed={paletteCollapsed} onToggle={() => setPaletteCollapsed((v) => !v)} />

            <FlowCanvas
              initialNodes={rfNodes}
              initialEdges={rfEdges}
              onNodesChange={(nds) => {
                const g = fromReactFlow(nds as never, rfEdges as never);
                setNodes(g.nodes);
              }}
              onEdgesChange={(eds) => {
                const g = fromReactFlow(rfNodes as never, eds as never);
                setEdges(g.edges);
              }}
              onSelectionChange={setSelectedId}
              onAdd={handleAddBlock}
            />

            <PropertyInspector
              node={selectedNode}
              onChange={(patch) => setNodes((prev) => prev.map((n) => (n.id === selectedId ? { ...n, ...patch, config: { ...n.config, ...(patch.config ?? {}) } } : n)))}
              onDelete={() => {
                if (!selectedId) return;
                setNodes((prev) => prev.filter((n) => n.id !== selectedId));
                setEdges((prev) => prev.filter((e) => e.source !== selectedId && e.target !== selectedId));
                setSelectedId(null);
              }}
            />
          </div>

          <div style={{ borderTop: "1px solid var(--cds-border-subtle-01)", padding: "0.5rem 1rem", fontSize: "0.75rem", color: "var(--cds-text-secondary)", background: "var(--cds-layer-01)", flexShrink: 0, display: "flex", justifyContent: "space-between" }}>
            <span>
              {nodes.length} nodes • {edges.length} edges • {validation?.ok ? "Valid ✓" : "Draft"}
            </span>
            <span style={{ opacity: 0.6 }}>Flenq Flow</span>
          </div>
        </div>
      </div>
    </Theme>
  );
}
