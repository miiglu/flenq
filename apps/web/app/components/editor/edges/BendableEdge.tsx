import { useRef, useState } from "react";
import { BaseEdge, EdgeLabelRenderer, getBezierPath, useReactFlow, Position } from "@xyflow/react";
import type { EdgeProps, XYPosition } from "@xyflow/react";

export interface BendableEdgeProps extends EdgeProps {
  data?: EdgeProps["data"] & { bend?: XYPosition | XYPosition[]; auditTitle?: string };
  onBendCommit?: (edgeId: string, bends: XYPosition[]) => void;
}

/** Rounded-corner polyline through a list of points (endpoints first/last). */
function roundedPolyline(pts: XYPosition[]): string {
  if (pts.length < 2) return "";
  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p0 = pts[i - 1];
    const v = pts[i];
    const p2 = pts[i + 1];
    const d1x = v.x - p0.x;
    const d1y = v.y - p0.y;
    const l1 = Math.hypot(d1x, d1y) || 1;
    const u1x = d1x / l1;
    const u1y = d1y / l1;
    const d2x = p2.x - v.x;
    const d2y = p2.y - v.y;
    const l2 = Math.hypot(d2x, d2y) || 1;
    const u2x = d2x / l2;
    const u2y = d2y / l2;
    const t = Math.min(14, l1 / 2, l2 / 2);
    const a1x = v.x - u1x * t;
    const a1y = v.y - u1y * t;
    const a2x = v.x + u2x * t;
    const a2y = v.y + u2y * t;
    d += ` L ${a1x} ${a1y} Q ${v.x} ${v.y} ${a2x} ${a2y}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

function mid(a: XYPosition, b: XYPosition): XYPosition {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** Bendable, reconnectable edge: bezier by default; each wire stretch gets a
 *  control handle. Pull a midpoint handle to create a corner, keep pulling to
 *  shape the wire into a multi-elbow polyline. Every bend point persists in
 *  edge.data.bend and is saved with the flow. Reconnection (dragging an
 *  endpoint to another handle) is handled natively by React Flow. */
export function BendableEdge(props: BendableEdgeProps) {
  const { id, style, selected, sourceX, sourceY, targetX, targetY, markerStart, markerEnd, data, onBendCommit } = props;
  const { screenToFlowPosition } = useReactFlow();

  // Normalize legacy single-object bend to an array.
  const stored = data?.bend ? (Array.isArray(data.bend) ? data.bend : [data.bend]) : [];
  const [draft, setDraft] = useState<XYPosition[] | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [hovered, setHovered] = useState(false);
  const dragStart = useRef<XYPosition | null>(null);

  const bends = draft ?? stored;
  const source: XYPosition = { x: sourceX, y: sourceY };
  const target: XYPosition = { x: targetX, y: targetY };

  const [bezierPath, midX, midY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition: Position.Right,
    targetX,
    targetY,
    targetPosition: Position.Left,
  });
  const path = bends.length > 0 ? roundedPolyline([source, ...bends, target]) : bezierPath;

  // Handle positions: one per existing bend, plus a ghost at the midpoint of
  // each stretch (pull a ghost to insert a new corner there).
  const verts = bends.length > 0 ? [source, ...bends, target] : [source, target];
  const ghosts = verts.slice(0, -1).map((a, i) => ({ pos: mid(a, verts[i + 1]), insertAt: i }));
  const fallback = { pos: { x: midX, y: midY } as XYPosition, insertAt: 0 };

  const showHandles = selected || hovered;

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (dragIndex === null || !draft) return;
    const p = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    const next = draft.slice();
    next[dragIndex] = p;
    setDraft(next);
    e.stopPropagation();
  }

  function onPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    const start = dragStart.current;
    if (draft && dragIndex !== null && start) {
      const moved = Math.hypot(draft[dragIndex].x - start.x, draft[dragIndex].y - start.y) > 2;
      if (moved) onBendCommit?.(id, draft);
    }
    dragStart.current = null;
    setDragIndex(null);
    setDraft(null);
    e.stopPropagation();
  }

  function handlePointerDown(index: number, seed: XYPosition) {
    return (e: React.PointerEvent<HTMLDivElement>) => {
      e.stopPropagation();
      const next = bends.slice();
      next[index] = seed;
      dragStart.current = seed;
      setDragIndex(index);
      setDraft(next);
      (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
    };
  }

  function ghostPointerDown(insertAt: number, pos: XYPosition) {
    return (e: React.PointerEvent<HTMLDivElement>) => {
      e.stopPropagation();
      const next = bends.slice();
      next.splice(insertAt, 0, pos);
      dragStart.current = pos;
      setDragIndex(insertAt);
      setDraft(next);
      (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
    };
  }

  const knobStyle = (filled: boolean): React.CSSProperties => ({
    position: "absolute",
    width: filled ? 12 : 10,
    height: filled ? 12 : 10,
    borderRadius: "50%",
    background: filled ? "var(--cds-text-secondary, #6f7285)" : "transparent",
    border: filled ? "2px solid var(--cds-background, #fff)" : "2px solid var(--cds-text-secondary, #6f7285)",
    boxShadow: "0 0 0 1px rgba(0,0,0,0.25)",
    cursor: filled ? "crosshair" : "pointer",
    touchAction: "none",
    pointerEvents: "all",
  });

  return (
    <g onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
      {/* Audit finding on this wire — native SVG tooltip on hover. */}
      {data?.auditTitle ? <title>{data.auditTitle}</title> : null}
      <BaseEdge path={path} markerStart={markerStart} markerEnd={markerEnd} style={style} interactionWidth={24} />
      {showHandles && (
        <EdgeLabelRenderer>
          {bends.map((b, i) => (
            <div
              key={`b-${i}`}
              className="nodrag nopan"
              style={{ ...knobStyle(true), transform: `translate(-50%, -50%) translate(${b.x}px,${b.y}px)` }}
              onPointerDown={handlePointerDown(i, b)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
            />
          ))}
          {(ghosts.length > 0 ? ghosts : [fallback]).map((g, i) => (
            <div
              key={`g-${i}`}
              className="nodrag nopan"
              style={{ ...knobStyle(false), transform: `translate(-50%, -50%) translate(${g.pos.x}px,${g.pos.y}px)` }}
              onPointerDown={ghostPointerDown(g.insertAt, g.pos)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
            />
          ))}
        </EdgeLabelRenderer>
      )}
    </g>
  );
}