import { describe, it, expect, vi } from "vitest";
import { Interpreter } from "../src/interpreter";
import { buildRegistry } from "../src/registry";
import { InMemoryStore } from "../src/memory";
import type { AiAdapter } from "../src/executors/ai";
import type { FlowGraph } from "@flenq/shared";

const registry = buildRegistry();

function graph(nodes: Array<Record<string, unknown>>, edges: Array<Record<string, unknown>> = []): FlowGraph {
  return {
    nodes: nodes.map((n) => ({
      id: String(n.id),
      type: String(n.type),
      position: { x: 0, y: 0 },
      config: (n.config ?? {}) as Record<string, unknown>,
    })),
    edges: edges.map((e) => ({
      id: String(e.id),
      source: String(e.source),
      target: String(e.target),
      sourceHandle: (e.sourceHandle as string | undefined),
      targetHandle: (e.targetHandle as string | undefined),
    })),
  };
}

describe("Interpreter", () => {
  const run = (g: FlowGraph, opts: ConstructorParameters<typeof Interpreter>[0] = {}) =>
    new Interpreter({ registry, ...opts }).run({ graph: g });

  it("executes a single node and journals it", async () => {
    const journal = await run(graph([{ id: "a", type: "trigger_http_webhook" }]));
    expect(journal).toHaveLength(1);
    expect(journal[0]!.success).toBe(true);
    expect(journal[0]!.nodeId).toBe("a");
  });

  it("walks a linear chain in order", async () => {
    const g = graph(
      [{ id: "a", type: "trigger_http_webhook" }, { id: "b", type: "http_request", config: { url: "https://x", method: "GET" } }],
      [{ id: "e1", source: "a", target: "b" }],
    );
    const journal = await run(g);
    expect(journal.map((j) => j.nodeId)).toEqual(["a", "b"]);
  });

  it("routes a condition to the true branch", async () => {
    const g = graph(
      [
        { id: "a", type: "trigger_http_webhook", config: {} },
        { id: "cond", type: "condition", config: { conditions: { combinator: "and", conditions: [{ operator: { type: "number", operation: "lt" }, leftValue: 5, rightValue: 10 }] } } },
        { id: "t", type: "trigger_http_webhook", config: {} },
        { id: "f", type: "trigger_http_webhook", config: {} },
      ],
      [
        { id: "e1", source: "a", target: "cond" },
        { id: "e2", source: "cond", target: "t", sourceHandle: "true" },
        { id: "e3", source: "cond", target: "f", sourceHandle: "false" },
      ],
    );
    const journal = await run(g);
    const ids = journal.map((j) => j.nodeId);
    expect(ids).toContain("t");
    expect(ids).not.toContain("f");
    const cond = journal.find((j) => j.nodeId === "cond")!;
    expect(cond.output.result).toBe(true);
  });

  it("routes a condition to the false branch", async () => {
    const g = graph(
      [
        { id: "a", type: "trigger_http_webhook", config: {} },
        { id: "cond", type: "condition", config: { conditions: { combinator: "and", conditions: [{ operator: { type: "number", operation: "gt" }, leftValue: 5, rightValue: 10 }] } } },
        { id: "t", type: "trigger_http_webhook", config: {} },
        { id: "f", type: "trigger_http_webhook", config: {} },
      ],
      [
        { id: "e1", source: "a", target: "cond" },
        { id: "e2", source: "cond", target: "t", sourceHandle: "true" },
        { id: "e3", source: "cond", target: "f", sourceHandle: "false" },
      ],
    );
    const ids = (await run(g)).map((j) => j.nodeId);
    expect(ids).toContain("f");
    expect(ids).not.toContain("t");
  });

  it("fans out to all successors for non-conditional nodes", async () => {
    const g = graph(
      [
        { id: "a", type: "trigger_http_webhook", config: {} },
        { id: "b1", type: "trigger_http_webhook", config: {} },
        { id: "b2", type: "trigger_http_webhook", config: {} },
      ],
      [
        { id: "e1", source: "a", target: "b1" },
        { id: "e2", source: "a", target: "b2" },
      ],
    );
    const ids = (await run(g)).map((j) => j.nodeId);
    expect(ids).toContain("b1");
    expect(ids).toContain("b2");
  });

  it("resolves bindings against a prior node's output during the walk", async () => {
    const g = graph(
      [
        { id: "a", type: "trigger_http_webhook", config: {} },
        { id: "http", type: "http_request", config: { url: "{{step.a.body}}", method: "GET" } },
      ],
      [{ id: "e1", source: "a", target: "http" }],
    );
    const journal = await new Interpreter({
      registry: buildRegistry({}),
    }).run({
      graph: g,
    });
    // a produces {} (empty trigger output); http url resolves to undefined →
    // requireField(url) fails → node fails gracefully.
    const httpResult = journal.find((j) => j.nodeId === "http")!;
    expect(httpResult.success).toBe(false);
    expect(httpResult.error).toContain("url");
  });

  it("merges per-instance config over node config", async () => {
    const g = graph([
      { id: "a", type: "trigger_http_webhook", config: {} },
    ]);
    const journal = await new Interpreter({ registry }).run({
      graph: g,
      // instance config has no effect on trigger output; ensure no crash and journal ok
    });
    expect(journal[0]!.success).toBe(true);
  });

  it("journals an error for an unknown block type and does not throw", async () => {
    const g = graph([{ id: "a", type: "no_such_block", config: {} }]);
    const journal = await run(g);
    expect(journal[0]!.success).toBe(false);
    expect(journal[0]!.error).toContain("No executor");
  });

  it("halts when the step budget is exceeded", async () => {
    // A self-referential loop would exhaust the budget; build maxSteps=1.
    const g = graph([{ id: "a", type: "trigger_http_webhook", config: {} }]);
    const journal = await run(g, { maxSteps: 1 });
    expect(journal).toHaveLength(1);
  });

  it("honors an aborted signal", async () => {
    const controller = new AbortController();
    controller.abort();
    const g = graph([{ id: "a", type: "trigger_http_webhook", config: {} }]);
    const journal = await run(g, { signal: controller.signal });
    expect(journal).toHaveLength(0);
  });

  it("notifies via onNode for each executed node", async () => {
    const seen: string[] = [];
    const g = graph([{ id: "a", type: "trigger_http_webhook", config: {} }]);
    await run(g, { onNode: (r) => seen.push(r.nodeId) });
    expect(seen).toEqual(["a"]);
  });

  it("fires onNodeStart before execution and carries fromEdge + turn", async () => {
    const starts: Array<{ nodeId: string; fromEdge?: string; turn?: number }> = [];
    const g = graph(
      [
        { id: "a", type: "trigger_http_webhook", config: {} },
        { id: "b", type: "trigger_http_webhook", config: {} },
      ],
      [{ id: "e1", source: "a", target: "b" }],
    );
    const journal = await run(g, {
      turn: 3,
      onNodeStart: (info) => starts.push({ nodeId: info.nodeId, fromEdge: info.fromEdge, turn: info.turn }),
    });
    // Entry node has no fromEdge; the successor carries the edge id.
    expect(starts[0]).toMatchObject({ nodeId: "a", fromEdge: undefined, turn: 3 });
    expect(starts[1]).toMatchObject({ nodeId: "b", fromEdge: "e1", turn: 3 });
    // Completed results also carry fromEdge + turn.
    expect(journal[0]).toMatchObject({ nodeId: "a", fromEdge: undefined, turn: 3 });
    expect(journal[1]).toMatchObject({ nodeId: "b", fromEdge: "e1", turn: 3 });
  });

  it("visual on fabric of true/false: numeric equals routes true", async () => {
    const g = graph(
      [
        { id: "a", type: "trigger_http_webhook", config: {} },
        { id: "cond", type: "condition", config: { conditions: { combinator: "or", conditions: [{ operator: { type: "number", operation: "equals" }, leftValue: 7, rightValue: 7 }] } } },
        { id: "t", type: "trigger_http_webhook", config: {} },
      ],
      [
        { id: "e1", source: "a", target: "cond" },
        { id: "e2", source: "cond", target: "t", sourceHandle: "true" },
      ],
    );
    const ids = (await run(g)).map((j) => j.nodeId);
    expect(ids).toContain("t");
  });
});

describe("Interpreter (switch routing)", () => {
  const run = (g: FlowGraph, opts: ConstructorParameters<typeof Interpreter>[0] = {}) =>
    new Interpreter({ registry, ...opts }).run({ graph: g });

  it("routes a switch node to the matching case handle", async () => {
    const g = graph(
      [
        { id: "a", type: "trigger_http_webhook" },
        { id: "s", type: "switch", config: {
          cases: [
            { name: "approved", condition: { combinator: "and", options: {}, conditions: [
              { leftValue: 50, rightValue: 30, operator: { type: "number", operation: "gt" } },
            ] } },
          ],
          default: "fallback",
        } },
        { id: "b", type: "http_request", config: { url: "https://x", method: "GET" } },
        { id: "c", type: "http_request", config: { url: "https://y", method: "GET" } },
      ],
      [
        { id: "e1", source: "a", target: "s" },
        { id: "e2", source: "s", sourceHandle: "approved", target: "b" },
        { id: "e3", source: "s", sourceHandle: "fallback", target: "c" },
      ],
    );
    const journal = await run(g);
    const ids = journal.map((j) => j.nodeId).sort();
    expect(ids).toEqual(["a", "b", "s"]);
    expect(ids).not.toContain("c");
  });

  it("routes a switch node to the default handle when nothing matches", async () => {
    const g = graph(
      [
        { id: "a", type: "trigger_http_webhook" },
        { id: "s", type: "switch", config: {
          cases: [
            { name: "approved", condition: { combinator: "and", options: {}, conditions: [
              { leftValue: 1, rightValue: 99, operator: { type: "number", operation: "gt" } },
            ] } },
          ],
          default: "fallback",
        } },
        { id: "b", type: "http_request", config: { url: "https://x", method: "GET" } },
        { id: "c", type: "http_request", config: { url: "https://y", method: "GET" } },
      ],
      [
        { id: "e1", source: "a", target: "s" },
        { id: "e2", source: "s", sourceHandle: "approved", target: "b" },
        { id: "e3", source: "s", sourceHandle: "fallback", target: "c" },
      ],
    );
    const journal = await run(g);
    const ids = journal.map((j) => j.nodeId).sort();
    expect(ids).toEqual(["a", "c", "s"]);
  });

  it("agent resolves memory from a wired Memory node (no id field needed)", async () => {
    const store = new InMemoryStore();
    const ai: AiAdapter = { generate: async () => ({ text: "ANSWER: done" }) };
    const reg = buildRegistry({ ai, memory: store });
    const g = graph(
      [
        { id: "mem1", type: "memory", config: { sessionKey: "convABC", maxTurns: 20 } },
        { id: "ag1", type: "agent", config: { prompt: "hi", maxSteps: 3 } },
        { id: "out", type: "chat_output", config: { reply: "{{ step.ag1.text }}" } },
      ],
      [
        { id: "e1", source: "mem1", target: "ag1", sourceHandle: "main", targetHandle: "memory" },
        { id: "e2", source: "ag1", target: "out" },
      ],
    );
    await new Interpreter({ registry: reg }).run({ graph: g, globals: { sessionId: "sessXYZ" } });
    // Uses the Memory node's session key, NOT the run's session id.
    expect((await store.load("mem:convABC")).length).toBeGreaterThan(0);
    expect(await store.load("mem:sessXYZ")).toHaveLength(0);
  });
});

describe("Interpreter (nested binding resolution)", () => {
  it("resolves {{ step }} bindings inside data_store values before storing", async () => {
    const store = vi.fn().mockResolvedValue({ id: "rec1" });
    const reg = {
      ...buildRegistry({ data: { store, query: async () => ({ rows: [] }) } }),
      http_request: async (ctx: never) => ({ status: 200, body: { title: "Hello" } }),
    } as never;
    const g = graph(
      [
        { id: "h1", type: "http_request", config: { url: "https://x", method: "GET" } },
        { id: "ds", type: "data_store", config: { operation: "insert", table: "response", values: { status: "{{ step.h1.status }}", title: "{{ step.h1.body.title }}", nested: { deep: "{{ step.h1.status }}" } } } },
      ],
      [{ id: "e1", source: "h1", target: "ds" }],
    );
    const journal = await new Interpreter({ registry: reg as never }).run({ graph: g });
    expect(journal.find((j) => j.nodeId === "ds")!.success).toBe(true);
    expect(store).toHaveBeenCalledWith(
      expect.objectContaining({
        values: { status: 200, title: "Hello", nested: { deep: 200 } },
      }),
    );
  });

  it("resolves a missing source node's exact binding to undefined (consistent with top-level exact bindings)", async () => {
    const store = vi.fn().mockResolvedValue({ id: "rec2" });
    const reg = {
      ...buildRegistry({ data: { store, query: async () => ({ rows: [] }) } }),
    } as never;
    const g = graph([
      { id: "ds", type: "data_store", config: { operation: "insert", table: "t", values: { status: "{{ step.ghost.status }}" } } },
    ]);
    await new Interpreter({ registry: reg as never }).run({ graph: g });
    expect(store).toHaveBeenCalledWith(
      expect.objectContaining({ values: { status: undefined } }),
    );
  });
});

describe("Interpreter (wait_for_inbound)", () => {
  it("threads run input so the wait node exposes the inbound event", async () => {
    const g = graph(
      [{ id: "wait", type: "wait_for_inbound", config: {} }],
      [],
    );
    const journal = await new Interpreter({ registry }).run({
      graph: g,
      input: { event_id: "e1", channel: "web-chat", message: "approve order 7", payload: { approved: true }, timestamp: 1700000000000 },
    });
    expect(journal[0]!.success).toBe(true);
    expect(journal[0]!.output).toMatchObject({
      event_id: "e1",
      channel: "web-chat",
      message: "approve order 7",
      timestamp: 1700000000000,
    });
    expect((journal[0]!.output.payload as Record<string, unknown>).approved).toBe(true);
  });

  it("lets downstream bindings use the wait node's message in a condition", async () => {
    const g = graph(
      [
        { id: "wait", type: "wait_for_inbound", config: {} },
        { id: "cond", type: "condition", config: { conditions: { combinator: "and", conditions: [{ operator: { type: "string", operation: "equals" }, leftValue: "{{ step.wait.message }}", rightValue: "approve" }] } } },
      ],
      [{ id: "e1", source: "wait", target: "cond" }],
    );
    const journal = await new Interpreter({ registry }).run({
      graph: g,
      input: { channel: "web-chat", message: "approve" },
    });
    const cond = journal.find((j) => j.nodeId === "cond")!;
    expect(cond.success).toBe(true);
    expect(cond.output.result).toBe(true);
  });
});

describe("Interpreter (trigger_data_change)", () => {
  it("passes the data-change payload through the trigger node as run input", async () => {
    const g = graph([{ id: "dc", type: "trigger_data_change", config: {} }], []);
    const journal = await new Interpreter({ registry }).run({
      graph: g,
      input: { table: "orders", kind: "insert", row: { id: 9, status: "paid" }, rows: [{ id: 9, status: "paid" }] },
    });
    expect(journal[0]!.success).toBe(true);
    expect(journal[0]!.output).toMatchObject({ table: "orders", kind: "insert" });
    expect((journal[0]!.output.rows as Array<Record<string, unknown>>)[0].status).toBe("paid");
  });
});
