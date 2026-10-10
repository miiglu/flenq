import type { FlowGraph, FlowNode } from "../graph";

export interface AuditFinding {
  level: "error" | "warning";
  code: string;
  nodeId?: string;
  edgeId?: string;
  path?: string;
  message: string;
  fix?: string;
}

export interface ValidEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
}

/** Per-block required/conditional field rules — the catalog marks none. */
export interface FieldRule {
  types: string[];
  path: string;
  level?: "error" | "warning";
  when?: (config: Record<string, unknown>) => boolean;
  message: string;
  fix: string;
}

/**
 * Shared state for one audit pass. Maps are filled stage by stage:
 * structure fills nodeById/validEdges, wiring fills incoming/outgoing and
 * triggerEntries, fields fills ancestors. Checkers run in that order.
 */
export interface AuditContext {
  graph: FlowGraph;
  out: AuditFinding[];
  add(f: AuditFinding): void;
  nodeById: Map<string, FlowNode>;
  validEdges: ValidEdge[];
  incoming: Map<string, ValidEdge[]>;
  outgoing: Map<string, ValidEdge[]>;
  triggerEntries: FlowNode[];
  ancestors: Map<string, Set<string>>;
  blockInputs(type: string): string[];
  blockOutputs(type: string): string[];
  switchWrapper(n: FlowNode): { names: string[]; defaultLabel: string };
  allowedSourceHandles(n: FlowNode): string[] | null;
}
