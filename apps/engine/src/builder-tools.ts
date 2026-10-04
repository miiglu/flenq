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
  resolveLoadedOptions,
  type FlowEdge,
  type FlowGraph,
  type FlowNode,
  type Property,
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
  near?: string;
  where?: string;
  source?: string;
  target?: string;
  sourceHandle?: string;
  targetHandle?: string;
  path?: string;
  value?: unknown;
  config?: Record<string, unknown>;
  tool?: unknown;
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
  // write_code args
  code?: string;
  language?: string;
}

function removeIncidentEdges(graph: FlowGraph, nodeId: string): FlowEdge[] {
  return graph.edges.filter((e) => e.source !== nodeId && e.target !== nodeId);
}

/** A canvas slot that doesn't stack over an existing node. The model almost
 *  never passes coordinates (it has no sense of layout), so auto-added nodes
 *  must cascade deterministically instead of landing on top of each other at
 *  the hardcoded (80,120) default. Instead of a blind grid sweep, placement is
 *  ARCHITECTURAL: the canvas reads left→right like a plumbing diagram, so a
 *  new block lands where it belongs relative to the flow, not just in the next
 *  empty cell. */
const BLOCK_STEP_X = 340;
const BLOCK_STEP_Y = 170;
const LEFT_COLUMN_X = 80;
const TOP_Y = 120;

/** Source blocks (no inputs) only fire or hold the flow at its start — they
 *  don't sit mid-pipeline, so they need their own lane on the left. */
function isSourceBlock(type: string): boolean {
  const block = getBlockType(type);
  return !block || (block.inputs?.length ?? 0) === 0;
}

function slotCollides(graph: FlowGraph, x: number, y: number, w: number, h: number): boolean {
  return graph.nodes.some(
    (n) => Math.abs(n.position.x - x) < w / 2 && Math.abs(n.position.y - y) < h / 2,
  );
}

export type PlotSide = "right" | "below" | "above" | "left";

interface NextSlotOpts {
  type?: string;
  anchorId?: string;
  side?: PlotSide;
}

/** Place relative to an anchor node, walking the lane until a free slot.
 *  "below"/"above" keep the anchor's column so branches stack vertically under
 *  their decision; "right"/"left" create a new column on the flow's spine. */
function placeRelativeTo(graph: FlowGraph, anchor: FlowNode, side: PlotSide, w: number, h: number): { x: number; y: number } {
  let cx: number;
  let cy: number;
  let dx: number;
  let dy: number;
  switch (side) {
    case "below":
      cx = anchor.position.x + 20;
      cy = anchor.position.y + BLOCK_STEP_Y;
      dx = 0;
      dy = BLOCK_STEP_Y;
      break;
    case "above":
      cx = anchor.position.x;
      cy = anchor.position.y - BLOCK_STEP_Y;
      dx = 0;
      dy = -BLOCK_STEP_Y;
      break;
    case "left":
      cx = anchor.position.x - BLOCK_STEP_X;
      cy = anchor.position.y;
      dx = -BLOCK_STEP_X;
      dy = 0;
      break;
    case "right":
    default:
      cx = anchor.position.x + BLOCK_STEP_X;
      cy = anchor.position.y;
      dx = 0;
      dy = BLOCK_STEP_Y;
      break;
  }
  for (let i = 0; i < 40; i++) {
    const x = cx + dx * i;
    const y = cy + dy * i;
    if (!slotCollides(graph, x, y, w, h)) return { x, y };
  }
  return { x: cx, y: cy };
}

function nextSlot(graph: FlowGraph, opts: NextSlotOpts = {}): { x: number; y: number } {
  const w = 280;
  const h = 120;

  if (graph.nodes.length === 0) return { x: LEFT_COLUMN_X, y: TOP_Y };

  if (opts.anchorId) {
    const anchor = graph.nodes.find((n) => n.id === opts.anchorId);
    if (anchor && opts.side) return placeRelativeTo(graph, anchor, opts.side, w, h);
  }

  // Source blocks begin the flow: stack them top-left in the left-hand lane,
  // each new source below the previous one.
  if (opts.type && isSourceBlock(opts.type)) {
    const sources = graph.nodes.filter((n) => isSourceBlock(n.type));
    const baseY = sources.length ? Math.max(...sources.map((n) => n.position.y)) + BLOCK_STEP_Y : TOP_Y;
    for (let i = 0; i < 24; i++) {
      const y = baseY + i * BLOCK_STEP_Y;
      if (!slotCollides(graph, LEFT_COLUMN_X, y, w, h)) return { x: LEFT_COLUMN_X, y };
    }
    return { x: LEFT_COLUMN_X, y: baseY };
  }

  // Downstream: continue the pipeline to the right of the rightmost node,
  // aligned to its row so the flow keeps reading left→right.
  const rightmost = graph.nodes.reduce((a, b) => (b.position.x > a.position.x ? b : a));
  const x = rightmost.position.x + BLOCK_STEP_X;
  const y0 = rightmost.position.y;
  for (let i = 0; i < 24; i++) {
    const y = y0 + i * BLOCK_STEP_Y;
    if (!slotCollides(graph, x, y, w, h)) return { x, y };
  }
  return { x, y: y0 };
}

const MAX_CODE_CHARS = 40_000;

function pairOf(open: string): string {
  return open === "{" ? "}" : open === "(" ? ")" : open === "[" ? "]" : "}";
}

/** Workers-safe syntax pre-check (no eval/`new Function` — forbidden in
 *  workerd). Lexes the body into string/comment vs code and balances
 *  (), [], {} pairs. Catches the classes of errors QuickJS would reject
 *  (unbalanced delimiters, unterminated strings/templates/comments); the full
 *  compile still happens at test_node/run time. */
export function checkJsBalance(code: string): { ok: true } | { ok: false; message: string } {
  type Mode = "code" | "line" | "block" | "str" | "tpl";
  let mode: Mode = "code";
  let quote = '"';
  const stack: string[] = [];
  for (let i = 0; i < code.length; i++) {
    const c = code[i]!;
    const next = code[i + 1];
    switch (mode) {
      case "code":
        if (c === "/" && next === "/") mode = "line";
        else if (c === "/" && next === "*") {
          mode = "block";
          i++;
        } else if (c === '"' || c === "'") {
          mode = "str";
          quote = c;
        } else if (c === "`") {
          mode = "tpl";
        } else if (c === "{") stack.push("{");
        else if (c === "(") stack.push("(");
        else if (c === "[") stack.push("[");
        else if (c === "}" || c === ")" || c === "]") {
          const open = stack.pop();
          if (!open || pairOf(open) !== c) {
            return { ok: false, message: `mismatched "${c}"${open ? ` (opened by "${open}")` : ""} at position ${i}` };
          }
        }
        break;
      case "line":
        if (c === "\n") mode = "code";
        break;
      case "block":
        if (c === "*" && next === "/") {
          mode = "code";
          i++;
        }
        break;
      case "str":
        if (c === "\\") i++;
        else if (c === quote) mode = "code";
        else if (c === "\n") return { ok: false, message: "unterminated string literal" };
        break;
      case "tpl":
        if (c === "\\") i++;
        else if (c === "`") mode = "code";
        break;
    }
  }
  if (mode === "str") return { ok: false, message: "unterminated string literal" };
  if (mode === "tpl") return { ok: false, message: "unterminated template literal" };
  if (mode === "block") return { ok: false, message: "unterminated block comment" };
  if (stack.length) return { ok: false, message: `${stack.length} unclosed paren/brace (${stack.join("")})` };
  return { ok: true };
}

/** Collect the canonical or aliased node reference the model may have used. */
export function nodeRefOf(args: GraphToolArgs): unknown {
  return args.nodeId ?? args.node ?? args.nodeLabel ?? args.targetNode;
}

function canvasNames(graph: FlowGraph): string {
  const names = graph.nodes.map((n) => n.name ?? n.type);
  return names.length ? names.join(", ") : "(empty canvas)";
}

/** Resolve a node reference that may be an id OR a visible label (case-insensitive
 *  exact, then single-match substring) so the model can address blocks by the
 *  label it sees on the canvas — ids are UUIDs models can't reliably recall.
 *  When no ref is given, a single-block canvas is unambiguously the target;
 *  with several blocks the error names them so the model asks the user which. */
export function resolveNodeRef(graph: FlowGraph, ref: unknown): { ok: true; node: FlowNode; inferred?: boolean } | { ok: false; error: string } {
  const s = ref === undefined || ref === null ? "" : String(ref).trim();
  if (!s) {
    if (graph.nodes.length === 1) return { ok: true, node: graph.nodes[0]!, inferred: true };
    if (graph.nodes.length === 0) return { ok: false, error: "The canvas is empty — nothing to target yet, say what to add." };
    return { ok: false, error: `Which block do you mean? Blocks on the canvas: ${canvasNames(graph)} — or add a new one.` };
  }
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
      let placed: { x: number; y: number };
      if (typeof args.x === "number" && typeof args.y === "number") {
        placed = { x: args.x, y: args.y };
      } else {
        const side = (["right", "below", "above", "left"] as const).includes((args.where ?? "") as PlotSide)
          ? (args.where as PlotSide)
          : undefined;
        const near = args.near ? resolveNodeRef(graph, args.near) : null;
        placed = nextSlot(graph, {
          type,
          anchorId: near?.ok ? near.node.id : undefined,
          side: side && near?.ok ? side : undefined,
        });
      }
      const node: FlowNode = {
        id: createNodeId(),
        type,
        name: (args.label as string | undefined)?.trim() || block.displayName,
        position: placed,
        config: (args.config as Record<string, unknown> | undefined) ?? {},
        description: block.description,
      };
      next = { nodes: [...graph.nodes, node], edges: graph.edges };
      event = { kind: "node", nodeId: node.id, label: node.name };
      const where = args.near ? ` ${args.near}` : "";
      note = `added ${block.displayName}${node.name !== block.displayName ? ` named "${node.name}"` : ""}${where ? ` near "${args.near}"` : ""}`;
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

      const srcBlock = getBlockType(src.node.type);
      const tgtBlock = getBlockType(tgt.node.type);
      // Target input ports. blocks with `inputs: []` (memory, chat_input,
      // triggers, condition?) are SOURCES: they have no target handle, so any
      // edge aimed at them fails client-side (#008). Reject clearly instead.
      const tgtInputs = tgtBlock?.inputs ?? ["main"];
      if (tgtInputs.length === 0) {
        return {
          ok: false,
          error: `"${tgt.node.name}" is a source block (${tgt.node.type}) and has no inputs — connect INTO it the other way round (end a previous block's edge at its output instead).`,
        };
      }
      // Source output ports. Switch blocks render per-case handles dynamically,
      // so skip strict validation there and accept the model's chosen case name
      // (defaulting to `default` when it seems to point at the fallback path).
      const isSwitch = src.node.type === "switch";
      const srcOutputs = srcBlock?.outputNames ?? srcBlock?.outputs ?? ["main"];
      let sourceHandle = args.sourceHandle;
      if (sourceHandle && !isSwitch && !srcOutputs.includes(sourceHandle)) {
        return {
          ok: false,
          error: `"${src.node.name}" has no output called "${sourceHandle}". Its outputs: ${srcOutputs.join(", ")}.`,
        };
      }
      if (!sourceHandle) sourceHandle = srcOutputs[0] ?? "main";
      let targetHandle = args.targetHandle;
      if (targetHandle && !tgtInputs.includes(targetHandle)) {
        return {
          ok: false,
          error: `"${tgt.node.name}" has no input called "${targetHandle}". Its inputs: ${tgtInputs.join(", ")}.`,
        };
      }
      if (!targetHandle) targetHandle = tgtInputs[0] ?? "main";
      const dup = graph.edges.some(
        (e) =>
          e.source === source &&
          e.target === target &&
          (e.sourceHandle ?? undefined) === sourceHandle &&
          (e.targetHandle ?? undefined) === targetHandle,
      );
      if (dup) return { ok: false, error: `"${src.node.name}" is already connected to "${tgt.node.name}"` };
      const edge: FlowEdge = {
        id: createEdgeId(),
        source,
        target,
        sourceHandle,
        targetHandle,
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
            (args.sourceHandle ? e.sourceHandle === args.sourceHandle : true) &&
            (args.targetHandle ? e.targetHandle === args.targetHandle : true),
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

    case "add_tool": {
      const resolved = resolveNodeRef(graph, nodeRefOf(args));
      if (!resolved.ok) return resolved;
      const target = resolved.node;
      const def = getBlockType(target.type);
      const toolsProp = def?.properties.find((p) => p.type === "collection" && p.name === "tools");
      if (!toolsProp) {
        return {
          ok: false,
          error: `"${target.name}" (${target.type}) has no tools collection — add_tool targets an AI Agent block`,
        };
      }
      const tool = args.tool;
      const current: unknown[] = Array.isArray((target.config ?? {}).tools) ? ((target.config as Record<string, unknown>).tools as unknown[]) : [];
      let entry: unknown;
      let keyForDedupe: string;
      if (typeof tool === "string") {
        if (!getBlockType(tool)) {
          return {
            ok: false,
            error: `"${tool}" is not a catalog block type. Known types include ${Object.keys(BLOCK_TYPES).slice(0, 14).join(", ")}…`,
            hint: `A block tool is a block type string (e.g. "web_search"). A callable is {name, subFlow}.`,
          };
        }
        entry = tool;
        keyForDedupe = tool;
      } else if (tool && typeof tool === "object") {
        const o = tool as Record<string, unknown>;
        const name = typeof o.name === "string" && o.name ? o.name : undefined;
        const subFlow = typeof o.subFlow === "string" && o.subFlow ? o.subFlow : undefined;
        if (!name || !/^[a-zA-Z0-9_-]+$/.test(name)) {
          return { ok: false, error: "a callable tool needs {name, subFlow} where name is a slug (letters, digits, _, -)" };
        }
        if (!subFlow) return { ok: false, error: "a callable tool is {name, subFlow} — give the saved sub-flow id too" };
        entry = { ...o };
        keyForDedupe = `${name}|${subFlow}`;
      } else {
        return { ok: false, error: "add_tool needs the tool: a block type string, or an object {name, subFlow} for a callable sub-flow" };
      }
      const exists = (current as unknown[]).some((item) => {
        if (typeof item === "string") return item === keyForDedupe;
        if (item && typeof item === "object") {
          const io = item as Record<string, unknown>;
          return (io.name ?? io.blockType ?? io.type ?? io.value ?? `|${io.subFlow ?? ""}`) === keyForDedupe;
        }
        return false;
      });
      if (exists) return { ok: false, error: `"${target.name}" already has that tool` };
      const config = { ...(target.config ?? {}), tools: [...current, entry] };
      next = { nodes: graph.nodes.map((n) => (n.id === target.id ? { ...n, config } : n)), edges: graph.edges };
      event = { kind: "prop", nodeId: target.id };
      note = `added the ${typeof tool === "string" ? `"${tool}" block` : `"${keyForDedupe.split("|")[0]}" sub-flow`} tool to "${target.name}"`;
      break;
    }

    case "set_prop": {
      const resolved = resolveNodeRef(graph, nodeRefOf(args));
      if (!resolved.ok) return resolved;
      const target = resolved.node;
      const split = splitPropPath(args.path ?? args.prop ?? args.property);
      if (!split) return { ok: false, error: "set_prop needs a path like \"config.model\" (or \"model\") or \"label\"" };
      let value = args.value;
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
        // A brand-new key that the block doesn't declare is almost always the
        // model guessing a property name — reject with the block's actual
        // properties so it can ask the user instead of writing phantoms.
        const def = getBlockType(target.type);
        const topKey = split.parts[0];
        if (typeof topKey === "string") {
          const declared = def?.properties.some((p) => p.name === topKey && p.type !== "notice");
          const alreadySet = (target.config as Record<string, unknown> | undefined)?.[topKey] !== undefined;
          const menu = (def?.properties ?? []).filter((p) => p.type !== "notice").map((p) => p.name);
          if (!declared && !alreadySet && menu.length > 0) {
            return {
              ok: false,
              error: `"${topKey}" is not a property of "${target.name}". Available properties: ${menu.join(", ")}`,
              hint: menu.slice(0, 8).join(", "),
            };
          }
        }
        // Option-typed properties with a static list only accept one of their
        // allowed values — reject early with the list in the error so the model
        // (and the user, via the observation) hears what it can actually pick.
        if (typeof topKey === "string") {
          const prop = def?.properties.find((p) => p.type === "options" && p.name === topKey);
          if (prop?.type === "options" && prop.options?.length) {
            const allowed = prop.options.map((o) => o.value);
            if (typeof value === "string" && !allowed.includes(value)) {
              return {
                ok: false,
                error: `"${topKey}" must be one of: ${allowed.join(", ")} — got "${value}"`,
                hint: allowed.slice(0, 8).join(", "),
              };
            }
          }
        }
        // Loader-driven pickers (provider, model, channel, connection) must
        // match an EXACT registry value too. The old behavior stored whatever
        // string the model invented → the picker showed nothing and the field
        // looked unchanged. Reject instead, with the real list in the message.
        if (typeof topKey === "string") {
          const prop = def?.properties.find((p) => p.type === "options" && p.name === topKey);
          if (prop?.type === "options" && prop.loadOptionsMethod) {
            const allowed = resolveLoadedOptions(prop.loadOptionsMethod, target.config as Record<string, unknown>).map((o) => o.value);
            if (allowed.length && typeof value === "string" && !allowed.includes(value)) {
              return {
                ok: false,
                error: `"${topKey}" must be exactly one of: ${allowed.join(", ")} — got "${value}"`,
                hint: allowed.slice(0, 10).join(", "),
              };
            }
          }
        }
        // Number-typed properties declare a legal [min, max]; clamp out-of-range
        // writes to the cadence of the pickers (the executors clamp at run time
        // too, so this just keeps the on-canvas value honest).
        if (typeof topKey === "string" && typeof value === "number") {
          const numProp = def?.properties.find((p) => p.type === "number" && p.name === topKey);
          if (numProp?.type === "number") {
            const min = typeof numProp.min === "number" ? numProp.min : -Infinity;
            const max = typeof numProp.max === "number" ? numProp.max : Infinity;
            if (value < min || value > max) {
              value = Math.min(max, Math.max(min, value));
            }
          }
        }
        // Structured properties (If conditions, Switch cases) are whole-object
        // grammar. Some models serialize them as JSON strings; if so, parse the
        // string back to a real object so the canvas renders and the executor
        // evaluates it — a stored string is invisible in the UI and always false.
        if (typeof topKey === "string" && typeof value === "string") {
          const propType = def?.properties.find((p) => p.name === topKey)?.type;
          if (propType === "filter" || propType === "switch") {
            try {
              const parsed: unknown = JSON.parse(value);
              if (parsed && typeof parsed === "object") value = parsed;
            } catch {
              // Not JSON — leave the string; the declared-property check above
              // already validated the key, the value is almost certainly a binding.
            }
          }
        }
        const config = JSON.parse(JSON.stringify(target.config ?? {})) as Record<string, unknown>;
        deepSet(config, split.parts, value);
        next = { nodes: graph.nodes.map((n) => (n.id === target.id ? { ...n, config } : n)), edges: graph.edges };
        event = { kind: "prop", nodeId: target.id };
        note = `set ${split.parts.join(".")} to ${compactValue(value)} on "${target.name}"`;
      }
      break;
    }

    case "write_code": {
      const resolved = resolveNodeRef(graph, nodeRefOf(args));
      if (!resolved.ok) return resolved;
      const target = resolved.node;
      if (target.type !== "run_code") {
        const scripts = graph.nodes.filter((n) => n.type === "run_code").map((n) => n.name ?? n.type);
        return {
          ok: false,
          error: `"${target.name}" is not a Custom Script block — write_code targets run_code blocks${scripts.length ? ` on this canvas: ${scripts.join(", ")}` : ""}`,
        };
      }
      const lang = (args.language ?? "js") as string;
      if (["js", "javascript"].includes(lang.trim().toLowerCase()) === false) {
        return { ok: false, error: "write_code only supports JavaScript (js) for Custom Script blocks" };
      }
      const code = typeof args.code === "string" ? args.code : null;
      if (!code || !code.trim()) return { ok: false, error: "write_code needs the code text to write" };
      if (code.length > MAX_CODE_CHARS) return { ok: false, error: `code is too long (${code.length} chars, max ${MAX_CODE_CHARS})` };
      const check = checkJsBalance(code);
      if (!check.ok) return { ok: false, error: `code has a syntax problem: ${check.message}` };
      const config = { ...(target.config ?? {}), code };
      next = { nodes: graph.nodes.map((n) => (n.id === target.id ? { ...n, config } : n)), edges: graph.edges };
      const lines = code.trim().split("\n").length;
      event = { kind: "prop", nodeId: target.id };
      note = `wrote ${lines} ${lines === 1 ? "line" : "lines"} of code into "${target.name}"`;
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

/** Loader-driven option properties the model can't query at runtime — expand
 *  the canonical registry (catalog/model-options) into the EXACT picker values
 *  so the model sets real ids instead of inventing strings (the "change the
 *  model → 'new model'" failure). Provider-scoped lists resolve against the
 *  block's current config so a model really does belong to its provider. */
function optionsHintFor(prop: Property, config: Record<string, unknown> | undefined): string {
  if (prop.type !== "options") return "";
  if (prop.options?.length) return prop.options.map((o) => o.value).join(", ");
  if (!prop.loadOptionsMethod) return "";
  const list = resolveLoadedOptions(prop.loadOptionsMethod, config);
  if (!list.length) return `one of the "${prop.loadOptionsMethod}" picker values`;
  const values = list.map((o) => o.value).join(", ");
  if (prop.loadOptionsMethod === "aiModels" || prop.loadOptionsMethod === "imageModels" || prop.loadOptionsMethod === "imageGenModels") {
    return `a model FOR the selected provider — ${values}`;
  }
  if (prop.loadOptionsMethod === "connections") {
    return `one of the CONNECTED databases — ${values}`;
  }
  return values;
}

/** Shape guidance for structured (filter/switch/datetime) properties — the
 *  model must emit the whole object via set_prop, so it needs the exact grammar
 *  (option pickers can't cover a nested condition tree). */
const STRUCTURE_HINTS: Record<string, string> = {
  filter:
    '{"combinator":"and"|"or", "options":{"caseSensitive":boolean,"typeValidation":"strict"|"loose","version":1}, "conditions":[{"leftValue":<string|number|boolean — may be a {{ step.<id>.<field> }} binding>, "operator":{"type":"string"|"number"|"boolean"|"array"|"object"|"dateTime"|"any","operation":one of equals, notEquals, contains, notContains, startsWith, notStartsWith, endsWith, notEndsWith, regex, notRegex, gt, lt, gte, lte, after, before, afterOrEquals, beforeOrEquals, empty, notEmpty, true, false, lengthEquals, lengthGt, lengthLt}, "rightValue":any}]}',
  switch:
    '{"cases":[{"name":"<unique handle label>","condition":<same If-conditions grammar>}], "default":"default"} — first matching case wins; unmatched routes to the default handle',
  datetime: "an epoch-milliseconds number since Unix epoch",
};

/** Per-property object shapes for Telegram Out config fields (voice + text
 *  builders pass these to set_prop so a whole valid object lands first try). */
const OBJECT_PROP_HINTS: Record<string, string> = {
  keyboard:
    '{"inline":true,"rows":[[{"text":"Yes","callback_data":"yes"}]]} — rows is an array of button rows (≤100 buttons, text 1–64 chars, callback_data ≤64 bytes); inline buttons may carry callback_data or url and their taps arrive as callback_query events. Reply keyboards use {"inline":false,"rows":[[{"text":"Hi"}]],"mode":"markup"|"force"|"remove"}. On an edit, {"inline":true,"rows":[]} strips the buttons.',
  pollConfig:
    '{"question":"Lunch?","options":["Pizza","Sushi"],"isAnonymous":false} — options is 2–10 strings; optional isQuiz, allowsMultipleAnswers, openPeriod (seconds, 5–86400). Only used when Reply type = Send poll; votes arrive as poll_answer events.',
  contactConfig:
    '{"phoneNumber":"+15551234567","firstName":"Ada"} — optional lastName, vcard. Only used when Reply type = Send contact.',
  locationConfig:
    '{"latitude":51.5007,"longitude":-0.1246} — optional horizontalAccuracy, livePeriod (seconds, 60–86400), heading (1–360). Only used when Reply type = Send location.',
  venueConfig:
    '{"latitude":51.5007,"longitude":-0.1246,"title":"Buckingham Palace","address":"Westminster, London"} — optional foursquareId, googlePlaceId. Only used when Reply type = Send venue.',
};

/** Read-only snapshot of the current graph for the model's context (`get_graph`
 *  and the system prompt digest). Config values are compacted (not truncated
 *  crudely) so the model can see which properties exist and what they hold —
 *  otherwise it can't name a property path on first try. Option-typed pickers
 *  also surface their allowed values (or a loader hint) and run_code blocks a
 *  code summary, so selection/rewrite requests succeed first time. */
export function graphDigest(graph: FlowGraph): unknown {
  return {
    nodes: graph.nodes.map((n) => {
      const block = getBlockType(n.type);
      const optionsHints = (block?.properties ?? [])
        .filter((p) => p.type === "options")
        .map((p) =>
          p.options?.length
            ? { name: p.name, allowed: p.options.map((o) => o.value) }
            : p.loadOptionsMethod
              ? { name: p.name, use: optionsHintFor(p, n.config as Record<string, unknown>) }
              : { name: p.name },
        );
      const code =
        n.type === "run_code" && typeof n.config?.code === "string"
          ? { language: "js", lines: n.config.code.split("\n").length, head: `${n.config.code.slice(0, 120)}${n.config.code.length > 120 ? "…" : ""}` }
          : undefined;
      // Code-typed properties (an agent's systemPrompt/prompt, a browser's
      // AI-extraction prompt, …) hold text the user cares about verbatim. The
      // model can't rewrite a prompt it never saw, so surface these in FULL
      // (bounded) rather than the 80-char compact — compacting them is exactly
      // the "agent doesn't know my system prompt" failure.
      const codeProps = new Set(
        (block?.properties ?? []).filter((p) => p.type === "code" && p.name !== "code").map((p) => p.name),
      );
      // Authored-text fields the model must KNOW exist to set or bind them —
      // an unset prompt is invisible in { config }, which is exactly the "agent
      // omits the user message" failure. Surface every prompt-like code field
      // with its friendly label and whether it is already filled.
      const promptFields = (block?.properties ?? [])
        .filter((p) => p.type === "code" && p.name !== "code")
        .map((p) => ({ name: p.name, label: p.displayName ?? p.name, set: typeof n.config?.[p.name] === "string" }));
      // API-key fields (BYOK providers need one set from Vault). Unset keys are
      // invisible in { config }, so surface them + their filled state too.
      const secretFields = (block?.properties ?? [])
        .filter((p) => /apiKey/i.test(p.name))
        .map((p) => ({ name: p.name, set: typeof n.config?.[p.name] === "string" }));
      // Scalar (string/number/boolean) properties with no value yet — invisible
      // in { config }, but the model needs the EXACT key to set_prop them on
      // first try (e.g. a data_store's table/columns/limit).
      const unsetFields = (block?.properties ?? [])
        .filter((p) => p.type === "string" || p.type === "number" || p.type === "boolean")
        .filter((p) => !(p.name in (n.config ?? {})))
        .map((p) => p.name);
      const fullTextProps = (block?.properties ?? [])
        .filter((p) => codeProps.has(p.name) && typeof n.config?.[p.name] === "string")
        .map((p) => ({ name: p.name, value: (n.config[p.name] as string).slice(0, MAX_CODE_CHARS) }));
      // Structured properties get grammar guidance so set_prop writes land valid.
      const structureHints = (block?.properties ?? [])
        .filter((p) => p.type === "filter" || p.type === "switch" || p.type === "datetime" || p.name in OBJECT_PROP_HINTS)
        .map((p) => ({ name: p.name, use: STRUCTURE_HINTS[p.type] ?? OBJECT_PROP_HINTS[p.name] }));
      // collection-typed config arrays (e.g. an agent's tools) render their FULL
      // item list so the model can extend or replace without unseen-truncation
      // clobbering it. Strings join inline; objects summarize to name(subflow).
      const collectionProps = new Set(
        (block?.properties ?? []).filter((p) => p.type === "collection").map((p) => p.name),
      );
      // filter/switch condition trees and Telegram Out object configs render
      // their full JSON (bounded ~1.5 KB) so the model can mirror an existing
      // rule/keyboard instead of guessing a shape.
      const shapeProps = new Set(
        (block?.properties ?? [])
          .filter((p) => p.type === "filter" || p.type === "switch" || p.type === "datetime" || p.name in OBJECT_PROP_HINTS)
          .map((p) => p.name),
      );
      const config = Object.fromEntries(
        Object.entries(n.config ?? {}).map(([k, v]) => {
          if (collectionProps.has(k) && Array.isArray(v)) {
            return [k, (v as unknown[]).map(collectionItemSummary).join(", ")];
          }
          if (shapeProps.has(k) && v !== null && typeof v === "object") {
            const json = JSON.stringify(v);
            return [k, json && json.length > 1500 ? `${json.slice(0, 1500)}…` : json];
          }
          return [k, compactDigestValue(v)];
        }),
      );
      return {
        id: n.id,
        type: n.type,
        label: n.name,
        position: n.position,
        inputs: block?.inputs ?? ["main"],
        config,
        outputs: block?.outputNames ?? block?.outputs ?? ["main"],
        ...(optionsHints.length ? { options: optionsHints } : {}),
        ...(structureHints.length ? { structure: structureHints } : {}),
        ...(code ? { code } : {}),
        ...(fullTextProps.length ? { fullText: fullTextProps } : {}),
        ...(promptFields.length ? { promptFields } : {}),
        ...(secretFields.length ? { secretFields } : {}),
        ...(unsetFields.length ? { unsetFields } : {}),
      };
    }),
    edges: graph.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle ?? undefined,
      targetHandle: e.targetHandle ?? undefined,
    })),
  };
}

/** One collection entry → a compact, one-line description the model can echo
 *  back to add_tool/set_prop (block type string, or `name(subflow)` for a
 *  callable). */
function collectionItemSummary(item: unknown): string {
  if (typeof item === "string") return item;
  if (item && typeof item === "object") {
    const o = item as Record<string, unknown>;
    const name = o.name ?? o.blockType ?? o.type ?? o.value;
    return typeof o.subFlow === "string" && o.subFlow
      ? `${String(name ?? "?")}(${o.subFlow})`
      : String(name ?? JSON.stringify(o).slice(0, 60));
  }
  return String(compactDigestValue(item));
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

/** Every catalog block type, joined for the add_node tool description so the
 *  model always has the full list (no reliance on error messages). */
const KNOWN_BLOCK_TYPES = Object.keys(BLOCK_TYPES).join(", ");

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
    name: "create_flow",
    description:
      "Create a BRAND-NEW flow (a fresh saved canvas) from the user's idea. Only call this when NO flow is open, or when the user EXPLICITLY asks to start a NEW one (\"create a new flow called…\", \"start over\", \"new flow\"). Once a flow is open, keep editing it — calling create_flow again swaps the canvas to a blank flow and discards the open one. Pick a short, descriptive name from their idea (e.g. \"Order confirmation email\"). Only after it succeeds do you add and connect blocks.",
    schema: [S("name", "string", "short descriptive name for the new flow, taken from the user's idea")],
  },
  {
    name: "add_node",
    description:
      `Add a new block to the canvas. Available block types: ${KNOWN_BLOCK_TYPES}. label names the block. Blocks are AUTO-PLACED to keep the flow readable and tiling left→right: source blocks (no inputs) stack in the left-hand column; everything else continues downstream to the right of the rightmost block with a small vertical cascade. Express architectural intent with near + where instead of pixel coordinates: near a block (id or label) + where one of right|below|above|left pins the new block to that side of it — use below for each branch off a decision/switch, right to chain downstream, above for a parallel track. x/y are last resort and rarely needed. After adding, always follow up with connect to wire it into the flow. Quick guide: trigger_scheduler/trigger_http_webhook/trigger_data_change/wait_for_inbound are sources (no inputs) that fire the flow; wait_for_inbound ("Wait / Listen") holds until an event arrives (chat message, button tap, poll vote, webhook, schedule, approval) and exposes it downstream (bind message.text for the chat line, payload.data for a tapped button's callback value, payload.optionIds for a poll vote); trigger_data_change ("Data change") fires when a row is added/edited/removed in a connected table; delay just pauses a fixed time; chat_input captures a chat message (outputs message/media); chat_output sends a reply (its text is what goes out, set it or bind upstream); telegram_input/telegram_output are the Telegram bot pair (Telegram On fires on a message to the linked bot; Telegram Out replies to that conversation with text, or with a poll/contact/location/venue via Reply type plus its config object, optional inline buttons whose taps return as callback_query events and poll votes as poll_answer, editMessageId/replyToMessageId/forwardTo/pinMessage/mediaGroup extras); memory is the shared conversation store (outputs history/count); data_store ("Store / Query") reads/writes a connected database (select/insert/update/delete/query — its "connection" property is a database name from Settings); run_code/browser/http_request do the work; web_search searches the web on the managed Platform provider (no key; Search engine picks exa/ceramic/linkup; BYO providers Brave/Tavily/SerpAPI/Google sit behind the Unlock BYO providers toggle); ai/vision/image_gen/agent are the model blocks.`,
    schema: [
      S("type", "string", "catalog block type"),
      S("label", "string", "name shown on the canvas"),
      S("near", "string", "anchor block (id or label) to place this block beside — optional"),
      S("where", "string", "side of the anchor: right | below | above | left (optional; auto-placed if omitted)"),
      S("x", "number", "absolute horizontal position (last resort; auto-placed if omitted)"),
      S("y", "number", "absolute vertical position (last resort; auto-placed if omitted)"),
    ],
  },
  {
    name: "connect",
    description:
      "Wire one block's output to another block's input. source and target can be a block id OR its visible label (e.g. \"AI Agent\"). For both blocks, the snapshot lists inputs (the source block cannot be the target of an edge — source blocks like memory/chat_input have no inputs) and outputs. sourceHandle/targetHandle are OPTIONAL: when omitted, the edge uses each block's first port automatically (e.g. an agent's main input, and memory's special memory input if you name it).",
    schema: [
      S("source", "string", "source node id or label"),
      S("target", "string", "target node id or label"),
      S("sourceHandle", "string", "output port (optional; defaults to the first output)"),
      S("targetHandle", "string", "input port, e.g. main or memory (optional; defaults to the first input)"),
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
      "Set a property on an existing block. nodeId can be the block's id or its visible label. path is the config key shown in the graph snapshot — use the bare config key (e.g. \"model\", \"timeout\") or dotted \"config.model\". use \"label\" to rename. value is the parsed value (number, string, boolean, object). Structured properties (If block `conditions`, Switch `cases`, Telegram Out `keyboard` and poll/contact/location/venue configs) take ONE COMPLETE JSON object per the snapshot's STRUCTURE hint — set the whole thing, not a fragment; editing a rule means sending the full updated conditions object. Option pickers only accept one of the values listed after \"allowed\". A string value may ALSO be a BINDING to another block's output — write it as {{ step.<id>.<field> }} using the EXACT block id from the snapshot (e.g. \"{{ step.ab12cd34.text }}\", \"{{ step.ab12cd34.body.id }}\"): the engine substitutes that output at run time. Use a lone {{ step.<id>.<field> }} to pass the raw value, or embed it in a longer string to interpolate. Prefer a binding when the user wants an earlier block's result (search top hit, filtered record, typed chat input, memory history) to flow into this property.",
    schema: [
      S("nodeId", "string", "target node id or label"),
      S("path", "string", "config key to set (e.g. model / conditions / channel) or label to rename"),
      S("value", "any", "the value to set — for conditions/cases pass the full JSON object"),
    ],
  },
  {
    name: "write_code",
    description:
      "Replace the code of a Custom Script (run_code) block with a new full body. nodeId/label picks the block; code is the COMPLETE JavaScript body (bare `return …` becomes the block's output). The code is syntax pre-checked before being saved; errors are reported with the problem. Prefer this over set_prop for code.",
    schema: [
      S("nodeId", "string", "target run_code node id or label"),
      S("node", "string", "alias for nodeId"),
      S("code", "string", "the complete JS body, e.g. return { doubled: input.number * 2 }"),
      S("language", "string", "javascript (js is the only supported language)"),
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
    description: "DESTRUCTIVE: remove a block and its connections. Only call this when the user explicitly asked to delete or remove a block — never for testing, updating, renaming, or running a block. To test a block use test_node instead. nodeId can be the block's id or its visible label.",
    schema: [S("nodeId", "string", "target node id or label")],
  },
  {
    name: "duplicate_node",
    description: "Copy an existing block (offset automatically). nodeId can be the block's id or its visible label.",
    schema: [S("nodeId", "string", "target node id or label")],
  },
  {
    name: "add_tool",
    description:
      "Grant an AI Agent block an extra tool WITHOUT rewriting its whole tools list. nodeId/label picks the agent; tool is a block type string (e.g. \"web_search\", \"http_request\", \"run_code\" — any catalog block the agent may call) OR a callable object {\"name\":\"slug\",\"subFlow\":\"saved-flow-id\"}. Duplicates are rejected; the current tools list is shown in the graph snapshot.",
    schema: [
      S("nodeId", "string", "target agent node id or label"),
      S("tool", "string", "block type to grant, or a JSON callable object {name, subFlow}"),
    ],
  },
  {
    name: "test_node",
    description: "Run ONE block for real and report whether it passed. Use this when the user asks to test, try, or check a single block. Never use delete_node for this — testing does NOT remove anything. Pass nodeId (id or label) and optionally testInput (a sample text or JSON payload the block should run on, e.g. text for a Chat Output block).",
    schema: [
      S("nodeId", "string", "node to test (id or label)"),
      S("testInput", "any", "optional sample text or JSON payload to feed the block"),
    ],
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