import { useCallback } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  applyNodeChanges,
  applyEdgeChanges,
  addEdge,
  type Connection,
  type Edge,
  type Node,
  type NodeChange,
  type EdgeChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Tile, ClickableTile } from "@carbon/react";
import { Plug, Calendar } from "@carbon/icons-react";
import { BaseNode } from "./nodes/BaseNode";
import { createNodeId } from "~/lib/graph";

const nodeTypes = {
  trigger_http_webhook: BaseNode,
  trigger_scheduler: BaseNode,
  condition: BaseNode,
  delay: BaseNode,
  ai: BaseNode,
  browser: BaseNode,
  http_request: BaseNode,
  data_store: BaseNode,
  chat_input: BaseNode,
  chat_output: BaseNode,
  media: BaseNode,
};

/**
 * Fully controlled React Flow. The parent is the single source of truth for
 * nodes/edges. Every change (drag, select, connect, drop) is computed here via
 * applyNodeChanges / applyEdgeChanges / addEdge and pushed straight up — there
 * is NO parent→canvas re-sync, so nothing can snap nodes back to defaults or
 * reset the viewport on selection. fitView is intentionally omitted: running
 * it again would reset the camera on every update.
 */
export function FlowCanvas({
  nodes,
  edges,
  onNodesChange,
  onEdgesChange,
  onSelectionChange,
  onAdd,
}: {
  nodes: Node[];
  edges: Edge[];
  onNodesChange?: (nodes: Node[]) => void;
  onEdgesChange?: (edges: Edge[]) => void;
  onSelectionChange?: (nodeId: string | null) => void;
  onAdd?: (type: string) => void;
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
    (params: Connection) => onEdgesChange?.(addEdge({ ...params, id: `e_${Date.now()}` }, edges)),
    [edges, onEdgesChange],
  );

  const onSelection = useCallback(
    ({ nodes: sel }: { nodes: Node[] }) => onSelectionChange?.(sel[0]?.id ?? null),
    [onSelectionChange],
  );

  const onDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  }, []);

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const type = e.dataTransfer.getData("application/reactflow");
      if (!type) return;
      const bounds = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const position = { x: e.clientX - bounds.left - 90, y: e.clientY - bounds.top - 30 };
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
    [nodes, onNodesChange, onSelectionChange],
  );

  const isEmpty = nodes.length === 0;

  return (
    <div style={{ flex: 1, height: "100%", position: "relative" }}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={handleNodesChange}
        onEdgesChange={handleEdgesChange}
        onConnect={onConnect}
        onSelectionChange={onSelection}
        onDragOver={onDragOver}
        onDrop={onDrop}
        nodeTypes={nodeTypes as never}
        proOptions={{ hideAttribution: true }}
        style={{ background: "var(--cds-background)" }}
      >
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
