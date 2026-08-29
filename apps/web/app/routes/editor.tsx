import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, ToastNotification, Header, HeaderName, HeaderNavigation, HeaderMenuItem, HeaderMenuButton, Theme, SkipToContent } from "@carbon/react";
import { Save, Play, Sun, Moon } from "@carbon/icons-react";
import { BlockPalette } from "~/components/editor/BlockPalette";
import { PropertyInspector } from "~/components/editor/PropertyInspector";
import { FlowCanvas } from "~/components/editor/FlowCanvas";
import { validateGraph, createNodeId, fromReactFlow } from "~/lib/graph";
import { BLOCK_TYPES } from "@flenq/shared";
import type { Node, Edge } from "@xyflow/react";
import styles from "./editor.module.scss";

export function meta() {
  return [{ title: "Flenq Flow — Editor" }];
}

export default function Editor() {
  const [rfNodes, setRfNodes] = useState<Node[]>([]);
  const [rfEdges, setRfEdges] = useState<Edge[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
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
