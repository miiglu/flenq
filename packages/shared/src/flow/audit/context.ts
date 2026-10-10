import { getBlockType } from "../../catalog/blocks";
import type { FlowGraph, FlowNode } from "../graph";
import type { AuditContext, AuditFinding, ValidEdge } from "./types";

export function createContext(graph: FlowGraph): AuditContext {
  const out: AuditFinding[] = [];
  const nodeById = new Map<string, FlowNode>();
  const validEdges: ValidEdge[] = [];
  const incoming = new Map<string, ValidEdge[]>();
  const outgoing = new Map<string, ValidEdge[]>();
  const triggerEntries: FlowNode[] = [];
  const ancestors = new Map<string, Set<string>>();

  const blockInputs = (type: string): string[] => getBlockType(type)?.inputs ?? ["main"];
  const blockOutputs = (type: string): string[] => getBlockType(type)?.outputs ?? ["main"];

  // Switch config comes in two shapes: the editor's wrapper
  // (config.cases = { default, cases: [...] }) and the flat legacy form
  // (config.cases = [...], config.default). Read both.
  const switchWrapper = (n: FlowNode): { names: string[]; defaultLabel: string } => {
    const cfg = (n.config ?? {}) as Record<string, unknown>;
    const raw = cfg.cases;
    let list: unknown[] = [];
    let def: unknown = cfg.default;
    if (Array.isArray(raw)) {
      list = raw;
    } else if (raw && typeof raw === "object") {
      const wrap = raw as Record<string, unknown>;
      if (Array.isArray(wrap.cases)) list = wrap.cases;
      if (typeof wrap.default === "string" && wrap.default.trim()) def = wrap.default;
    }
    const names = list
      .map((c) => (c && typeof c === "object" ? (c as { name?: unknown }).name : undefined))
      .filter((x): x is string => typeof x === "string" && x.length > 0);
    const defaultLabel = typeof def === "string" && def.trim() ? def : "default";
    return { names, defaultLabel };
  };

  /** Output ports edges may legally use for this node. */
  const allowedSourceHandles = (n: FlowNode): string[] | null => {
    if (n.type === "condition") return ["true", "false"];
    if (n.type === "switch") {
      const { names, defaultLabel } = switchWrapper(n);
      return [...names, defaultLabel];
    }
    const block = getBlockType(n.type);
    if (!block) return null;
    const ports = block.outputNames ?? block.outputs ?? ["main"];
    return [...new Set(ports)];
  };

  return {
    graph,
    out,
    add: (f: AuditFinding) => {
      out.push(f);
    },
    nodeById,
    validEdges,
    incoming,
    outgoing,
    triggerEntries,
    ancestors,
    blockInputs,
    blockOutputs,
    switchWrapper,
    allowedSourceHandles,
  };
}
