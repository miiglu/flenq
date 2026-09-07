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
  // Natural-language aliases the model tends to use instead of the canonical
  // names above; normalizeArgs maps them before any tool runs.
  node?: string;
  nodeLabel?: string;
  targetNode?: string;
  from?: string;
  to?: string;
  edge?: string;
  prop?: string;
  property?: string;
  newName?: string;
  newLabel?: string;
  name?: string;
}

function removeIncidentEdges(graph: FlowGraph, nodeId: string): FlowEdge[] {
  return graph.edges.filter((e) => e.source !== nodeId && e.target !== nodeId);
}

/** Collect the canonical or aliased node reference the model may have used. */
function nodeRefOf(args: GraphToolArgs): unknown {
  return args.nodeId ?? args.node ?? args.nodeLabel ?? args.targetNode;
}

function canvasNames(graph: FlowGraph): string {
  const names = graph.nodes.map((n) => n.name ?? n.type);
  return names.length ? names.join(", ") : "(empty canvas)";
}

/** Resolve a node reference that may be an id OR a visible label (case-insensitive
 *  exact, then single-match substring) so the model can address blocks by the
 *  label it sees on the canvas — ids are UUIDs models can't reliably recall. */
function resolveNodeRef(graph: FlowGraph, ref: unknown): { ok: true; node: FlowNode } | { ok: false; error: string } {
  const raw = ref;
  const s = raw === undefined || raw === null ? "" : String(raw).trim();
  if (!s) return { ok: false, error: `No block specified — pass its id or label. Blocks on the canvas: ${canvasNames(graph)}` };
  const byId = graph.nodes.find((n) => n.id === s);
  if (byId) return { ok: true, node: byId };
  const lower = s.toLowerCase();
  const byLabel = graph.nodes.filter((n) => (n.name ?? n.type ?? "").toLowerCase() === lower);
  if (byLabel.length === 1) return { ok: true, node: byLabel[0]! };
  if (byLabel.length > 1)
    return { ok: false, error: `Several blocks are named "${s}" — pass the id instead. Blocks on the canvas: ${canvasNames(graph)}` };
  const bySubstring = graph.nodes.filter((n) => (n.name ?? n.type ?? "").toLowerCase().includes(lower));
  if (bySubstring.length === 1) return { ok: true, node: bySubstring[0]! };
  return { ok: false, error: `No block matches "${s}". Blocks on the canvas: ${canvasNames(graph)}` };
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
      const resolved = resolveNodeRef(graph, nodeRefOf(args));
      if (!resolved.ok) return resolved;
      const node = resolved.node;
      next = { nodes: graph.nodes.filter((n) => n.id !== node.id), edges: removeIncidentEdges(graph, node.id) };
      event = { kind: "delete", nodeId: node.id, label: node.name };
      note = `removed "${node.name}" and its connections`;
      break;
    }

    case "duplicate_node": {
      const resolved = resolveNodeRef(graph, nodeRefOf(args));
      if (!resolved.ok) return resolved;
      const src = resolved.node;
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
      const src = resolveNodeRef(graph, args.source ?? args.from);
      if (!src.ok) return src;
      const tgt = resolveNodeRef(graph, args.target ?? args.to);
      if (!tgt.ok) return tgt;
      const source = src.node.id;
      const target = tgt.node.id;
      if (source === target) return { ok: false, error: "A node cannot connect to itself" };
      const dup = graph.edges.some(
        (e) =>
          e.source === source &&
          e.target === target &&
          (e.sourceHandle ?? undefined) === (args.sourceHandle ?? undefined) &&
          (e.targetHandle ?? undefined) === (args.targetHandle ?? undefined),
      );
      if (dup) return { ok: false, error: `"${src.node.name}" is already connected to "${tgt.node.name}"` };
      const edge: FlowEdge = {
        id: createEdgeId(),
        source,
        target,
        ...(args.sourceHandle ? { sourceHandle: args.sourceHandle } : {}),
        ...(args.targetHandle ? { targetHandle: args.targetHandle } : {}),
      };
      next = { nodes: graph.nodes, edges: [...graph.edges, edge] };
      event = { kind: "edge", edgeId: edge.id, nodeId: target, label: tgt.node.name };
      note = `connected "${src.node.name}" to "${tgt.node.name}"`;
      break;
    }

    case "disconnect": {
      let edge: FlowEdge | undefined;
      const edgeId = args.edgeId ?? args.edge;
      if (edgeId) {
        edge = graph.edges.find((e) => e.id === edgeId);
        if (!edge) return { ok: false, error: `No edge with id "${String(edgeId)}"` };
      } else {
        const src = resolveNodeRef(graph, args.source ?? args.from);
        if (!src.ok) return src;
        const tgt = resolveNodeRef(graph, args.target ?? args.to);
        if (!tgt.ok) return tgt;
        edge = graph.edges.find(
          (e) =>
            e.source === src.node.id &&
            e.target === tgt.node.id &&
            (e.sourceHandle ?? undefined) === (args.sourceHandle ?? undefined) &&
            (e.targetHandle ?? undefined) === (args.targetHandle ?? undefined),
        );
        if (!edge) return { ok: false, error: `No edge between "${src.node.name}" and "${tgt.node.name}"` };
      }
      next = { nodes: graph.nodes, edges: graph.edges.filter((e) => e.id !== edge!.id) };
      const srcName = graph.nodes.find((n) => n.id === edge!.source)?.name;
      const tgtName = graph.nodes.find((n) => n.id === edge!.target)?.name;
      event = { kind: "edge", edgeId: edge.id };
      note = `removed the connection${srcName && tgtName ? ` between "${srcName}" and "${tgtName}"` : ""}`;
      break;
    }

    case "set_prop": {
      const resolved = resolveNodeRef(graph, nodeRefOf(args));
      if (!resolved.ok) return resolved;
      const target = resolved.node;
      const split = splitPropPath(args.path ?? args.prop ?? args.property);
      if (!split) return { ok: false, error: "set_prop needs a path like \"config.model\" (or \"model\") or \"label\"" };
      const value = args.value;
      if (split.kind === "name") {
        const label = String(value ?? "").trim();
        if (!label) return { ok: false, error: "label cannot be empty" };
        next = {
          nodes: graph.nodes.map((n) => (n.id === target.id ? { ...n, name: label } : n)),
          edges: graph.edges,
        };
        event = { kind: "rename", nodeId: target.id, label };
        note = `renamed "${target.name}" to "${label}"`;
      } else {
        const config = JSON.parse(JSON.stringify(target.config ?? {})) as Record<string, unknown>;
        deepSet(config, split.parts, value);
        next = { nodes: graph.nodes.map((n) => (n.id === target.id ? { ...n, config } : n)), edges: graph.edges };
        event = { kind: "prop", nodeId: target.id };
        note = `set ${split.parts.join(".")} to ${compactValue(value)} on "${target.name}"`;
      }
      break;
    }

    case "move_node": {
      const resolved = resolveNodeRef(graph, nodeRefOf(args));
      if (!resolved.ok) return resolved;
      const target = resolved.node;
      const x = args.x;
      const y = args.y;
      if (typeof x !== "number" || typeof y !== "number") return { ok: false, error: "move_node needs x and y numbers" };
      next = {
        nodes: graph.nodes.map((n) => (n.id === target.id ? { ...n, position: { x, y } } : n)),
        edges: graph.edges,
      };
      event = { kind: "move", nodeId: target.id };
      note = `moved "${target.name}" to ${x}, ${y}`;
      break;
    }

    case "rename": {
      const resolved = resolveNodeRef(graph, nodeRefOf(args));
      if (!resolved.ok) return resolved;
      const target = resolved.node;
      const label = (args.label ?? args.newName ?? args.newLabel ?? args.name) as string | undefined;
      const trimmed = label?.trim();
      if (!trimmed) return { ok: false, error: "rename needs a label" };
      next = { nodes: graph.nodes.map((n) => (n.id === target.id ? { ...n, name: trimmed } : n)), edges: graph.edges };
      event = { kind: "rename", nodeId: target.id, label: trimmed };
      note = `renamed "${target.name}" to "${trimmed}"`;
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

/** Read-only snapshot of the current graph for the model's context (`get_graph`
 *  and the system prompt digest). Config values are compacted (not truncated
 *  crudely) so the model can see which properties exist and what they hold —
 *  otherwise it can't name a property path on first try. */
export function graphDigest(graph: FlowGraph): unknown {
  return {
    nodes: graph.nodes.map((n) => ({
      id: n.id,
      type: n.type,
      label: n.name,
      position: n.position,
      config: Object.fromEntries(
        Object.entries(n.config ?? {}).map(([k, v]) => [k, compactDigestValue(v)]),
      ),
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

/** Bytes-conscious but still informative: scalars as-is, strings/JSON capped. */
function compactDigestValue(value: unknown): unknown {
  if (value === null || typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value === "string") return value.length > 80 ? `${value.slice(0, 80)}…` : value;
  const json = JSON.stringify(value);
  return json && json.length > 120 ? `${json.slice(0, 120)}…` : json;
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
    description:
      "Wire one block's output to another block's input. source and target can be a block id OR its visible label (e.g. \"AI Agent\").",
    schema: [
      S("source", "string", "source node id or label"),
      S("target", "string", "target node id or label"),
      S("sourceHandle", "string", "output port (e.g. true/false)"),
      S("targetHandle", "string", "input port (e.g. main or a parameter name)"),
    ],
  },
  {
    name: "disconnect",
    description: "Remove an existing connection. Give edgeId, or source+target (with optional handles) as ids or labels.",
    schema: [
      S("edgeId", "string", "connection id"),
      S("source", "string", "source node id or label"),
      S("target", "string", "target node id or label"),
    ],
  },
  {
    name: "set_prop",
    description:
      "Set a property on an existing block. nodeId can be the block's id or its visible label. path is the config key shown in the graph snapshot — use the bare config key (e.g. \"model\", \"timeout\") or dotted \"config.model\". use \"label\" to rename. value is the parsed value (number, string, boolean, object).",
    schema: [
      S("nodeId", "string", "target node id or label"),
      S("path", "string", "config key to set (e.g. model) or label to rename"),
      S("value", "any", "the value to set"),
    ],
  },
  {
    name: "rename",
    description: "Rename an existing block. nodeId can be the block's id or its visible label.",
    schema: [S("nodeId", "string", "target node id or label"), S("label", "string", "new name")],
  },
  {
    name: "move_node",
    description: "Reposition an existing block to an absolute x/y coordinate.",
    schema: [S("nodeId", "string", "target node id"), S("x", "number", "x coordinate"), S("y", "number", "y coordinate")],
  },
  {
    name: "delete_node",
    description: "Remove a block and its connections. nodeId can be the block's id or its visible label.",
    schema: [S("nodeId", "string", "target node id or label")],
  },
  {
    name: "duplicate_node",
    description: "Copy an existing block (offset automatically). nodeId can be the block's id or its visible label.",
    schema: [S("nodeId", "string", "target node id or label")],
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