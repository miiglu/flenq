import { parseFlowGraph, type FlowGraph, type FlowNode, type FlowEdge } from "@flenq/shared";

export function validateGraph(raw: unknown): { ok: true; graph: FlowGraph } | { ok: false; error: string } {
  try {
    const graph = parseFlowGraph(raw);
    return { ok: true, graph };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function createNodeId() {
  return `n_${Math.random().toString(36).slice(2, 9)}`;
}

export function createEdgeId() {
  return `e_${Math.random().toString(36).slice(2, 9)}`;
}

export function toReactFlowNodes(nodes: FlowNode[]) {
  return nodes.map((n) => ({
    id: n.id,
    type: n.type,
    position: n.position,
    data: { label: n.name ?? n.type, config: n.config, description: n.description },
  }));
}

export function toReactFlowEdges(edges: FlowEdge[]) {
  return edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle ?? undefined,
    targetHandle: e.targetHandle ?? undefined,
    type: "bendable",
    ...(e.data ? { data: e.data } : {}),
  }));
}

export function fromReactFlow(
  rfNodes: Array<{ id: string; type?: string; position: { x: number; y: number }; data: Record<string, unknown> }>,
  rfEdges: Array<{ id: string; source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null; data?: { bend?: { x: number; y: number } } }>,
): FlowGraph {
  return {
    nodes: rfNodes.map((n) => ({
      id: n.id,
      type: (n.type as string) ?? "unknown",
      name: (n.data?.label as string) ?? n.id,
      position: n.position,
      config: (n.data?.config as Record<string, unknown>) ?? {},
      description: n.data?.description as string | undefined,
    })),
    edges: rfEdges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle ?? undefined,
      targetHandle: e.targetHandle ?? undefined,
      ...(e.data && e.data.bend ? { data: e.data } : {}),
    })),
  };
}
