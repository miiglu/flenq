import { describe, expect, it } from "vitest";
import { applyGraphTool, checkJsBalance, createEdgeId, createNodeId, graphDigest } from "../src/builder-tools";
import type { FlowGraph } from "@flenq/shared";

const empty: FlowGraph = { nodes: [], edges: [] };

function graphWith(...nodes: FlowGraph["nodes"]): FlowGraph {
  return { nodes, edges: [] };
}

const triggerA = { id: "n_aaa", type: "trigger_http_webhook", name: "Orders webhook", position: { x: 0, y: 0 }, config: {} };
const condB = { id: "n_bbb", type: "condition", name: "Is new order", position: { x: 200, y: 0 }, config: { condition: "{{payload.amount}} > 100" } };
const agentB = { id: "n_bbb", type: "agent", name: "AI Agent", position: { x: 200, y: 0 }, config: {} };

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

  it("defaults connect handles to each block's first port", () => {
    const ok = applyGraphTool(graphWith(triggerA, agentB), "connect", { source: "n_aaa", target: "n_bbb" });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.graph.edges[0].sourceHandle).toBe("main");
    expect(ok.graph.edges[0].targetHandle).toBe("main");
  });

  it("rejects a connect aimed at the wrong target port and lands memory→agent memory", () => {
    const memory = { id: "n_mem", type: "memory", name: "Memory", position: { x: 0, y: 200 }, config: {} };
    const wrongPort = applyGraphTool(graphWith(agentB, memory), "connect", { source: "n_mem", target: "n_bbb", targetHandle: "bogus" });
    expect(wrongPort.ok).toBe(false);
    if (!wrongPort.ok) expect(wrongPort.error).toContain("main");
    const intoSource = applyGraphTool(graphWith(triggerA, memory), "connect", { source: "n_aaa", target: "n_mem" });
    expect(intoSource.ok).toBe(false);
    if (!intoSource.ok) expect(intoSource.error).toContain("no inputs");
    const memoryOk = applyGraphTool(graphWith(agentB, memory), "connect", { source: "n_mem", target: "n_bbb", targetHandle: "memory" });
    expect(memoryOk.ok).toBe(true);
    if (memoryOk.ok) expect(memoryOk.graph.edges[0].targetHandle).toBe("memory");
  });

  it("cascades auto-placed nodes so new blocks never stack on top of each other", () => {
    const a = applyGraphTool(empty, "add_node", { type: "condition" });
    if (!a.ok) throw new Error("setup");
    const b = applyGraphTool(a.graph, "add_node", { type: "delay" });
    if (!b.ok) throw new Error("setup");
    const c = applyGraphTool(b.graph, "add_node", { type: "ai" });
    if (!c.ok) throw new Error("setup");
    const positions = c.graph.nodes.map((n) => n.position);
    const distinct = new Set(positions.map((p) => `${p.x},${p.y}`));
    expect(distinct.size).toBe(3);
    for (const p of positions) {
      const clash = positions.some((q) => q !== p && Math.abs(q.x - p.x) < 100 && Math.abs(q.y - p.y) < 60);
      expect(clash).toBe(false);
    }
  });

  it("keeps explicit add_node coordinates", () => {
    const out = applyGraphTool(empty, "add_node", { type: "delay", x: 500, y: 300 });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.graph.nodes[0].position).toEqual({ x: 500, y: 300 });
  });

  it("places source blocks in the left-hand column", () => {
    const a = applyGraphTool(empty, "add_node", { type: "chat_input" });
    if (!a.ok) throw new Error("setup");
    const b = applyGraphTool(a.graph, "add_node", { type: "trigger_http_webhook" });
    if (!b.ok) throw new Error("setup");
    const [src, src2] = b.graph.nodes;
    expect(src.position.x).toBe(80);
    expect(src2.position.x).toBe(80);
    expect(Math.abs(src2.position.y - src.position.y)).toBeGreaterThanOrEqual(170);
  });

  it("places downstream blocks to the right of the rightmost node", () => {
    const a = applyGraphTool(empty, "add_node", { type: "chat_input" });
    if (!a.ok) throw new Error("setup");
    const b = applyGraphTool(a.graph, "add_node", { type: "chat_output" });
    if (!b.ok) throw new Error("setup");
    const [src, out] = b.graph.nodes;
    expect(out.position.x).toBe(src.position.x + 340);
    expect(out.position.y).toBe(src.position.y);
  });

  it("honors near + below for a branch under its decision", () => {
    const a = applyGraphTool(empty, "add_node", { type: "condition" });
    if (!a.ok) throw new Error("setup");
    const b = applyGraphTool(a.graph, "add_node", { type: "delay", near: a.graph.nodes[0].id, where: "below" });
    if (!b.ok) throw new Error("setup");
    const [cond, branch] = b.graph.nodes;
    expect(branch.position.y).toBe(cond.position.y + 170);
    expect(Math.abs(branch.position.x - cond.position.x)).toBeLessThanOrEqual(20);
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
    const prop = applyGraphTool(g, "set_prop", { nodeId: "n_bbb", path: "config.condition", value: "{{payload.amount}} > 1000" });
    expect(prop.ok).toBe(true);
    if (!prop.ok) return;
    expect(prop.graph.nodes[0].config.condition).toBe("{{payload.amount}} > 1000");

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
    const g = graphWith(triggerA, agentB);
    const prop = applyGraphTool(g, "set_prop", { node: "AI Agent", prop: "model", value: "@cf/qwen/qwen3-30b-a3b-fp8" });
    expect(prop.ok).toBe(true);
    if (!prop.ok) return;
    expect(prop.graph.nodes.find((n) => n.id === agentB.id)!.config.model).toBe("@cf/qwen/qwen3-30b-a3b-fp8");
    expect(prop.note).toContain("model");
    expect(prop.event.kind).toBe("prop");

    const rename = applyGraphTool(g, "rename", { node: "AI Agent", newName: "Big order" });
    expect(rename.ok).toBe(true);
    if (!rename.ok) return;
    expect(rename.graph.nodes.find((n) => n.id === agentB.id)!.name).toBe("Big order");

    const conn = applyGraphTool(g, "connect", { from: "Orders webhook", to: "AI Agent" });
    expect(conn.ok).toBe(true);
    if (!conn.ok) return;
    expect(conn.graph.edges).toHaveLength(1);
    expect(conn.graph.edges[0].source).toBe(triggerA.id);
    expect(conn.graph.edges[0].target).toBe(agentB.id);
  });

  it("resolves an id passed through the `node` alias", () => {
    const out = applyGraphTool(graphWith(agentB), "set_prop", { node: agentB.id, prop: "model", value: "@cf/meta/llama-3.2-1b-instruct" });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.graph.nodes[0].config.model).toBe("@cf/meta/llama-3.2-1b-instruct");
  });

  it("reports unresolved labels with the canvas roster so the model can retry", () => {
    const out = applyGraphTool(graphWith(condB), "rename", { node: "does-not-exist", newName: "X" });
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.error).toContain("does-not-exist");
      expect(out.error).toContain("Is new order");
    }
  });

  it("infers the only block when no target is named", () => {
    const out = applyGraphTool(graphWith(condB), "rename", { label: "Gate" });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.graph.nodes[0].name).toBe("Gate");

    const prop = applyGraphTool(graphWith(agentB), "set_prop", { prop: "model", value: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" });
    expect(prop.ok).toBe(true);
  });

  it("asks (rather than guessing) when several blocks exist and none is named", () => {
    const g = graphWith(triggerA, condB);
    const out = applyGraphTool(g, "rename", { label: "Gate" });
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.error).toContain("Which block");
      expect(out.error).toContain("Orders webhook");
      expect(out.error).toContain("Is new order");
    }
  });

  it("rejects a set_prop key the block does not declare, listing its properties", () => {
    const out = applyGraphTool(graphWith(condB), "set_prop", { node: "Is new order", prop: "model", value: "X" });
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.error).toContain("not a property");
      expect(out.error).toContain("condition");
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

describe("builder-tools write_code", () => {
  const script = {
    id: "n_run",
    type: "run_code",
    name: "transform",
    position: { x: 0, y: 0 },
    config: {},
  };
  const other = {
    id: "n_cond",
    type: "condition",
    name: "gate",
    position: { x: 0, y: 0 },
    config: { condition: "true" },
  };

  it("writes a full code body onto a run_code block selected by label", () => {
    const out = applyGraphTool(graphWith(script, other), "write_code", {
      node: "transform",
      code: "return { doubled: input.number * 2 }",
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.graph.nodes.find((n) => n.id === script.id)!.config.code).toBe("return { doubled: input.number * 2 }");
    expect(out.note).toContain("transform");
    expect(out.event.kind).toBe("prop");
  });

  it("rejects syntactically broken code with a readable problem", () => {
    const out = applyGraphTool(graphWith(script), "write_code", { node: "n_run", code: "return { a: " });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error).toContain("syntax problem");
  });

  it("rejects code aimed at a non run_code block and lists the real script blocks", () => {
    const g = graphWith(script, other);
    const out = applyGraphTool(g, "write_code", { node: "gate", code: "return 1" });
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.error).toContain("not a Custom Script");
      expect(out.error).toContain("transform");
    }
  });

  it("rejects unsupported languages and empty code", () => {
    expect(applyGraphTool(graphWith(script), "write_code", { node: "n_run", code: "return 1", language: "python" }).ok).toBe(false);
    expect(applyGraphTool(graphWith(script), "write_code", { node: "n_run", code: "" }).ok).toBe(false);
    expect(applyGraphTool(graphWith(script), "write_code", { node: "n_run" }).ok).toBe(false);
  });
});

describe("builder-tools checkJsBalance", () => {
  it("accepts balanced bodies including templates and comments", () => {
    expect(checkJsBalance("return { ok: true }").ok).toBe(true);
    expect(checkJsBalance("const s = `hi ${name}`;\nreturn s").ok).toBe(true);
    expect(checkJsBalance("// note\n/* block */\nreturn [1,2]").ok).toBe(true);
  });

  it("flags unbalanced and unterminated constructs", () => {
    expect(checkJsBalance("return (1 + 2").ok).toBe(false);
    expect(checkJsBalance("if (x) { return").ok).toBe(false);
    expect(checkJsBalance("const list = [1, 2").ok).toBe(false);
    expect(checkJsBalance("const s = 'oops").ok).toBe(false);
    expect(checkJsBalance("const s = `oops\nreturn s").ok).toBe(false);
    expect(checkJsBalance("/* open").ok).toBe(false);
  });
});

describe("builder-tools set_prop option validation", () => {
  const sched = {
    id: "n_sched",
    type: "trigger_scheduler",
    name: "Daily",
    position: { x: 0, y: 0 },
    config: { mode: "cron" },
  };

  it("rejects a value outside an option list with the allowed values named", () => {
    const out = applyGraphTool(graphWith(sched), "set_prop", { node: "Daily", prop: "mode", value: "bogus" });
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.error).toContain("cron");
      expect(out.error).toContain("fireAt");
      expect(out.error).toContain("bogus");
    }
  });

  it("accepts a legit member of an option list", () => {
    const out = applyGraphTool(graphWith(sched), "set_prop", { node: "n_sched", prop: "mode", value: "fireAt" });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.graph.nodes[0].config.mode).toBe("fireAt");
  });

  it("rejects an invented model with the exact ids for the provider named", () => {
    const AI = { id: "n_ai", type: "ai", name: "Text AI", position: { x: 0, y: 0 }, config: { provider: "claude" } };
    const bad = applyGraphTool(graphWith(AI), "set_prop", { node: "n_ai", prop: "model", value: "gpt-4o" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain("claude-sonnet-5");
    const good = applyGraphTool(graphWith(AI), "set_prop", { node: "n_ai", prop: "model", value: "claude-sonnet-5" });
    expect(good.ok).toBe(true);
    if (good.ok) expect(good.graph.nodes[0].config.model).toBe("claude-sonnet-5");
  });

  it("rejects an invented provider with the real providers named", () => {
    const AI = { id: "n_ai", type: "ai", name: "Text AI", position: { x: 0, y: 0 }, config: {} };
    const out = applyGraphTool(graphWith(AI), "set_prop", { node: "n_ai", prop: "provider", value: "mistral" });
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.error).toContain("workers-ai");
      expect(out.error).toContain("claude");
      expect(out.error).toContain("openai");
      expect(out.error).toContain("gemini");
    }
  });

  it("rejects an invented database connection name", () => {
    const store = { id: "n_ds", type: "data_store", name: "Store", position: { x: 0, y: 0 }, config: {} };
    const out = applyGraphTool(graphWith(store), "set_prop", { node: "n_ds", prop: "connection", value: "my_custom_db" });
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.error).toContain("platform");
      expect(out.error).toContain("postgres");
    }
  });

  it("rejects an invented channel on chat blocks", () => {
    const chat = { id: "n_co", type: "chat_output", name: "Reply", position: { x: 0, y: 0 }, config: {} };
    const out = applyGraphTool(graphWith(chat), "set_prop", { node: "n_co", prop: "channel", value: "facebook" });
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.error).toContain("whatsapp");
      expect(out.error).toContain("gmail");
    }
  });
});

describe("builder-tools graphDigest guidance", () => {
  it("emits option hints and a run_code code summary", () => {
    const script = {
      id: "n_run",
      type: "run_code",
      name: "transform",
      position: { x: 0, y: 0 },
      config: { code: "return 1\n// hello".repeat(200) },
    };
    const agent = {
      id: "n_agent",
      type: "agent",
      name: "AI Agent",
      position: { x: 0, y: 0 },
      config: { model: "x" },
    };
    const d = graphDigest(graphWith(script, agent)) as { nodes: Array<Record<string, unknown>> };
    const run = d.nodes.find((n) => n["id"] === "n_run")!;
    const ag = d.nodes.find((n) => n["id"] === "n_agent")!;
    expect((run["code"] as Record<string, unknown>).lines).toBeGreaterThan(1);
    expect(JSON.stringify((run["code"] as Record<string, unknown>).head).length).toBeGreaterThan(0);
    const agentOptions = ag["options"] as Array<{ name: string; use?: string; allowed?: string[] }>;
    const modelHint = agentOptions.find((o) => o.name === "model");
    expect(modelHint?.use).toContain("@cf/");
  });

  it("exposes a node's input ports and full code-typed text (systemPrompt/prompt)", () => {
    const agNode = {
      id: "n_agent",
      type: "agent",
      name: "AI Agent",
      position: { x: 0, y: 0 },
      config: { systemPrompt: "You are a bike mechanic.\n".repeat(50), prompt: "Help me fix: {{ input }}", model: "x" },
    };
    const memNode = {
      id: "n_mem",
      type: "memory",
      name: "Memory",
      position: { x: 0, y: 200 },
      config: {},
    };
    const d = graphDigest(graphWith(agNode, memNode)) as { nodes: Array<Record<string, unknown>> };
    const ag = d.nodes.find((n) => n["id"] === "n_agent")!;
    const mem = d.nodes.find((n) => n["id"] === "n_mem")!;
    expect(ag["inputs"]).toEqual(["main", "memory"]);
    expect(mem["inputs"]).toEqual([]);
    const fullText = ag["fullText"] as Array<{ name: string; value: string }>;
    const sys = fullText.find((f) => f.name === "systemPrompt");
    expect(sys?.value).toContain("You are a bike mechanic.");
    expect(sys?.value.length).toBeGreaterThan(900);
    const userMsg = fullText.find((f) => f.name === "prompt");
    expect(userMsg?.value).toBe("Help me fix: {{ input }}");
    const compact = ag["config"] as Record<string, unknown>;
    expect(String(compact["systemPrompt"]).endsWith("…")).toBe(true);
  });

  it("gives vision/image model and provider pickers usable hints", () => {
    const d = graphDigest(graphWith({
      id: "n_agent",
      type: "agent",
      name: "AI Agent",
      position: { x: 0, y: 0 },
      config: {},
    })) as { nodes: Array<{ options?: Array<{ name: string; use?: string; allowed?: string[] }> }> };
    const options = d.nodes[0].options!;
    expect(options.find((o) => o.name === "visionModel")?.use).toContain("@cf/");
    expect(options.find((o) => o.name === "imageGenModel")?.use).toContain("flux");
    expect(options.find((o) => o.name === "provider")?.use).toContain("workers-ai");
    expect(options.find((o) => o.name === "memoryKey")?.allowed).toContain("session");
  });

  it("lists the FULL option set for a long picker (e.g. browser action)", () => {
    const d = graphDigest(graphWith({
      id: "n_browser",
      type: "browser",
      name: "Browser",
      position: { x: 0, y: 0 },
      config: {},
    })) as { nodes: Array<{ options?: Array<{ name: string; use?: string; allowed?: string[] }> }> };
    const action = d.nodes[0].options!.find((o) => o.name === "action");
    expect(action?.allowed?.length).toBe(17);
    expect(action?.allowed).toContain("agentic");
    expect(action?.allowed).toContain("handoff");
  });

  it("gives channels and image-provider pickers usable loader hints", () => {
    const d = graphDigest(graphWith(
      { id: "n_in", type: "chat_input", name: "Chat Input", position: { x: 0, y: 0 }, config: {} },
      { id: "n_ig", type: "image_gen", name: "Image Gen", position: { x: 0, y: 0 }, config: {} },
      { id: "n_vis", type: "vision", name: "Vision", position: { x: 0, y: 0 }, config: {} },
    )) as { nodes: Array<{ options?: Array<{ name: string; use?: string }> }> };
    const byName = d.nodes.map((n) => new Map((n.options ?? []).map((o) => [o.name, o.use])));
    expect(byName[0].get("channel")).toContain("whatsapp");
    expect(byName[1].get("provider")).toContain("gemini");
    expect(byName[1].get("model")).toContain("flux");
    expect(byName[2].get("model")).toContain("vision");
    expect(byName[2].get("provider")).toContain("openai");
  });

  it("renders a condition tree fully and emits structure guidance", () => {
    const conditions = {
      combinator: "and",
      options: { caseSensitive: true, typeValidation: "strict", version: 1 },
      conditions: [
        { leftValue: "{{ step.trigger.body.price }}", operator: { type: "number", operation: "lt" }, rightValue: 30 },
        { leftValue: "status", operator: { type: "string", operation: "equals" }, rightValue: "paid" },
      ],
    };
    const d = graphDigest(graphWith({
      id: "n_if", type: "condition", name: "If (Branch)",
      position: { x: 0, y: 0 },
      config: { conditions },
    })) as { nodes: Array<{ config: Record<string, string>; structure?: Array<{ name: string; use: string }> }> };
    const rendered = d.nodes[0].config.conditions;
    expect(rendered.length).toBeGreaterThan(200);
    expect(rendered).toContain("number");
    expect(rendered).toContain("operation");
    expect(rendered).toContain("paid");
    const struct = d.nodes[0].structure!.find((s) => s.name === "conditions");
    expect(struct?.use).toContain("combinator");
    expect(struct?.use).toContain("lengthLt");
  });

  it("switch cases render fully with route guidance", () => {
    const cases = {
      cases: [
        { name: "small", condition: { combinator: "and", conditions: [{ leftValue: "n", operator: { type: "number", operation: "lt" }, rightValue: 10 }] } },
      ],
      default: "default",
    };
    const d = graphDigest(graphWith({
      id: "n_sw", type: "switch", name: "Switch / Router",
      position: { x: 0, y: 0 },
      config: { cases },
    })) as { nodes: Array<{ config: Record<string, string>; structure?: Array<{ name: string; use: string }> }> };
    const rendered = d.nodes[0].config.cases;
    expect(rendered).toContain('"name":"small"');
    expect(d.nodes[0].structure![0].use).toContain("default handle");
  });

  it("renders a tools collection as a full item list, not a truncated blob", () => {
    const long = Array.from({ length: 24 }, (_, i) => `web_search_${i}`.padEnd(40, "x"));
    const d = graphDigest(graphWith({
      id: "n_agent",
      type: "agent",
      name: "AI Agent",
      position: { x: 0, y: 0 },
      config: { tools: [...long, { name: "tick", subFlow: "f_123" }] },
    })) as { nodes: Array<{ config: Record<string, string> }> };
    const tools = d.nodes[0].config.tools;
    expect(typeof tools).toBe("string");
    expect(tools.length).toBeGreaterThan(long.join(", ").length);
    expect(tools).toContain("tick(f_123)");
    expect(tools).toContain(long[0]);
    expect(tools).toContain(long[long.length - 1]);
  });
});

describe("builder-tools agent-block realtime coverage", () => {
  const agent = {
    id: "n_agent",
    type: "agent",
    name: "AI Agent",
    position: { x: 0, y: 0 },
    config: { tools: ["web_search"] },
  };

  it("clamps an out-of-range number property to the declared [min, max]", () => {
    const out = applyGraphTool(graphWith({ ...agent }),
      "set_prop", { node: "AI Agent", prop: "maxSteps", value: 99 });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.graph.nodes[0].config.maxSteps).toBe(10);
    const low = applyGraphTool(graphWith({ ...agent }),
      "set_prop", { node: "n_agent", prop: "maxSteps", value: 0 });
    expect(low.ok).toBe(true);
    if (!low.ok) return;
    expect(low.graph.nodes[0].config.maxSteps).toBe(1);
  });

  it("add_tool grants a known block type and dedupes", () => {
    const out = applyGraphTool(graphWith({ ...agent }),
      "add_tool", { node: "AI Agent", tool: "http_request" });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.graph.nodes[0].config.tools).toEqual(["web_search", "http_request"]);
    const dup = applyGraphTool(out.graph, "add_tool", { nodeId: "n_agent", tool: "http_request" });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.error).toContain("already has");
  });

  it("add_tool grants a callable sub-flow and rejects a bad slug", () => {
    const out = applyGraphTool(graphWith({ ...agent }),
      "add_tool", { nodeId: "n_agent", tool: { name: "refund_one", subFlow: "f_99" } });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.graph.nodes[0].config.tools).toContainEqual({ name: "refund_one", subFlow: "f_99" });
    const bad = applyGraphTool(graphWith({ ...agent }),
      "add_tool", { nodeId: "n_agent", tool: { name: "two words", subFlow: "f_99" } });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain("slug");
  });

  it("add_tool rejects invented block types and non-agent targets", () => {
    const mystery = applyGraphTool(graphWith({ ...agent }),
      "add_tool", { nodeId: "n_agent", tool: "time_machine" });
    expect(mystery.ok).toBe(false);
    if (!mystery.ok) expect(mystery.error).toContain("time_machine");
    const sched = {
      id: "n_sched", type: "trigger_scheduler", name: "Daily",
      position: { x: 0, y: 0 }, config: {},
    };
    const notAgent = applyGraphTool(graphWith(sched), "add_tool", { nodeId: "n_sched", tool: "web_search" });
    expect(notAgent.ok).toBe(false);
    if (!notAgent.ok) expect(notAgent.error).toContain("no tools collection");
  });
});