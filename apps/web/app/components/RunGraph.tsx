/**
 * Read-only flow schematic for a single run (runs timeline modal).
 * Layered left-to-right auto-layout — no canvas library: each block is a
 * fixed-size box colored by this run's journal status, edges are SVG
 * connectors between box anchors. Clicking a box selects the node so the
 * journal list below can highlight its entry.
 */
import { useMemo } from "react";

export interface RunGraphModel {
  nodes: Array<{ id: string; type?: string; name?: string }>;
  edges: Array<{ source: string; target: string }>;
}

export type RunGraphNodeStatus = "success" | "error" | "running" | "none";

const BOX_W = 148;
const BOX_H = 44;
const GAP_X = 64;
const GAP_Y = 14;

export function RunGraph({
  graph,
  statusByNode,
  selectedNodeId,
  onSelect,
}: {
  graph: RunGraphModel;
  statusByNode: Map<string, RunGraphNodeStatus>;
  selectedNodeId?: string | null;
  onSelect?: (id: string) => void;
}) {
  const layout = useMemo(() => {
    const ids = graph.nodes.map((n) => n.id);
    const incoming = new Map<string, string[]>();
    for (const id of ids) incoming.set(id, []);
    for (const e of graph.edges) {
      if (incoming.has(e.target) && incoming.has(e.source)) incoming.get(e.target)!.push(e.source);
    }
    // Longest-path layering; cycles (invalid graphs) degrade to level 0.
    const level = new Map<string, number>();
    for (let pass = 0; pass < ids.length + 1; pass++) {
      let changed = false;
      for (const id of ids) {
        const preds = incoming.get(id)!;
        const want = preds.length === 0 ? 0 : Math.max(...preds.map((p) => (level.get(p) ?? 0) + 1));
        if ((level.get(id) ?? -1) < want) {
          level.set(id, want);
          changed = true;
        }
      }
      if (!changed) break;
    }
    const columns = new Map<number, string[]>();
    for (const id of ids) {
      const l = level.get(id) ?? 0;
      if (!columns.has(l)) columns.set(l, []);
      columns.get(l)!.push(id);
    }
    const pos = new Map<string, { x: number; y: number }>();
    for (const [l, col] of columns) {
      col.forEach((id, i) => pos.set(id, { x: l * (BOX_W + GAP_X), y: i * (BOX_H + GAP_Y) }));
    }
    const maxLevel = Math.max(0, ...columns.keys());
    const maxRows = Math.max(1, ...[...columns.values()].map((c) => c.length));
    return {
      pos,
      byId: new Map(graph.nodes.map((n) => [n.id, n])),
      width: (maxLevel + 1) * BOX_W + maxLevel * GAP_X,
      height: maxRows * BOX_H + (maxRows - 1) * GAP_Y,
    };
  }, [graph]);

  if (graph.nodes.length === 0) return null;

  const edgeColor = (s: RunGraphNodeStatus, t: RunGraphNodeStatus) =>
    s === "success" && t !== "none" ? "var(--cds-support-success)" : "var(--cds-border-subtle-01)";

  return (
    <div style={{ overflowX: "auto", padding: "0.5rem 0 0.75rem" }}>
      <div style={{ position: "relative", width: layout.width, height: layout.height, minWidth: layout.width }}>
        <svg width={layout.width} height={layout.height} style={{ position: "absolute", inset: 0 }}>
          {graph.edges.map((e, i) => {
            const a = layout.pos.get(e.source);
            const b = layout.pos.get(e.target);
            if (!a || !b) return null;
            const x1 = a.x + BOX_W;
            const y1 = a.y + BOX_H / 2;
            const x2 = b.x;
            const y2 = b.y + BOX_H / 2;
            const mid = (x1 + x2) / 2;
            const s = statusByNode.get(e.source) ?? "none";
            const t = statusByNode.get(e.target) ?? "none";
            return (
              <path
                key={`${e.source}-${e.target}-${i}`}
                d={`M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`}
                fill="none"
                stroke={edgeColor(s, t)}
                strokeWidth={s === "success" && t !== "none" ? 2 : 1.25}
              />
            );
          })}
        </svg>
        {graph.nodes.map((n) => {
          const p = layout.pos.get(n.id);
          if (!p) return null;
          const st = statusByNode.get(n.id) ?? "none";
          const accent =
            st === "success" ? "var(--cds-support-success)" : st === "error" ? "var(--cds-support-error)" : st === "running" ? "var(--cds-accent)" : "var(--cds-border-subtle-01)";
          const glyph = st === "success" ? "✓" : st === "error" ? "✕" : st === "running" ? "⏳" : "·";
          const selected = selectedNodeId === n.id;
          return (
            <button
              key={n.id}
              type="button"
              onClick={() => onSelect?.(n.id)}
              title={n.id}
              style={{
                position: "absolute",
                left: p.x,
                top: p.y,
                width: BOX_W,
                height: BOX_H,
                display: "flex",
                alignItems: "center",
                gap: "0.4rem",
                padding: "0 0.5rem",
                background: "var(--cds-layer-01)",
                border: `1px solid ${selected ? "var(--cds-border-strong-01)" : "var(--cds-border-subtle-01)"}`,
                borderLeft: `3px solid ${accent}`,
                borderRadius: 4,
                cursor: "pointer",
                textAlign: "left",
                boxShadow: selected ? "0 0 0 1px var(--cds-border-strong-01)" : undefined,
              }}
            >
              <span style={{ fontSize: "0.7rem", color: accent, width: 12, flexShrink: 0 }}>{glyph}</span>
              <span
                style={{
                  fontSize: "0.7rem",
                  fontFamily: "Geist",
                  fontWeight: 600,
                  color: "var(--cds-text-primary)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {n.name ?? n.type ?? n.id}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
