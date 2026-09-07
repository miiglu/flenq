/**
 * Voice-builder graph tools (docs/voice-builder-v1.md §3.2). Pure, unit-testable,
 * no DO/network imports: each applier takes the current `FlowGraph`, returns a
 * NEW validated graph + a broadcast event + a one-line narration note. The DO
 * wires load/save/broadcast around them.
 *
 * Validation runs on every mutation (parseFlowGraph throws → error, no write).
 * Result shapes ride back to the ReAct model as the tool observation, so keep
 * them compact and name the concrete outcome (node id / label / edge id) the
 * model narrates.
 */
import {
  BLOCK_TYPES,
  getBlockType,
  parseFlowGraph,
  type FlowEdge,
  type FlowGraph,
  type FlowNode,
} from "@flenq/shared";
import type { FunctionToolParam } from "@flenq/shared";

export function createNodeId(): string {
  return `n_${Math.random().toString(36).slice(2, 9)}`;
}

export function createEdgeId(): string {
  return `e_${Math.random().toString(36).slice(2, 9)}`;
}

/** Broadcast event the canvas client applies + renders (bounds/status highlight). */
export interface GraphEvent {
  kind: "node" | "edge" | "delete" | "duplicate" | "prop" | "move" | "rename";
  nodeId?: string;
  edgeId?: string;
  label?: string;
}

export type GraphToolOutcome =
  | { ok: true; graph: FlowGraph; event: GraphEvent; note: string }
  | { ok: false; error: string; hint?: string };

export interface GraphToolArgs {
  type?: string;
  label?: string;
  nodeId?: string;
  edgeId?: string;
  x?: number;
  y?: number;
  source?: string;
  target?: string;
  sourceHandle?: string;
  targetHandle?: string;
  path?: string;
  value?: unknown;
  config?: Record<string, unknown>;
}

function removeIncidentEdges(graph: FlowGraph, nodeId: string): FlowEdge[] {
  return graph.edges.filter((e) => e.source !== nodeId && e.target !== nodeId);
}

/** Normalize a set_prop path: "label"/"name" → node.name; dotted "config.a.b" or
 *  bare "a" → node.config deep-set. Returns null when the path is invalid. */
function splitPropPath(path: string | undefined): { kind: "name" | "config"; parts: string[] } | null {
  if (!path || !path.trim()) return null;
  const p = path.trim();
  if (p === "label" || p === "name") return { kind: "name", parts: [] };
  const parts = p.split(".").filter(Boolean);
  if (parts[0] === "config") parts.shift();
  if (!parts.length) return null;
  return { kind: "config", parts };
}

function deepSet(target: Record<string, unknown>, parts: string[], value: unknown): void {
  let obj: Record<string, unknown> = target;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i]!;
    const next = obj[key];
    if (next && typeof next === "object" && !Array.isArray(next)) {
      obj = next as Record<string, unknown>;
    } else {
      const fresh: Record<string, unknown> = {};
      obj[key] = fresh;
      obj = fresh;
    }
  }
  obj[parts[parts.length - 1]!] = value;
}

export function applyGraphTool(graph: FlowGraph, name: string, args: GraphToolArgs): GraphToolOutcome {
  let next: FlowGraph;
  let event: GraphEvent;
  let note: string;

  switch (name) {
    case "add_node": {
      const type = args.type as string;
      const block = getBlockType(type);
      if (!type || !block) {
        const known = Object.keys(BLOCK_TYPES).join(", ");
        return { ok: false, error: `Unknown block type "${type ?? ""}". Choose one of: ${known}`, hint: known.slice(0, 400) };
      }
      const node: FlowNode = {
        id: createNodeId(),
        type,
        name: (args.label as string | undefined)?.trim() || block.displayName,
        position: { x: typeof args.x === "number" ? args.x : 80, y: typeof args.y === "number" ? args.y : 120 },
        config: (args.config as Record<string, unknown> | undefined) ?? {},
        description: block.description,
      };
      next = { nodes: [...graph.nodes, node], edges: graph.edges };
      event = { kind: "node", nodeId: node.id, label: node.name };
      note = `added ${block.displayName}${node.name !== block.displayName ? ` named "${node.name}"` : ""}`;
      break;
    }

    case "delete_node": {
      const id = args.nodeId as string;
      const exists = graph.nodes.some((n) => n.id === id);
      if (!id || !exists) return { ok: false, error: `No node with id "${id}"` };
      const node = graph.nodes.find((n) => n.id === id)!;
      next = { nodes: graph.nodes.filter((n) => n.id !== id), edges: removeIncidentEdges(graph, id) };
      event = { kind: "delete", nodeId: id, label: node.name };
      note = `removed "${node.name}" and its connections`;
      break;
    }

    case "duplicate_node": {
      const id = args.nodeId as string;
      const src = graph.nodes.find((n) => n.id === id);
      if (!id || !src) return { ok: false, error: `No node with id "${id}"` };
      const copyNode: FlowNode = {
        ...src,
        id: createNodeId(),
        name: `${src.name ?? src.type} (copy)`,
        position: { x: src.position.x + 40, y: src.position.y + 40 },
      };
      next = { nodes: [...graph.nodes, copyNode], edges: graph.edges };
      event = { kind: "duplicate", nodeId: copyNode.id, label: copyNode.name };
      note = `duplicated "${src.name}" as "${copyNode.name}"`;
      break;
    }

    case "connect": {
      const source = args.source as string;
      const target = args.target as string;
      if (!source || !target) return { ok: false, error: "connect needs both source and target node ids" };
      if (source === target) return { ok: false, error: "A node cannot connect to itself" };
      if (!graph.nodes.some((n) => n.id === source)) return { ok: false, error: `No source node "${source}"` };
      if (!graph.nodes.some((n) => n.id === target)) return { ok: false, error: `No target node "${target}"` };
      const dup = graph.edges.some(
        (e) =>
          e.source === source &&
          e.target === target &&
          (e.sourceHandle ?? undefined) === (args.sourceHandle ?? undefined) &&
          (e.targetHandle ?? undefined) === (args.targetHandle ?? undefined),
      );
      if (dup) {
        const sourceNode = graph.nodes.find((n) => n.id === source)!;
        const targetNode = graph.nodes.find((n) => n.id === target)!;
        return { ok: false, error: `"${sourceNode.name}" is already connected to "${targetNode.name}"` };
      }
      const edge: FlowEdge = {
        id: createEdgeId(),
        source,
        target,
        ...(args.sourceHandle ? { sourceHandle: args.sourceHandle } : {}),
        ...(args.targetHandle ? { targetHandle: args.targetHandle } : {}),
      };
      next = { nodes: graph.nodes, edges: [...graph.edges, edge] };
      const srcName = graph.nodes.find((n) => n.id === source)!.name;
      const tgtName = graph.nodes.find((n) => n.id === target)!.name;
      event = { kind: "edge", edgeId: edge.id, nodeId: target };
      note = `connected "${srcName}" to "${tgtName}"`;
      break;
    }

    case "disconnect": {
      let edge: FlowEdge | undefined;
      if (args.edgeId) {
        edge = graph.edges.find((e) => e.id === args.edgeId);
        if (!edge) return { ok: false, error: `No edge with id "${args.edgeId}"` };
      } else {
        edge = graph.edges.find(
          (e) =>
            e.source === args.source &&
            e.target === args.target &&
            (e.sourceHandle ?? undefined) === (args.sourceHandle ?? undefined) &&
            (e.targetHandle ?? undefined) === (args.targetHandle ?? undefined),
        );
        if (!edge) {
          return { ok: false, error: `No edge between "${args.source}" and "${args.target}"` };
        }
      }
      next = { nodes: graph.nodes, edges: graph.edges.filter((e) => e.id !== edge!.id) };
      const srcName = graph.nodes.find((n) => n.id === edge!.source)?.name;
      const tgtName = graph.nodes.find((n) => n.id === edge!.target)?.name;
      event = { kind: "edge", edgeId: edge.id };
      note = `removed the connection${srcName && tgtName ? ` between "${srcName}" and "${tgtName}"` : ""}`;
      break;
    }

    case "set_prop": {
      const id = args.nodeId as string;
      const target = graph.nodes.find((n) => n.id === id);
      if (!id || !target) return { ok: false, error: `No node with id "${id}"` };
      const split = splitPropPath(args.path);
      if (!split) return { ok: false, error: "set_prop needs a path like \"config.timeout\" or \"label\"" };
      const value = args.value;
      if (split.kind === "name") {
        const label = String(value ?? "").trim();
        if (!label) return { ok: false, error: "label cannot be empty" };
        next = {
          nodes: graph.nodes.map((n) => (n.id === id ? { ...n, name: label } : n)),
          edges: graph.edges,
        };
        event = { kind: "rename", nodeId: id, label };
        note = `renamed "${target.name}" to "${label}"`;
      } else {
        const config = JSON.parse(JSON.stringify(target.config ?? {})) as Record<string, unknown>;
        deepSet(config, split.parts, value);
        next = { nodes: graph.nodes.map((n) => (n.id === id ? { ...n, config } : n)), edges: graph.edges };
        event = { kind: "prop", nodeId: id };
        note = `set ${split.parts.join(".")} to ${compactValue(value)} on "${target.name}"`;
      }
      break;
    }

    case "move_node": {
      const id = args.nodeId as string;
      const target = graph.nodes.find((n) => n.id === id);
      if (!id || !target) return { ok: false, error: `No node with id "${id}"` };
      const x = args.x;
      const y = args.y;
      if (typeof x !== "number" || typeof y !== "number") return { ok: false, error: "move_node needs x and y numbers" };
      next = {
        nodes: graph.nodes.map((n) => (n.id === id ? { ...n, position: { x, y } } : n)),
        edges: graph.edges,
      };
      event = { kind: "move", nodeId: id };
      note = `moved "${target.name}" to ${x}, ${y}`;
      break;
    }

    case "rename": {
      const id = args.nodeId as string;
      const target = graph.nodes.find((n) => n.id === id);
      if (!id || !target) return { ok: false, error: `No node with id "${id}"` };
      const label = (args.label as string | undefined)?.trim();
      if (!label) return { ok: false, error: "rename needs a label" };
      next = { nodes: graph.nodes.map((n) => (n.id === id ? { ...n, name: label } : n)), edges: graph.edges };
      event = { kind: "rename", nodeId: id, label };
      note = `renamed "${target.name}" to "${label}"`;
      break;
    }

    default:
      return { ok: false, error: `Unknown tool "${name}"` };
  }

  try {
    const validated = parseFlowGraph(next);
    return { ok: true, graph: validated, event, note };
  } catch (err) {
    return { ok: false, error: `Change would produce an invalid graph: ${err instanceof Error ? err.message : String(err)}` };
  }
}

function compactValue(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string") return value.length > 40 ? `"${value.slice(0, 40)}…"` : `"${value}"`;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return String(JSON.stringify(value)?.slice(0, 40) ?? "");
}

/** Read-only snapshot of the current graph for the model's context (`get_graph`). */
export function graphDigest(graph: FlowGraph): unknown {
  return {
    nodes: graph.nodes.map((n) => ({
      id: n.id,
      type: n.type,
      label: n.name,
      position: n.position,
      outputs: (getBlockType(n.type)?.outputNames ?? getBlockType(n.type)?.outputs) ?? ["main"],
    })),
    edges: graph.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle ?? undefined,
      targetHandle: e.targetHandle ?? undefined,
    })),
  };
}

export interface BuilderToolDef {
  name: string;
  description: string;
  schema: FunctionToolParam[];
}

const S = (name: string, type: FunctionToolParam["type"], description: string): FunctionToolParam => ({
  name,
  type,
  description,
});

/** The tool map handed to the builder model (rendered by describeTools). */
export const BUILDER_TOOL_DEFS: BuilderToolDef[] = [
  {
    name: "get_graph",
    description: "Return a snapshot of every block on the canvas (id, type, label, position) and every connection. Use this first to learn what is already there.",
    schema: [],
  },
  {
    name: "add_node",
    description:
      "Add a new block to the canvas. type must be an existing catalog block type (e.g. trigger_http_webhook, condition, ai, agent, http_request, run_code, delay, web_search). label names the block; x/y place it (optional).",
    schema: [
      S("type", "string", "catalog block type"),
      S("label", "string", "name shown on the canvas"),
      S("x", "number", "horizontal position"),
      S("y", "number", "vertical position"),
    ],
  },
  {
    name: "connect",
    description: "Wire one block's output to another block's input. Use source and target node ids; connect only blocks that already exist.",
    schema: [
      S("source", "string", "source node id"),
      S("target", "string", "target node id"),
      S("sourceHandle", "string", "output port (e.g. true/false)"),
      S("targetHandle", "string", "input port (e.g. main or a parameter name)"),
    ],
  },
  {
    name: "disconnect",
    description: "Remove an existing connection. Give edgeId, or source+target (with optional handles).",
    schema: [
      S("edgeId", "string", "connection id"),
      S("source", "string", "source node id"),
      S("target", "string", "target node id"),
    ],
  },
  {
    name: "set_prop",
    description:
      "Set a property on an existing block. path is a dotted path like \"config.timeout\" or \"config.model\", or \"label\" to rename. value is the parsed value (number, string, boolean, object).",
    schema: [
      S("nodeId", "string", "target node id"),
      S("path", "string", "property path (config.<name> or label)"),
      S("value", "any", "the value to set"),
    ],
  },
  {
    name: "rename",
    description: "Rename an existing block.",
    schema: [S("nodeId", "string", "target node id"), S("label", "string", "new name")],
  },
  {
    name: "move_node",
    description: "Reposition an existing block to an absolute x/y coordinate.",
    schema: [S("nodeId", "string", "target node id"), S("x", "number", "x coordinate"), S("y", "number", "y coordinate")],
  },
  {
    name: "delete_node",
    description: "Remove a block and its connections.",
    schema: [S("nodeId", "string", "target node id")],
  },
  {
    name: "duplicate_node",
    description: "Copy an existing block (offset automatically).",
    schema: [S("nodeId", "string", "target node id")],
  },
  {
    name: "test_node",
    description: "Run a single block for real and report whether it passed. nodeId is required.",
    schema: [S("nodeId", "string", "node to test")],
  },
  {
    name: "run_flow",
    description: "Start a test run of the whole flow with the current draft and report pass/fail when it finishes.",
    schema: [],
  },
  {
    name: "undo",
    description: "Undo the last canvas change made by the user or the agent.",
    schema: [],
  },
  {
    name: "redo",
    description: "Redo the last undone canvas change.",
    schema: [],
  },
  {
    name: "save_flow",
    description: "Persist the current draft to the flow (same as hitting Save).",
    schema: [],
  },
];