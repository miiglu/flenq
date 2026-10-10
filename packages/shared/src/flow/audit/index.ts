/**
 * Flow audit — the real semantic validator (docs/flow-audit-v1.md).
 *
 * Split by check family:
 *   types.ts     shared interfaces
 *   util.ts      small pure helpers
 *   rules.ts     per-block required-field table
 *   context.ts   one-pass shared state + port/switch helpers
 *   structure.ts A checks (ids, dangling wires, catalog)
 *   wiring.ts    B checks (entries, handles, reachability, memory, cycles)
 *   fields.ts    C checks (fields, BYOK, secrets, bindings, configs)
 */
import { createContext } from "./context";
import { checkFields } from "./fields";
import { checkStructure } from "./structure";
import { checkWiring } from "./wiring";
import type { AuditFinding } from "./types";
import type { FlowGraph } from "../graph";

export * from "./types";

export function auditFlowGraph(graph: FlowGraph): AuditFinding[] {
  if (!graph.nodes || graph.nodes.length === 0) {
    return [
      {
        level: "error",
        code: "EMPTY_GRAPH",
        message: "The flow is empty",
        fix: "add a trigger block to start the flow",
      },
    ];
  }

  const ctx = createContext(graph);
  checkStructure(ctx);
  checkWiring(ctx);
  checkFields(ctx);
  return ctx.out;
}
