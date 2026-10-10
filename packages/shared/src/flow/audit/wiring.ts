import { isTriggerType } from "./util";
import type { AuditContext } from "./types";

/** B. Wiring — entries, handles, reachability, memory, cycles. Fills incoming/outgoing/triggerEntries. */
export function checkWiring(ctx: AuditContext): void {
  const { graph, nodeById, validEdges } = ctx;

  const incomingCount = new Map<string, number>();
  for (const e of validEdges) {
    incomingCount.set(e.target, (incomingCount.get(e.target) ?? 0) + 1);
    const o = ctx.outgoing.get(e.source) ?? [];
    o.push(e);
    ctx.outgoing.set(e.source, o);
    const i = ctx.incoming.get(e.target) ?? [];
    i.push(e);
    ctx.incoming.set(e.target, i);
  }

  const entries = graph.nodes.filter((n) => (incomingCount.get(n.id) ?? 0) === 0);
  const triggerEntries = entries.filter((n) => isTriggerType(n.type));
  ctx.triggerEntries.push(...triggerEntries);

  if (entries.length === 0) {
    ctx.add({
      level: "error",
      code: "NO_ENTRY_NODE",
      message: "Every block has something wired into it, so a run would start with nothing and finish instantly",
      fix: "add a trigger block (or detach one block as the start)",
    });
  } else if (triggerEntries.length === 0) {
    ctx.add({
      level: "error",
      code: "NO_TRIGGER_ENTRY",
      message: "No trigger block starts this flow, so user events would never reach it",
      fix: "add a trigger (Webhook, Schedule, Chat Input, Telegram On, …)",
    });
  }

  for (const e of validEdges) {
    const src = nodeById.get(e.source)!;
    const tgt = nodeById.get(e.target)!;
    const tgtInputs = ctx.blockInputs(tgt.type);

    // Memory legitimately receives wires: templates route a branch into it for
    // ordering before it feeds the agent's Memory input. Triggers do not.
    if (tgtInputs.length === 0 && tgt.type !== "memory") {
      ctx.add({
        level: "error",
        code: "EDGE_INTO_SOURCE",
        edgeId: e.id,
        nodeId: e.target,
        message: `"${tgt.name ?? tgt.type}" cannot receive connections. It only starts flows`,
        fix: "remove this wire; start a chain FROM this block instead",
      });
    }

    // Handle contracts (only when the block declares ports).
    if (ctx.blockOutputs(src.type).length > 0) {
      const allowed = ctx.allowedSourceHandles(src);
      if (allowed) {
        if (e.sourceHandle === undefined) {
          if (src.type === "condition" || src.type === "switch") {
            ctx.add({
              level: "error",
              code: src.type === "condition" ? "CONDITION_EDGE_NO_HANDLE" : "SWITCH_EDGE_NO_HANDLE",
              edgeId: e.id,
              nodeId: e.source,
              message: `The wire out of "${src.name ?? src.type}" has no branch label, so it can never fire`,
              fix:
                src.type === "condition"
                  ? "reconnect it to the true or false output"
                  : "reconnect it to a case or the default output",
            });
          }
        } else if (!allowed.includes(e.sourceHandle)) {
          ctx.add({
            level: "error",
            code: "EDGE_BAD_SOURCE_HANDLE",
            edgeId: e.id,
            nodeId: e.source,
            message: `"${src.name ?? src.type}" has no output "${e.sourceHandle}". This wire routes nowhere`,
            fix: `use one of: ${allowed.join(", ")}`,
          });
        }
      }
    }
    if (tgtInputs.length > 0 && e.targetHandle !== undefined && !tgtInputs.includes(e.targetHandle)) {
      ctx.add({
        level: "error",
        code: "EDGE_BAD_TARGET_HANDLE",
        edgeId: e.id,
        nodeId: e.target,
        message: `"${tgt.name ?? tgt.type}" has no input "${e.targetHandle}". This wire connects to nothing`,
        fix: `use one of: ${tgtInputs.join(", ")}`,
      });
    }

    // An agent's memory input must come from a Memory block.
    if (tgt.type === "agent" && e.targetHandle === "memory" && src.type !== "memory") {
      ctx.add({
        level: "error",
        code: "AGENT_MEMORY_SOURCE",
        edgeId: e.id,
        nodeId: e.target,
        message: `The Memory input of "${tgt.name ?? tgt.type}" is wired from a ${src.type} block, not a Memory block`,
        fix: "add a Memory block and wire IT into the Memory input",
      });
    }
  }

  // Branch blocks must route somewhere (a condition wired only on one side,
  // or a switch with an unwired default, is a normal pattern).
  for (const n of graph.nodes) {
    if (n.type !== "condition" && n.type !== "switch") continue;
    const outs = (ctx.outgoing.get(n.id) ?? []).filter((e) => nodeById.has(e.target));
    if (outs.length === 0) {
      ctx.add({
        level: "error",
        code: "BRANCH_NO_EDGES",
        nodeId: n.id,
        message: `"${n.name ?? n.type}" has no outgoing connections, so it branches to nothing`,
        fix: "wire each branch to the blocks that should run",
      });
    }
  }

  // Memory should feed an agent's memory input.
  for (const n of graph.nodes) {
    if (n.type !== "memory") continue;
    const feedsAgent = (ctx.outgoing.get(n.id) ?? []).some(
      (e) => e.targetHandle === "memory" && nodeById.get(e.target)?.type === "agent",
    );
    if (!feedsAgent) {
      ctx.add({
        level: "warning",
        code: "MEMORY_UNWIRED",
        nodeId: n.id,
        message: `Memory block "${n.name ?? n.id}" is not wired into any agent's Memory input`,
        fix: "wire it into an agent's Memory input, or delete it",
      });
    }
  }

  // Orphans: live = forward-reachable from trigger entries, plus any node that
  // feeds a live node (a Memory feeding an agent is live by proxy). Skipped
  // when no trigger entry exists (NO_TRIGGER_ENTRY already fired; no cascade
  // noise). Memory nodes are excluded — MEMORY_UNWIRED owns their warning.
  if (triggerEntries.length > 0) {
    const live = new Set<string>(triggerEntries.map((n) => n.id));
    let changed = true;
    while (changed) {
      changed = false;
      for (const e of validEdges) {
        if (live.has(e.source) && !live.has(e.target)) {
          live.add(e.target);
          changed = true;
        }
        if (live.has(e.target) && !live.has(e.source)) {
          live.add(e.source);
          changed = true;
        }
      }
    }
    for (const n of graph.nodes) {
      if (n.type === "memory") continue;
      if (!live.has(n.id)) {
        ctx.add({
          level: "error",
          code: "ORPHAN_NODE",
          nodeId: n.id,
          message: `"${n.name ?? n.type}" has no path from any trigger, so it can never run`,
          fix: "wire it into the flow, or delete it",
        });
      }
    }
  }

  // Cycles (the interpreter's visited set runs a "loop" once).
  {
    const state = new Map<string, 0 | 1 | 2>(); // 0=unvisited 1=stack 2=done
    const adj = new Map<string, string[]>();
    for (const e of validEdges) {
      const list = adj.get(e.source) ?? [];
      list.push(e.target);
      adj.set(e.source, list);
    }
    const visit = (id: string): string | null => {
      state.set(id, 1);
      for (const next of adj.get(id) ?? []) {
        if (!nodeById.has(next)) continue;
        const s = state.get(next) ?? 0;
        if (s === 1) return next;
        if (s === 0) {
          const cyc = visit(next);
          if (cyc) return cyc;
        }
      }
      state.set(id, 2);
      return null;
    };
    for (const n of graph.nodes) {
      if ((state.get(n.id) ?? 0) === 0) {
        const hit = visit(n.id);
        if (hit) {
          ctx.add({
            level: "warning",
            code: "CYCLE",
            nodeId: n.id,
            message: "These blocks form a loop. Each block still runs only once per turn",
            fix: "break the loop unless a one-pass revisit was intended",
          });
          break; // one cycle finding is enough noise
        }
      }
    }
  }
}
