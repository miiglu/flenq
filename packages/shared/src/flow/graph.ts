/**
 * Flow graph model — the `flow_graph` JSON that lives in D1 and represents an
 * agent's canvas. Nodes + edges (React Flow shape on the frontend, same
 * structure interpreted by the engine).
 */
import { z } from "zod";

/** A node on the canvas; `type` references a block declaration (BlockType.type). */
export const FlowNode = z.object({
  id: z.string(), // stable id, also used in `{{started.${id}.${field}}}` bindings
  type: z.string(),
  name: z.string().optional(),
  position: z.object({ x: z.number(), y: z.number() }),
  // Stored per-node config (property values, literal or expression).
  config: z.record(z.unknown()).default({}),
  // Description injected/persisted for display.
  description: z.string().optional(),
});
export type FlowNode = z.infer<typeof FlowNode>;

/**
 * An edge. `sourceHandle` names the source block's output port (e.g. the
 * condition node's "true"/"false"), `targetHandle` names either a positional
 * input ("main") OR a named parameter on the target block (parameter-bound edge,
 * borrowed-baseline-spec.md §C4 — critical for AI blocks).
 */
export const FlowEdge = z.object({
  id: z.string(),
  source: z.string(), // source Node id
  sourceHandle: z.string().optional(), // output port name
  target: z.string(), // target Node id
  targetHandle: z.string().optional(), // "main" | named param
  // User-authored edge edit: optional bend points (flow coordinates) the editor
  // stores when the user drags an edge's control handles to reshape its path.
  // Absent = plain auto-routed edge. A single bend may be saved as an object
  // (legacy) or an array of points; consumers normalize to an array.
  data: z
    .object({
      bend: z
        .union([z.object({ x: z.number(), y: z.number() }), z.array(z.object({ x: z.number(), y: z.number() }))])
        .optional(),
    })
    .optional(),
});
export type FlowEdge = z.infer<typeof FlowEdge>;

export const FlowGraph = z.object({
  nodes: z.array(FlowNode),
  edges: z.array(FlowEdge),
});
export type FlowGraph = z.infer<typeof FlowGraph>;

/** Validate/normalize a raw object into a FlowGraph. */
export function parseFlowGraph(json: unknown): FlowGraph {
  return FlowGraph.parse(json);
}

/** Convenience: build an adjacency list keyed by (nodeId → outgoing edges). */
export function outgoingEdgeIndex(graph: FlowGraph): Map<string, FlowEdge[]> {
  const index = new Map<string, FlowEdge[]>();
  for (const edge of graph.edges) {
    const list = index.get(edge.source) ?? [];
    list.push(edge);
    index.set(edge.source, list);
  }
  return index;
}

/** Inbound (dependencies) index keyed by (nodeId → incoming edges). */
export function incomingEdgeIndex(graph: FlowGraph): Map<string, FlowEdge[]> {
  const index = new Map<string, FlowEdge[]>();
  for (const edge of graph.edges) {
    const list = index.get(edge.target) ?? [];
    list.push(edge);
    index.set(edge.target, list);
  }
  return index;
}
