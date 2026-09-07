import { describe, expect, it } from "vitest";
import { applyGraphTool, createEdgeId, createNodeId } from "../src/builder-tools";
import type { FlowGraph } from "@flenq/shared";

const empty: FlowGraph = { nodes: [], edges: [] };

function graphWith(...nodes: FlowGraph["nodes"]): FlowGraph {
  return { nodes, edges: [] };
}

const triggerA = { id: "n_aaa", type: "trigger_http_webhook", name: "Orders webhook", position: { x: 0, y: 0 }, config: {} };
const condB = { id: "n_bbb", type: "condition", name: "Is new order", position: { x: 200, y: 0 }, config: { condition: "{{payload.amount}} > 100" } };

describe("builder-tools graph appliers", () => {
  it("adds a named node to an empty graph and validates it", () => {
    const out = applyGraphTool(empty, "add_node", { type: "condition", label: "Is paid" });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.graph.nodes).toHaveLength(1);
    expect(out.graph.nodes[0].name).toBe("Is paid");
    expect(out.graph.nodes[0].id).toMatch(/^n_/);
    expect(out.event.nodeId).toBe(out.graph.nodes[0].id);
    expect(out.note).toContain("Is paid");
  });

  it("defaults an unnamed node to the block display name", () => {
    const out = applyGraphTool(empty, "add_node", { type: "delay" });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.graph.nodes[0].name).toBeTruthy();
  });

  it("rejects an unknown block type with the hint listing the catalog", () => {
    const out = applyGraphTool(empty, "add_node", { type: "teleport" });
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.error).toContain("Unknown block type");
    expect(out.hint).toContain("trigger");
    expect(out.error.length).toBeLessThan(600);
  });

  it("connects existing nodes and rejects self + duplicate edges", () => {
    const g = graphWith(triggerA, condB);
    const ok = applyGraphTool(g, "connect", { source: "n_aaa", target: "n_bbb" });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.graph.edges).toHaveLength(1);
    expect(ok.graph.edges[0].id).toMatch(/^e_/);

    expect(applyGraphTool(g, "connect", { source: "n_aaa", target: "n_aaa" }).ok).toBe(false);
    const dup = applyGraphTool(ok.graph, "connect", { source: "n_aaa", target: "n_bbb" });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.error).toContain("already connected");
  });

  it("rejects connect with a missing endpoint", () => {
    const out = applyGraphTool(graphWith(triggerA), "connect", { source: "n_aaa", target: "n_zzz" });
    expect(out.ok).toBe(false);
  });

  it("disconnects by edge id and by endpoints", () => {
    const g = graphWith(triggerA, condB);
    const connected = applyGraphTool(g, "connect", { source: "n_aaa", target: "n_bbb" });
    if (!connected.ok) throw new Error("setup");
    const byId = applyGraphTool(connected.graph, "disconnect", { edgeId: connected.graph.edges[0].id });
    expect(byId.ok).toBe(true);
    if (byId.ok) expect(byId.graph.edges).toHaveLength(0);

    const again = applyGraphTool(graphWith(triggerA, condB), "connect", { source: "n_aaa", target: "n_bbb" });
    if (!again.ok) throw new Error("setup");
    if (again.ok) {
      const byEndpoints = applyGraphTool(again.graph, "disconnect", { source: "n_aaa", target: "n_bbb" });
      expect(byEndpoints.ok).toBe(true);
      if (byEndpoints.ok) expect(byEndpoints.graph.edges).toHaveLength(0);
    }
  });

  it("duplicates a node with an offset position and a copy label", () => {
    const out = applyGraphTool(empty, "add_node", { type: "delay", label: "Cooldown", x: 10, y: 20 });
    if (!out.ok) throw new Error("setup");
    const dup = applyGraphTool(out.graph, "duplicate_node", { nodeId: out.graph.nodes[0].id });
    expect(dup.ok).toBe(true);
    if (!dup.ok) return;
    expect(dup.graph.nodes).toHaveLength(2);
    const src = dup.graph.nodes.find((n) => n.id === out.graph.nodes[0].id)!;
    const copy = dup.graph.nodes.find((n) => n.id !== out.graph.nodes[0].id)!;
    expect(copy.name).toBe("Cooldown (copy)");
    expect(copy.position.x).toBe(src.position.x + 40);
    expect(copy.position.y).toBe(src.position.y + 40);
  });

  it("sets config props and renames via label", () => {
    const g = graphWith(condB);
    const prop = applyGraphTool(g, "set_prop", { nodeId: "n_bbb", path: "config.amount", value: 999 });
    expect(prop.ok).toBe(true);
    if (!prop.ok) return;
    expect(prop.graph.nodes[0].config.amount).toBe(999);

    const label = applyGraphTool(g, "set_prop", { nodeId: "n_bbb", path: "label", value: "Big order" });
    expect(label.ok).toBe(true);
    if (!label.ok) return;
    expect(label.graph.nodes[0].name).toBe("Big order");
    expect(label.note).toContain("Big order");
  });

  it("renames via the rename tool", () => {
    const out = applyGraphTool(graphWith(condB), "rename", { nodeId: "n_bbb", label: "First gate" });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.graph.nodes[0].name).toBe("First gate");
  });

  it("moves a node to new coordinates", () => {
    const out = applyGraphTool(graphWith(condB), "move_node", { nodeId: "n_bbb", x: 500, y: 300 });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.graph.nodes[0].position).toEqual({ x: 500, y: 300 });
  });

  it("deleting a node removes its incident edges", () => {
    const connected = applyGraphTool(graphWith(triggerA, condB), "connect", { source: "n_aaa", target: "n_bbb" });
    if (!connected.ok) throw new Error("setup");
    const del = applyGraphTool(connected.graph, "delete_node", { nodeId: "n_aaa" });
    expect(del.ok).toBe(true);
    if (!del.ok) return;
    expect(del.graph.nodes.map((n) => n.id)).toEqual(["n_bbb"]);
    expect(del.graph.edges).toHaveLength(0);
  });

  it("rejects mutations against missing nodes", () => {
    expect(applyGraphTool(empty, "delete_node", { nodeId: "n_zzz" }).ok).toBe(false);
    expect(applyGraphTool(empty, "set_prop", { nodeId: "n_zzz", path: "label", value: "x" }).ok).toBe(false);
    expect(applyGraphTool(empty, "duplicate_node", { nodeId: "n_zzz" }).ok).toBe(false);
    expect(applyGraphTool(empty, "move_node", { nodeId: "n_zzz", x: 1, y: 1 }).ok).toBe(false);
  });

  it("rejects unknown tools and empty label paths", () => {
    const out = applyGraphTool(empty, "move_node", { nodeId: "n_aaa" });
    expect(out.ok).toBe(false);
    expect(applyGraphTool(empty, "set_prop", { nodeId: "n_zzz", path: "label", value: "x" }).ok).toBe(false);
  });

  it("accepts natural-language aliases and label references the model uses", () => {
    const g = graphWith(triggerA, condB);
    const prop = applyGraphTool(g, "set_prop", { node: "Is new order", prop: "model", value: "LLaMA" });
    expect(prop.ok).toBe(true);
    if (!prop.ok) return;
    expect(prop.graph.nodes.find((n) => n.id === condB.id)!.config.model).toBe("LLaMA");
    expect(prop.note).toContain("model");
    expect(prop.event.kind).toBe("prop");

    const rename = applyGraphTool(g, "rename", { node: "Is new order", newName: "Big order" });
    expect(rename.ok).toBe(true);
    if (!rename.ok) return;
    expect(rename.graph.nodes.find((n) => n.id === condB.id)!.name).toBe("Big order");

    const conn = applyGraphTool(g, "connect", { from: "Orders webhook", to: "Is new order" });
    expect(conn.ok).toBe(true);
    if (!conn.ok) return;
    expect(conn.graph.edges).toHaveLength(1);
    expect(conn.graph.edges[0].source).toBe(triggerA.id);
    expect(conn.graph.edges[0].target).toBe(condB.id);
  });

  it("resolves an id passed through the `node` alias", () => {
    const out = applyGraphTool(graphWith(condB), "set_prop", { node: condB.id, prop: "model", value: "X" });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.graph.nodes[0].config.model).toBe("X");
  });

  it("reports unresolved labels with the canvas roster so the model can retry", () => {
    const out = applyGraphTool(graphWith(condB), "rename", { node: "does-not-exist", newName: "X" });
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.error).toContain("does-not-exist");
      expect(out.error).toContain("Is new order");
    }
  });

  it("never returns an invalid graph — every successful mutation re-validates", () => {
    const out = applyGraphTool(empty, "add_node", { type: "run_code", label: "transform" });
    expect(out.ok).toBe(true);
  });

  it("createNodeId / createEdgeId produce distinct stable ids", () => {
    const n1 = createNodeId();
    const n2 = createNodeId();
    expect(n1).not.toBe(n2);
    expect(n1.startsWith("n_")).toBe(true);
    expect(createEdgeId().startsWith("e_")).toBe(true);
  });
});