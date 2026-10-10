import { getBlockType } from "../../catalog/blocks";
import type { AuditContext, ValidEdge } from "./types";

/** A. Structure — ids, dangling wires, catalog membership. Fills nodeById and validEdges. */
export function checkStructure(ctx: AuditContext): void {
  const { graph, nodeById } = ctx;

  const seenIds = new Set<string>();
  for (const n of graph.nodes) {
    if (seenIds.has(n.id)) {
      ctx.add({
        level: "error",
        code: "DUPLICATE_NODE_ID",
        nodeId: n.id,
        message: `Two blocks share the id "${n.id}". The second one can never run`,
        fix: "delete one of the duplicates and re-add it",
      });
    } else {
      seenIds.add(n.id);
      nodeById.set(n.id, n);
    }
  }

  const seenEdgeIds = new Set<string>();
  for (const e of graph.edges ?? []) {
    if (seenEdgeIds.has(e.id)) {
      ctx.add({
        level: "error",
        code: "DUPLICATE_EDGE_ID",
        edgeId: e.id,
        message: `Two connections share the id "${e.id}"`,
        fix: "remove one of the duplicate wires",
      });
    } else {
      seenEdgeIds.add(e.id);
    }
    let ok = true;
    if (!nodeById.has(e.source)) {
      ctx.add({
        level: "error",
        code: "EDGE_UNKNOWN_SOURCE",
        edgeId: e.id,
        message: "A connection starts from a block that no longer exists",
        fix: "remove the dangling wire",
      });
      ok = false;
    }
    if (!nodeById.has(e.target)) {
      ctx.add({
        level: "error",
        code: "EDGE_UNKNOWN_TARGET",
        edgeId: e.id,
        message: "A connection points at a block that no longer exists",
        fix: "remove the dangling wire",
      });
      ok = false;
    }
    if (ok) {
      ctx.validEdges.push({
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle ?? undefined,
        targetHandle: e.targetHandle ?? undefined,
      } satisfies ValidEdge);
    }
  }

  for (const n of graph.nodes) {
    if (!getBlockType(n.type)) {
      ctx.add({
        level: "error",
        code: "UNKNOWN_BLOCK_TYPE",
        nodeId: n.id,
        message: `Block type "${n.type}" is not in the catalog. It has no executor and will fail if reached`,
        fix: "delete this block and re-add it from the palette",
      });
    }
  }
}
