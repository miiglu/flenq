import { describe, it, expect } from "vitest";
import { auditFlowGraph, type AuditFinding } from "../src/flow/audit";
import type { FlowEdge, FlowGraph, FlowNode } from "../src/flow/graph";

const node = (
  id: string,
  type: string,
  config: Record<string, unknown> = {},
  extra: Partial<FlowNode> = {},
): FlowNode => ({ id, type, name: id, position: { x: 0, y: 0 }, config, ...extra });

const edge = (
  id: string,
  source: string,
  target: string,
  opts: { sourceHandle?: string; targetHandle?: string } = {},
): FlowEdge => ({ id, source, target, ...opts });

const graph = (nodes: FlowNode[], edges: FlowEdge[] = []): FlowGraph => ({ nodes, edges });

const codes = (fs: AuditFinding[], level?: "error" | "warning"): string[] =>
  fs.filter((f) => !level || f.level === level).map((f) => f.code);

const happyPath = (): FlowGraph =>
  graph(
    [
      node("n1", "trigger_scheduler", { mode: "cron", cron: "0 9 * * *" }),
      node("n2", "http_request", { method: "GET", url: "https://api.example.com" }),
      node("n3", "chat_output", { text: "done" }),
    ],
    [edge("e1", "n1", "n2"), edge("e2", "n2", "n3")],
  );

describe("auditFlowGraph — happy path", () => {
  it("a fully wired flow yields no findings", () => {
    expect(auditFlowGraph(happyPath())).toEqual([]);
  });

  it("agent + memory + telegram reply wired correctly yields no findings", () => {
    const g = graph(
      [
        node("t", "telegram_input"),
        node("m", "memory"),
        node("a", "agent", { systemPrompt: "You are helpful.", prompt: "{{ step.t.text }}" }),
        node("r", "telegram_output", { kind: "text", text: "{{ step.a.text }}" }),
      ],
      [
        edge("e1", "t", "a"),
        edge("e2", "m", "a", { targetHandle: "memory" }),
        edge("e3", "a", "r"),
      ],
    );
    expect(auditFlowGraph(g)).toEqual([]);
  });
});

describe("A. structure", () => {
  it("A5 EMPTY_GRAPH on an empty canvas", () => {
    expect(codes(auditFlowGraph(graph([])))).toEqual(["EMPTY_GRAPH"]);
  });

  it("A1 DUPLICATE_NODE_ID for two nodes sharing an id", () => {
    const g = graph([node("x", "delay"), node("x", "delay"), node("t", "chat_input")]);
    expect(codes(auditFlowGraph(g))).toContain("DUPLICATE_NODE_ID");
  });

  it("A2 DUPLICATE_EDGE_ID for two edges sharing an id", () => {
    const g = graph(
      [node("t", "chat_input"), node("o", "chat_output", { text: "hi" })],
      [edge("e", "t", "o"), edge("e", "t", "o")],
    );
    expect(codes(auditFlowGraph(g))).toContain("DUPLICATE_EDGE_ID");
  });

  it("A3 EDGE_UNKNOWN_TARGET / EDGE_UNKNOWN_SOURCE for dangling wires", () => {
    const g = graph(
      [node("t", "chat_input"), node("o", "chat_output", { text: "hi" })],
      [edge("e1", "t", "ghost"), edge("e2", "phantom", "o")],
    );
    const c = codes(auditFlowGraph(g));
    expect(c).toContain("EDGE_UNKNOWN_TARGET");
    expect(c).toContain("EDGE_UNKNOWN_SOURCE");
  });

  it("A4 UNKNOWN_BLOCK_TYPE for a type not in the catalog", () => {
    const g = graph([node("t", "chat_input"), node("z", "not_a_real_block")]);
    expect(codes(auditFlowGraph(g))).toContain("UNKNOWN_BLOCK_TYPE");
  });
});

describe("B. wiring", () => {
  it("B1 NO_ENTRY_NODE when every block has an incoming edge", () => {
    const g = graph(
      [node("a", "delay"), node("b", "delay")],
      [edge("e1", "a", "b"), edge("e2", "b", "a")],
    );
    expect(codes(auditFlowGraph(g))).toContain("NO_ENTRY_NODE");
  });

  it("B2 NO_TRIGGER_ENTRY when the only entry is not a trigger", () => {
    const g = graph([node("o", "chat_output", { text: "hi" })]);
    expect(codes(auditFlowGraph(g))).toContain("NO_TRIGGER_ENTRY");
  });

  it("B3 EDGE_INTO_SOURCE for a wire into a trigger", () => {
    const g = graph(
      [node("t", "chat_input"), node("o", "chat_output", { text: "hi" })],
      [edge("e1", "t", "o"), edge("e2", "o", "t")],
    );
    const fs = auditFlowGraph(g);
    expect(fs.some((f) => f.code === "EDGE_INTO_SOURCE" && f.edgeId === "e2")).toBe(true);
  });

  it("B3 wires into memory are legal (templates route branches there for ordering)", () => {
    const g = graph(
      [
        node("t", "chat_input"),
        node("s", "switch", { cases: { default: "silent", cases: [{ name: "message" }] } }),
        node("m", "memory"),
        node("a", "agent", { systemPrompt: "s", prompt: "p" }),
        node("r", "telegram_output", { kind: "text", text: "{{ step.a.text }}" }),
      ],
      [
        edge("e1", "t", "s"),
        edge("e2", "s", "m", { sourceHandle: "message" }),
        edge("e3", "m", "a", { targetHandle: "memory" }),
        edge("e4", "a", "r"),
      ],
    );
    expect(auditFlowGraph(g)).toEqual([]);
  });

  it("wiring out of a telegram_output into another block is legal", () => {
    const g = graph(
      [
        node("t", "chat_input"),
        node("r", "telegram_output", { kind: "poll", pollConfig: { question: "Pick", options: ["A", "B"] } }),
        node("d", "data_store", { operation: "select", table: "votes" }),
      ],
      [edge("e1", "t", "r"), edge("e2", "r", "d", { sourceHandle: "main" })],
    );
    expect(auditFlowGraph(g)).toEqual([]);
  });

  it("B5 CONDITION_EDGE_NO_HANDLE when a condition wire has no branch label", () => {
    const g = graph(
      [
        node("t", "chat_input"),
        node("c", "condition", { conditions: { conditions: [{ leftValue: "x", operator: { type: "string", operation: "notEmpty" }, rightValue: "" }] } }),
        node("o", "chat_output", { text: "hi" }),
      ],
      [edge("e1", "t", "c"), edge("e2", "c", "o")],
    );
    expect(codes(auditFlowGraph(g))).toContain("CONDITION_EDGE_NO_HANDLE");
  });

  it("B5 EDGE_BAD_SOURCE_HANDLE for a bogus branch label", () => {
    const g = graph(
      [
        node("t", "chat_input"),
        node("c", "condition", { conditions: { conditions: [{ leftValue: "x", operator: { type: "string", operation: "notEmpty" }, rightValue: "" }] } }),
        node("o", "chat_output", { text: "hi" }),
      ],
      [edge("e1", "t", "c"), edge("e2", "c", "o", { sourceHandle: "maybe" })],
    );
    expect(codes(auditFlowGraph(g))).toContain("EDGE_BAD_SOURCE_HANDLE");
  });

  it("B5 EDGE_BAD_TARGET_HANDLE for a bogus input port", () => {
    const g = graph(
      [node("t", "chat_input"), node("o", "chat_output", { text: "hi" })],
      [edge("e1", "t", "o", { targetHandle: "side" })],
    );
    expect(codes(auditFlowGraph(g))).toContain("EDGE_BAD_TARGET_HANDLE");
  });

  it("B5 SWITCH_EDGE_NO_HANDLE when a switch wire has no case label", () => {
    const g = graph(
      [
        node("t", "chat_input"),
        node("s", "switch", { cases: [{ name: "hot" }] }),
        node("o", "chat_output", { text: "hi" }),
      ],
      [edge("e1", "t", "s"), edge("e2", "s", "o")],
    );
    expect(codes(auditFlowGraph(g))).toContain("SWITCH_EDGE_NO_HANDLE");
  });

  it("B5 switch case handles from the editor's wrapper config are valid", () => {
    const g = graph(
      [
        node("t", "chat_input"),
        node("s", "switch", {
          cases: {
            default: "silent",
            cases: [{ name: "message" }, { name: "poll_answer" }],
          },
        }),
        node("o", "chat_output", { text: "hi" }),
        node("p", "chat_output", { text: "vote" }),
      ],
      [
        edge("e1", "t", "s"),
        edge("e2", "s", "o", { sourceHandle: "message" }),
        edge("e3", "s", "p", { sourceHandle: "poll_answer" }),
      ],
    );
    expect(codes(auditFlowGraph(g))).not.toContain("EDGE_BAD_SOURCE_HANDLE");
    expect(codes(auditFlowGraph(g))).not.toContain("SWITCH_NO_CASES");
  });

  it("B6 BRANCH_NO_EDGES for a condition wired to nothing downstream", () => {
    const g = graph(
      [
        node("t", "chat_input"),
        node("c", "condition", { conditions: { conditions: [{ leftValue: "x", operator: { type: "string", operation: "notEmpty" }, rightValue: "" }] } }),
      ],
      [edge("e1", "t", "c")],
    );
    expect(codes(auditFlowGraph(g))).toContain("BRANCH_NO_EDGES");
  });

  it("a condition wired on only one side is normal, not a finding", () => {
    const g = graph(
      [
        node("t", "chat_input"),
        node("c", "condition", { conditions: { conditions: [{ leftValue: "x", operator: { type: "string", operation: "notEmpty" }, rightValue: "" }] } }),
        node("o", "chat_output", { text: "hi" }),
      ],
      [edge("e1", "t", "c"), edge("e2", "c", "o", { sourceHandle: "true" })],
    );
    expect(auditFlowGraph(g)).toEqual([]);
  });

  it("a switch with an unwired default is normal, not a finding", () => {
    const g = graph(
      [
        node("t", "chat_input"),
        node("s", "switch", { cases: { default: "silent", cases: [{ name: "hot" }] } }),
        node("o", "chat_output", { text: "hi" }),
      ],
      [edge("e1", "t", "s"), edge("e2", "s", "o", { sourceHandle: "hot" })],
    );
    expect(auditFlowGraph(g)).toEqual([]);
  });

  it("B9 ORPHAN_NODE for a block with no path from a trigger", () => {
    const g = graph([
      node("t", "chat_input"),
      node("o", "chat_output", { text: "hi" }),
      node("d", "delay"),
    ]);
    const fs = auditFlowGraph(g);
    expect(fs.some((f) => f.code === "ORPHAN_NODE" && f.nodeId === "d")).toBe(true);
  });

  it("B10 AGENT_MEMORY_SOURCE when memory input comes from a non-memory block", () => {
    const g = graph(
      [
        node("t", "chat_input"),
        node("a", "agent", { systemPrompt: "s", prompt: "p" }),
        node("o", "chat_output", { text: "hi" }),
      ],
      [
        edge("e1", "t", "a"),
        edge("e2", "t", "a", { targetHandle: "memory" }),
        edge("e3", "a", "o"),
      ],
    );
    expect(codes(auditFlowGraph(g))).toContain("AGENT_MEMORY_SOURCE");
  });

  it("B11 MEMORY_UNWIRED warns for a memory block feeding no agent", () => {
    const g = graph([
      node("t", "chat_input"),
      node("o", "chat_output", { text: "hi" }),
      node("m", "memory"),
    ]);
    const fs = auditFlowGraph(g);
    expect(fs.some((f) => f.code === "MEMORY_UNWIRED" && f.level === "warning")).toBe(true);
    // memory is never reported as an orphan — B11 owns it
    expect(fs.some((f) => f.code === "ORPHAN_NODE" && f.nodeId === "m")).toBe(false);
  });

  it("B12 CYCLE warns on a loop", () => {
    const g = graph(
      [
        node("t", "chat_input"),
        node("a", "delay"),
        node("b", "delay"),
        node("o", "chat_output", { text: "hi" }),
      ],
      [edge("e1", "t", "a"), edge("e2", "a", "b"), edge("e3", "b", "a"), edge("e4", "b", "o")],
    );
    expect(codes(auditFlowGraph(g))).toContain("CYCLE");
  });
});

describe("C. fields", () => {
  it("C1 FIELD_REQUIRED for each rules-table case", () => {
    const cases: Array<[string, FlowNode, string]> = [
      ["webhook path", node("w", "trigger_http_webhook", {}), "path"],
      ["scheduler cron", node("s", "trigger_scheduler", { mode: "cron" }), "cron"],
      ["scheduler fireAt", node("s", "trigger_scheduler", { mode: "fireAt" }), "fireAt"],
      ["data change table", node("d", "trigger_data_change", {}), "table"],
      ["http url", node("h", "http_request", {}), "url"],
      ["run_code body", node("c", "run_code", {}), "code"],
      ["custom subFlow", node("f", "custom", {}), "subFlow"],
      ["ai prompt", node("i", "ai", {}), "prompt"],
      ["web_search query", node("w", "web_search", {}), "query"],
      ["vision imageUrl", node("v", "vision", {}), "imageUrl"],
      ["image_gen prompt", node("g", "image_gen", {}), "prompt"],
      ["browser url", node("b", "browser", { action: "goto" }), "url"],
      ["media get key", node("m", "media", { operation: "get" }), "key"],
      ["media delete key", node("m", "media", { operation: "delete" }), "key"],
    ];
    for (const [label, n, path] of cases) {
      const fs = auditFlowGraph(graph([node("t", "chat_input"), n]));
      expect(fs.some((f) => f.code === "FIELD_REQUIRED" && f.path === path), label).toBe(true);
    }
  });

  it("C1 warning-level rules: delay with no amount, media put with no content", () => {
    const d = auditFlowGraph(graph([node("t", "chat_input"), node("w", "delay")]));
    expect(d).toContainEqual(expect.objectContaining({ code: "FIELD_REQUIRED", level: "warning", path: "amount" }));
    const m = auditFlowGraph(graph([node("t", "chat_input"), node("s", "media", { operation: "put" })]));
    expect(m).toContainEqual(expect.objectContaining({ code: "FIELD_REQUIRED", level: "warning", path: "data" }));
  });

  it("C1 browser url not required for live_view/handoff or when bound", () => {
    const h = auditFlowGraph(graph([node("t", "chat_input"), node("b", "browser", { action: "handoff", instructions: "verify" })]));
    expect(h.some((f) => f.code === "FIELD_REQUIRED" && f.path === "url")).toBe(false);
    const bound = auditFlowGraph(graph([node("t", "chat_input"), node("b", "browser", { action: "goto", url: "{{ step.t.url }}" })]));
    expect(bound.some((f) => f.code === "FIELD_REQUIRED" && f.path === "url")).toBe(false);
  });

  it("C2 data_store operation-conditional fields", () => {
    const qs = auditFlowGraph(graph([node("t", "chat_input"), node("d", "data_store", { operation: "query" })]));
    expect(qs.some((f) => f.code === "FIELD_REQUIRED" && f.path === "sql")).toBe(true);
    const ins = auditFlowGraph(graph([node("t", "chat_input"), node("d", "data_store", { operation: "insert", table: "users" })]));
    expect(ins.some((f) => f.code === "FIELD_REQUIRED" && f.path === "values")).toBe(true);
    const sel = auditFlowGraph(graph([node("t", "chat_input"), node("d", "data_store", { operation: "select" })]));
    expect(sel.some((f) => f.code === "FIELD_REQUIRED" && f.path === "table")).toBe(true);
  });

  it("C3/C4 agent prompt findings", () => {
    const both = auditFlowGraph(graph([node("t", "chat_input"), node("a", "agent", {})]));
    expect(both).toContainEqual(expect.objectContaining({ code: "AGENT_PROMPTS_EMPTY", level: "error" }));
    const one = auditFlowGraph(graph([node("t", "chat_input"), node("a", "agent", { systemPrompt: "You are helpful." })]));
    expect(one).toContainEqual(expect.objectContaining({ code: "AGENT_PROMPT_ONE_EMPTY", level: "warning", path: "prompt" }));
  });

  it("C5 BYOK_APIKEY_MISSING for agent/ai/web_search/vision/image_gen on a non-platform provider", () => {
    for (const n of [
      node("a", "agent", { provider: "openai", systemPrompt: "s", prompt: "p" }),
      node("a", "ai", { provider: "openai", prompt: "p" }),
      node("a", "web_search", { provider: "brave", query: "q" }),
      node("v", "vision", { provider: "openai", imageUrl: "https://x.com/a.png" }),
      node("g", "image_gen", { provider: "openai", prompt: "a cat" }),
    ]) {
      const fs = auditFlowGraph(graph([node("t", "chat_input"), n]));
      expect(fs.some((f) => f.code === "BYOK_APIKEY_MISSING" && f.path === "apiKey"), n.type).toBe(true);
    }
    // platform provider needs no key (either platform token; unset is also fine)
    const ok = auditFlowGraph(graph([node("t", "chat_input"), node("a", "ai", { provider: "platform", prompt: "p" })]));
    expect(codes(ok)).not.toContain("BYOK_APIKEY_MISSING");
    const wf = auditFlowGraph(graph([node("t", "chat_input"), node("a", "ai", { provider: "workers-ai", prompt: "p" })]));
    expect(codes(wf)).not.toContain("BYOK_APIKEY_MISSING");
    const unset = auditFlowGraph(graph([node("t", "chat_input"), node("a", "ai", { prompt: "p" })]));
    expect(codes(unset)).not.toContain("BYOK_APIKEY_MISSING");
  });

  it("C6 LITERAL_SECRET warns on a pasted raw key, not on a vault binding", () => {
    const raw = auditFlowGraph(graph([node("t", "chat_input"), node("a", "ai", { provider: "openai", prompt: "p", apiKey: "sk-raw123" })]));
    expect(raw).toContainEqual(expect.objectContaining({ code: "LITERAL_SECRET", level: "warning", path: "apiKey" }));
    const vault = auditFlowGraph(graph([node("t", "chat_input"), node("a", "ai", { provider: "openai", prompt: "p", apiKey: "{{ secret:openai_key }}" })]));
    expect(codes(vault)).not.toContain("LITERAL_SECRET");
    expect(codes(vault)).not.toContain("BYOK_APIKEY_MISSING");
  });

  it("C7 BINDING_MISSING_NODE for a step ref to an absent block", () => {
    const g = graph([node("t", "chat_input"), node("h", "http_request", { url: "https://x.com/{{ step.ghost.id }}" })]);
    expect(codes(auditFlowGraph(g))).toContain("BINDING_MISSING_NODE");
  });

  it("C8 BINDING_NOT_ANCESTOR for a forward/sibling reference", () => {
    const g = graph(
      [
        node("t", "chat_input"),
        node("h", "http_request", { url: "https://x.com", headers: "{{ step.o.text }}" }),
        node("o", "chat_output", { text: "hi" }),
      ],
      [edge("e1", "t", "h"), edge("e2", "h", "o")],
    );
    const fs = auditFlowGraph(g);
    expect(fs.some((f) => f.code === "BINDING_NOT_ANCESTOR" && f.path === "headers")).toBe(true);
  });

  it("bindings to real ancestors are clean", () => {
    const g = graph(
      [
        node("t", "chat_input"),
        node("a", "agent", { systemPrompt: "s", prompt: "{{ step.t.text }}" }),
        node("o", "chat_output", { text: "{{ step.a.text }}" }),
      ],
      [edge("e1", "t", "a"), edge("e2", "a", "o")],
    );
    expect(auditFlowGraph(g)).toEqual([]);
  });

  it("C9 BAD_OPTION_VALUE for a value outside the declared list", () => {
    const g = graph([node("t", "chat_input"), node("h", "http_request", { method: "FETCH", url: "https://x.com" })]);
    expect(codes(auditFlowGraph(g))).toContain("BAD_OPTION_VALUE");
  });

  it("C10 structured config findings", () => {
    const cond = auditFlowGraph(graph([node("t", "chat_input"), node("c", "condition", { conditions: {} })]));
    expect(codes(cond)).toContain("CONDITION_NO_RULES");
    const sw = auditFlowGraph(graph([node("t", "chat_input"), node("s", "switch", { cases: [] })]));
    expect(codes(sw)).toContain("SWITCH_NO_CASES");
    const kb = auditFlowGraph(graph([node("t", "chat_input"), node("r", "telegram_output", { kind: "text", text: "hi", keyboard: "{ not json" })]));
    expect(codes(kb)).toContain("TELEGRAM_KEYBOARD_MALFORMED");
    const shape = auditFlowGraph(graph([node("t", "chat_input"), node("r", "telegram_output", { kind: "text", text: "hi", keyboard: { inline: true } })]));
    expect(codes(shape)).toContain("TELEGRAM_KEYBOARD_SHAPE");
  });

  it("C11 REPLY_NO_CONTENT for an unwired reply block with nothing set", () => {
    const g = graph([node("t", "chat_input"), node("o", "chat_output")]);
    expect(codes(auditFlowGraph(g))).toContain("REPLY_NO_CONTENT");
    const poll = auditFlowGraph(graph([node("t", "chat_input"), node("r", "telegram_output", { kind: "poll" })]));
    expect(poll.some((f) => f.code === "REPLY_NO_CONTENT" && f.path === "pollConfig")).toBe(true);
    const venue = auditFlowGraph(graph([node("t", "chat_input"), node("r", "telegram_output", { kind: "venue" })]));
    expect(venue.some((f) => f.code === "REPLY_NO_CONTENT" && f.path === "venueConfig")).toBe(true);
  });

  it("C11 venue with venueConfig set is clean; deleteMessage sends no content", () => {
    const venue = auditFlowGraph(
      graph([
        node("t", "chat_input"),
        node("r", "telegram_output", { kind: "venue", venueConfig: { latitude: 1, longitude: 2, title: "HQ", address: "1 Main St" } }),
      ]),
    );
    expect(codes(venue)).not.toContain("REPLY_NO_CONTENT");
    const del = auditFlowGraph(graph([node("t", "chat_input"), node("r", "telegram_output", { kind: "text", deleteMessage: true })]));
    expect(codes(del)).not.toContain("REPLY_NO_CONTENT");
  });

  it("C10 TELEGRAM_CONFIG_MALFORMED for a bad poll config JSON", () => {
    const g = graph([node("t", "chat_input"), node("r", "telegram_output", { kind: "poll", pollConfig: "{ not json" })]);
    expect(codes(auditFlowGraph(g))).toContain("TELEGRAM_CONFIG_MALFORMED");
  });

  it("C12 MALFORMED_BINDING for {{ … }} that is not step/globals/secret", () => {
    const g = graph([node("t", "chat_input"), node("h", "http_request", { url: "https://x.com/{{ foo.bar }}" })]);
    expect(codes(auditFlowGraph(g))).toContain("MALFORMED_BINDING");
  });
});
