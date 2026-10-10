import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  useReactFlow,
  applyNodeChanges,
  applyEdgeChanges,
  addEdge,
  reconnectEdge,
  type Connection,
  type Edge,
  type Node,
  type NodeChange,
  type EdgeChange,
} from "@xyflow/react";
import { BendableEdge } from "./edges/BendableEdge";
import "@xyflow/react/dist/style.css";
import { Tile, ClickableTile, Button } from "@carbon/react";
import { Plug, Calendar } from "@carbon/icons-react";
import { BaseNode } from "./nodes/BaseNode";
import { createNodeId } from "~/lib/graph";
import { BLOCK_TYPES, type AuditFinding } from "@flenq/shared";
import { NodeMenuContext, type NodeMenuApi } from "./nodeMenu";

// Every declared block renders through the generic BaseNode. Deriving from
// BLOCK_TYPES guarantees new blocks (agent, memory, …) appear on the canvas
// without a hand-edited nodeTypes entry.
const nodeTypes = Object.fromEntries(
  Object.keys(BLOCK_TYPES).map((t) => [t, BaseNode]),
);

const menuItemStyle: React.CSSProperties = {
  display: "block",
  width: "100%",
  textAlign: "left",
  padding: "0.5rem 0.75rem",
  border: "none",
  background: "transparent",
  color: "var(--cds-text-primary)",
  font: "inherit",
  fontSize: "0.875rem",
  cursor: "pointer",
};
menuItemStyle.cursor = "pointer";

/**
 * Fully controlled React Flow. The parent is the single source of truth for
 * nodes/edges. Every change (drag, select, connect, drop) is computed here via
 * applyNodeChanges / applyEdgeChanges / addEdge and pushed straight up — there
 * is NO parent→canvas re-sync, so nothing can snap nodes back to defaults or
 * reset the viewport on selection. fitView is intentionally omitted: running
 * it again would reset the camera on every update.
 */
/** Rendered inside <ReactFlow> so it can reach the flow instance. Watches a
 *  focus request (bumped nonce) and fits the viewport to that single node —
 *  only on an explicit request, never on generic node/edge updates. */
function FocusController({ request }: { request: { nodeId: string; nonce: number } | null }) {
  const { fitView, getNode } = useReactFlow();
  const lastNonce = useRef(-1);
  useEffect(() => {
    if (!request || request.nonce === lastNonce.current) return;
    lastNonce.current = request.nonce;
    const node = getNode(request.nodeId);
    if (!node) return;
    fitView({ nodes: [node], duration: 400, padding: 0.4, maxZoom: 1.15 });
  }, [request, fitView, getNode]);
  return null;
}

export function FlowCanvas({
  nodes,
  edges,
  onNodesChange,
  onEdgesChange,
  onSelectionChange,
  onNodeDoubleClick,
  onAdd,
  edgeExec,
  onTestNode,
  focusRequest,
  auditByNode,
  auditByEdge,
}: {
  nodes: Node[];
  edges: Edge[];
  onNodesChange?: (nodes: Node[] | ((prev: Node[]) => Node[])) => void;
  onEdgesChange?: (edges: Edge[] | ((prev: Edge[]) => Edge[])) => void;
  onSelectionChange?: (nodeId: string | null) => void;
  onNodeDoubleClick?: (nodeId: string) => void;
  onAdd?: (type: string, initialConfig?: Record<string, unknown>) => void;
  /** Per-edge execution state: "active" = token traveling, "done" = traveled. */
  edgeExec?: Record<string, "active" | "done">;
  onTestNode?: (nodeId: string) => void;
  /** Voice-builder focus: pan/zoom to the node the agent just acted on. The
   *  nonce bumps on each action so re-focusing the same node still fires. */
  focusRequest?: { nodeId: string; nonce: number } | null;
  /** Flow-audit findings by node/edge id — drives badges + red dashed wires. */
  auditByNode?: Record<string, AuditFinding[]>;
  auditByEdge?: Record<string, AuditFinding[]>;
}) {
  const handleNodesChange = useCallback(
    (changes: NodeChange[]) => onNodesChange?.(applyNodeChanges(changes, nodes)),
    [nodes, onNodesChange],
  );

  const handleEdgesChange = useCallback(
    (changes: EdgeChange[]) => onEdgesChange?.(applyEdgeChanges(changes, edges)),
    [edges, onEdgesChange],
  );

  const onConnect = useCallback(
    (params: Connection) =>
      onEdgesChange?.(addEdge({ ...params, id: `e_${Date.now()}`, type: "bendable" }, edges)),
    [edges, onEdgesChange],
  );

  // Dragging an edge endpoint onto a different handle re-attaches the edge
  // (native React Flow reconnect). The updated edge keeps its data/bend.
  const onReconnect = useCallback(
    (oldEdge: Edge, newConnection: Connection) => {
      onEdgesChange?.(reconnectEdge(oldEdge, newConnection, edges));
    },
    [edges, onEdgesChange],
  );

  // Persist bent edges: write the bend points into edge.data so they survive
  // and are saved with the flow.
  const commitBend = useCallback(
    (edgeId: string, bends: { x: number; y: number }[]) => {
      onEdgesChange?.((prev: Edge[]) =>
        prev.map((e) =>
          e.id === edgeId ? { ...e, data: { ...(e.data ?? {}), bend: bends } } : e,
        ),
      );
    },
    [onEdgesChange],
  );

  const edgeTypes = useMemo(
    () =>
      ({
        bendable: (props: React.ComponentProps<typeof BendableEdge>) => (
          <BendableEdge {...props} onBendCommit={commitBend} />
        ),
      }) as never,
    [commitBend],
  );

  const onSelection = useCallback(
    ({ nodes: sel }: { nodes: Node[] }) => onSelectionChange?.(sel[0]?.id ?? null),
    [onSelectionChange],
  );

  const handleNodeDoubleClick = useCallback(
    (_e: React.MouseEvent, node: Node) => onNodeDoubleClick?.(node.id),
    [onNodeDoubleClick],
  );

  // ── Right-click / kebab context menu (Delete, Duplicate) ──────────────────
  const [menu, setMenu] = useState<{ nodeId: string; x: number; y: number } | null>(null);
  const menuApi: NodeMenuApi = { open: (nodeId, x, y) => setMenu({ nodeId, x, y }) };

  const onNodeContextMenu = useCallback(
    (e: React.MouseEvent, node: Node) => {
      e.preventDefault();
      setMenu({ nodeId: node.id, x: e.clientX, y: e.clientY });
    },
    [],
  );

  const closeMenu = useCallback(() => setMenu(null), []);

  const handleDelete = useCallback(
    (nodeId: string) => {
      onNodesChange?.((prev: Node[]) => prev.filter((n) => n.id !== nodeId));
      onEdgesChange?.((prev: Edge[]) => prev.filter((e) => e.source !== nodeId && e.target !== nodeId));
      onSelectionChange?.(null);
      closeMenu();
    },
    [onNodesChange, onEdgesChange, onSelectionChange, closeMenu],
  );

  const handleDuplicate = useCallback(
    (nodeId: string) => {
      const src = (nodes as Node[]).find((n) => n.id === nodeId);
      if (!src) return closeMenu();
      const copy: Node = {
        ...src,
        id: createNodeId(),
        position: { x: (src.position?.x ?? 0) + 40, y: (src.position?.y ?? 0) + 40 },
        selected: false,
        data: { ...src.data },
      };
      onNodesChange?.([...(nodes as Node[]), copy]);
      setMenu(null);
    },
    [nodes, onNodesChange],
  );

  const onDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  }, []);

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const bounds = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const position = { x: e.clientX - bounds.left - 90, y: e.clientY - bounds.top - 30 };

      // Check for function drop first
      const fnData = e.dataTransfer.getData("application/flenq-function");
      if (fnData) {
        try {
          const fn = JSON.parse(fnData) as { subFlow: string; label: string };
          onAdd?.("custom", { subFlow: fn.subFlow, label: fn.label });
        } catch {}
        return;
      }

      // Custom Script drop — a saved script becomes a run_code block bound to its id.
      const scriptData = e.dataTransfer.getData("application/flenq-script");
      if (scriptData) {
        try {
          const script = JSON.parse(scriptData) as { scriptId: string; label: string };
          onAdd?.("run_code", { scriptId: script.scriptId, code: "", label: script.label });
        } catch {}
        return;
      }

      const type = e.dataTransfer.getData("application/reactflow");
      if (!type) return;
      const newNode: Node = {
        id: createNodeId(),
        type,
        position,
        data: { label: type, config: {} },
      };
      const next = [...(nodes as Node[]), newNode];
      onNodesChange?.(next);
      onSelectionChange?.(newNode.id);
    },
    [nodes, onNodesChange, onSelectionChange, onAdd],
  );

  const isEmpty = nodes.length === 0;

  // Merge flow-audit findings into node data (BaseNode renders the corner
  // badge + hover list from data.audit).
  const auditNodes = useMemo(() => {
    if (!auditByNode || Object.keys(auditByNode).length === 0) return nodes;
    return (nodes as Node[]).map((n) => {
      const fs = auditByNode[n.id];
      if (!fs || fs.length === 0) return n;
      const errors = fs.filter((f) => f.level === "error").length;
      const title = fs
        .map((f) => `${f.level === "error" ? "✕" : "⚠"} ${f.message}${f.fix ? `\n→ ${f.fix}` : ""}`)
        .join("\n");
      return {
        ...n,
        data: { ...n.data, audit: { errors, warnings: fs.length - errors, title } },
      };
    });
  }, [nodes, auditByNode]);

  // Edge presentation: audit findings WIN (a broken wire stays visibly broken
  // even if it also carried a run), else an executing edge animates + glows
  // along the actual path taken (fromEdge in the journal trace).
  const styledEdges = useMemo(() => {
    return (edges as Edge[]).map((e) => {
      const auditFs = auditByEdge?.[e.id];
      if (auditFs && auditFs.length > 0) {
        const title = auditFs
          .map((f) => `${f.level === "error" ? "✕" : "⚠"} ${f.message}${f.fix ? `\n→ ${f.fix}` : ""}`)
          .join("\n");
        return {
          ...e,
          animated: false,
          style: {
            ...(e.style ?? {}),
            stroke: "#da1e28",
            strokeWidth: 2,
            strokeDasharray: "6 4",
            filter: undefined,
          },
          data: { ...(e.data ?? {}), auditTitle: title },
        };
      }
      const st = edgeExec?.[e.id];
      if (!st) return e;
      return {
        ...e,
        animated: true,
        style: {
          ...(e.style ?? {}),
          stroke: st === "active" ? "#14b8a6" : "#24a148",
          strokeWidth: st === "active" ? 3 : 2.5,
          filter: st === "active" ? "drop-shadow(0 0 4px rgba(20,184,166,0.7))" : "drop-shadow(0 0 3px rgba(36,161,72,0.5))",
        },
      };
    });
  }, [edges, edgeExec, auditByEdge]);

  // Only feed React Flow edges whose source AND target nodes are mounted. The
  // voice builder pushes a node and its connecting edge in the same batch; if
  // React Flow sees the edge before the node has registered its handles it
  // warns #008 and can drop the connection. Filtering keeps nodes/edges
  // lockstep — the edge lands as soon as its node exists.
  const nodeIds = useMemo(() => new Set((nodes as Node[]).map((n) => n.id)), [nodes]);
  const renderEdges = useMemo(
    () => (styledEdges as Edge[]).filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target)),
    [styledEdges, nodeIds],
  );

  // #004 / #008 are React Flow dev-mode transient warnings: #004 fires when a
  // layout change momentarily measures this 0-high (remounts during agent
  // switches), #008 when an edge is applied one frame before its node paints.
  // Both self-resolve; swallow them so the console stays clean.
  const onFlowError = useCallback((id: string) => {
    if (id !== "004" && id !== "008") console.warn(`[React Flow] error ${id}`);
  }, []);

  return (
    <div style={{ flex: 1, width: "100%", height: "100%", minWidth: 0, minHeight: 0, position: "relative" }} onClick={closeMenu}>
      <NodeMenuContext.Provider value={menuApi}>
        <ReactFlow
          nodes={auditNodes}
          edges={renderEdges}
          onNodesChange={handleNodesChange}
          onEdgesChange={handleEdgesChange}
          onConnect={onConnect}
          onReconnect={onReconnect}
          onSelectionChange={onSelection}
          onNodeDoubleClick={handleNodeDoubleClick}
          onNodeContextMenu={onNodeContextMenu}
          onDragOver={onDragOver}
          onDrop={onDrop}
          nodeTypes={nodeTypes as never}
          edgeTypes={edgeTypes}
          proOptions={{ hideAttribution: true }}
          onError={onFlowError}
          style={{ width: "100%", height: "100%", background: "var(--cds-background)" }}
        >
          <FocusController request={focusRequest ?? null} />
          <Background gap={16} size={1} color="var(--cds-border-subtle-01)" />
          <Controls
            style={
              {
                background: "var(--cds-layer-01)",
                border: "1px solid var(--cds-border-subtle-01)",
                borderRadius: "4px",
              } as never
            }
          />
          <MiniMap style={{ background: "var(--cds-layer-01)" }} maskColor="rgba(20,184,166,0.08)" />
        </ReactFlow>
      </NodeMenuContext.Provider>

      {menu && (
        <div
          style={{
            position: "fixed",
            top: menu.y,
            left: menu.x,
            zIndex: 1000,
            background: "var(--cds-layer-01)",
            border: "1px solid var(--cds-border-subtle-01)",
            borderRadius: "4px",
            boxShadow: "0 2px 8px rgba(0,0,0,0.2)",
            minWidth: 160,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            style={menuItemStyle}
            onClick={() => {
              onSelectionChange?.(menu.nodeId);
              closeMenu();
            }}
          >
            Select
          </button>
          <button style={menuItemStyle} onClick={() => handleDuplicate(menu.nodeId)}>
            Duplicate
          </button>
          {onTestNode && (
            <button
              style={menuItemStyle}
              onClick={() => {
                onTestNode(menu.nodeId);
                closeMenu();
              }}
            >
              Test
            </button>
          )}
          <button
            style={{ ...menuItemStyle, color: "var(--cds-support-error)" }}
            onClick={() => handleDelete(menu.nodeId)}
          >
            Delete
          </button>
        </div>
      )}

      {isEmpty && onAdd && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: "none",
          }}
        >
          <Tile style={{ pointerEvents: "auto", maxWidth: 420, textAlign: "center" }}>
            <div style={{ fontFamily: "Geist", fontWeight: 600, fontSize: "1rem", marginBottom: "0.35rem" }}>Start building your flow</div>
            <div style={{ fontSize: "0.875rem", color: "var(--cds-text-secondary)", marginBottom: "1rem" }}>
              Drag a block from the left or click an icon to add. Start with a trigger.
            </div>
            <div style={{ display: "flex", gap: "0.75rem", justifyContent: "center" }}>
              <ClickableTile
                onClick={() => onAdd("trigger_http_webhook")}
                style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: "0.5rem", textAlign: "center" }}
                light
              >
                <Plug size={24} style={{ color: "var(--cds-interactive)" }} />
                <span style={{ fontSize: "0.875rem", fontWeight: 600, fontFamily: "Geist" }}>Webhook</span>
                <span style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)" }}>On HTTP request</span>
              </ClickableTile>
              <ClickableTile
                onClick={() => onAdd("trigger_scheduler")}
                style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: "0.5rem", textAlign: "center" }}
                light
              >
                <Calendar size={24} style={{ color: "var(--cds-interactive)" }} />
                <span style={{ fontSize: "0.875rem", fontWeight: 600, fontFamily: "Geist" }}>Scheduler</span>
                <span style={{ fontSize: "0.7rem", color: "var(--cds-text-secondary)" }}>Cron / exact time</span>
              </ClickableTile>
            </div>
            <div style={{ marginTop: "0.75rem", fontSize: "0.7rem", color: "var(--cds-text-secondary)" }}>Or drag any block from the palette</div>
          </Tile>
        </div>
      )}
      <style>{`
        .react-flow__controls-button {
          background: var(--cds-layer-01) !important;
          border-color: var(--cds-border-subtle-01) !important;
          color: var(--cds-icon-primary) !important;
          fill: var(--cds-icon-primary) !important;
        }
        .react-flow__controls-button:hover {
          background: var(--cds-layer-hover-01) !important;
        }
        .react-flow__controls-button svg {
          fill: var(--cds-icon-primary) !important;
        }
      `}</style>
    </div>
  );
}
