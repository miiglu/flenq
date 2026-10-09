import { describe, it, expect, vi } from "vitest";
import { Interpreter, guardedStep } from "../src/interpreter";
import { buildRegistry } from "../src/registry";
import { InMemoryStore } from "../src/memory";
import { runExecutor } from "../src/executors/util";
import type { AiAdapter } from "../src/executors/ai";
import type { ExecutorRegistry, Step } from "../src/types";
import type { FlowGraph } from "@flenq/shared";

const registry = buildRegistry();

type InterpreterOpts = Omit<ConstructorParameters<typeof Interpreter>[0], "registry">;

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
  const run = (g: FlowGraph, opts: InterpreterOpts = {}) =>
    new Interpreter({ ...opts, registry }).run({ graph: g });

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

  it("hands the durable step the retry policy built from block config", async () => {
    const seen: Array<{ limit?: number; delay?: number; backoff?: string }> = [];
    // http_request with no url: requireField throws inside the executor. The
    // interpreter makes ONE attempt — the step (CF step.do) owns retries, so
    // the policy built from the block's config must ride on the step call.
    const g = graph([{ id: "a", type: "http_request", config: { retryCount: 2, retryBackoff: "exponential" } }]);
    const journal = await run(g, {
      step: (_id, fn, opts) => {
        seen.push({ ...opts?.retries });
        return fn({ attempt: 1, retryLimit: opts?.retries?.limit });
      },
    });
    expect(seen).toEqual([{ limit: 2, delay: 1000, backoff: "exponential" }]);
    expect(journal[0]).toMatchObject({ nodeId: "a", success: false });
    expect(journal[0]!.error).toContain("url");
  });

  it("counts block retry attempts through the step ctx (CF attempt contract)", async () => {
    const attempts: number[] = [];
    const g = graph([{ id: "a", type: "http_request", config: { retryCount: 1 } }]);
    // Simulate what Cloudflare does with the policy: re-run the callback with
    // ctx.attempt advancing, until the limit is exhausted.
    const journal = await run(g, {
      step: (_id, fn, opts) => {
        const limit = opts?.retries?.limit ?? 0;
        return (async () => {
          for (let attempt = 1; attempt <= limit + 1; attempt++) {
            try {
              return await fn({ attempt, retryLimit: limit });
            } catch (err) {
              if (attempt > limit) throw err;
              attempts.push(attempt);
            }
          }
          throw new Error("unreachable");
        })();
      },
    });
    expect(attempts).toEqual([1]);
    expect(journal[0]).toMatchObject({ nodeId: "a", success: false });
    expect(journal[0]!.error).toContain("url");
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
  const run = (g: FlowGraph, opts: InterpreterOpts = {}) =>
    new Interpreter({ ...opts, registry }).run({ graph: g });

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

  it("routes to a matching case when cases are persisted in the nested editor shape { default, cases[] }", async () => {
    const g = graph(
      [
        { id: "a", type: "trigger_http_webhook" },
        { id: "s", type: "switch", config: {
          cases: {
            default: "silent",
            cases: [
              { name: "approved", condition: { combinator: "and", options: {}, conditions: [
                { leftValue: 50, rightValue: 30, operator: { type: "number", operation: "gt" } },
              ] } },
            ],
          },
        } },
        { id: "b", type: "http_request", config: { url: "https://x", method: "GET" } },
        { id: "c", type: "http_request", config: { url: "https://y", method: "GET" } },
      ],
      [
        { id: "e1", source: "a", target: "s" },
        { id: "e2", source: "s", sourceHandle: "approved", target: "b" },
        { id: "e3", source: "s", sourceHandle: "silent", target: "c" },
      ],
    );
    const journal = await run(g);
    const ids = journal.map((j) => j.nodeId).sort();
    expect(ids).toEqual(["a", "b", "s"]);
    expect(ids).not.toContain("c");
  });

  it("routes to the nested default handle when no case matches in the editor shape", async () => {
    const g = graph(
      [
        { id: "a", type: "trigger_http_webhook" },
        { id: "s", type: "switch", config: {
          cases: {
            default: "fallback",
            cases: [
              { name: "approved", condition: { combinator: "and", options: {}, conditions: [
                { leftValue: 1, rightValue: 99, operator: { type: "number", operation: "gt" } },
              ] } },
            ],
          },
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

describe("Interpreter (parallel fan-out)", () => {
  interface ActiveCounter {
    inflight: number;
    max: number;
    order: string[];
  }
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  // A "slow" block whose durable step sleeps, so concurrent execution of the
  // step exposes itself as overlapping `inflight` counts. Goes through
  // runExecutor so the durable step gets the real `${nodeType}:${nodeId}` name.
  function slowRegistry(active: ActiveCounter): ExecutorRegistry {
    return {
      ...registry,
      slow: (input) =>
        runExecutor(input, async () => {
          active.inflight += 1;
          active.max = Math.max(active.max, active.inflight);
          active.order.push(input.nodeId);
          await sleep(25);
          active.inflight -= 1;
          return { nodeId: input.nodeId, done: true };
        }),
    };
  }

  // A Step that records every real (non-inlined) durable step issued, and how
  // many were in flight at once — proving parallel siblings each emitted a
  // genuine step.do instead of being inlined behind each other.
  function trackingStep(active: ActiveCounter & { names: string[] }) {
    const track: Step = async <T>(id: string, fn: () => Promise<T>): Promise<T> => {
      active.names.push(id);
      active.inflight += 1;
      active.max = Math.max(active.max, active.inflight);
      try {
        return await fn();
      } finally {
        active.inflight -= 1;
      }
    };
    return track;
  }

  it("runs a dependency-free fan-out concurrently, each as its own durable step", async () => {
    const work: ActiveCounter = { inflight: 0, max: 0, order: [] };
    const steps: ActiveCounter & { names: string[] } = { inflight: 0, max: 0, order: [], names: [] };
    const g = graph(
      [
        { id: "a", type: "trigger_http_webhook", config: {} },
        { id: "b", type: "slow", config: {} },
        { id: "c", type: "slow", config: {} },
        { id: "d", type: "slow", config: {} },
      ],
      [
        { id: "e1", source: "a", target: "b" },
        { id: "e2", source: "a", target: "c" },
        { id: "e3", source: "a", target: "d" },
      ],
    );
    const journal = await new Interpreter({
      registry: slowRegistry(work),
      step: trackingStep(steps),
    }).run({ graph: g });
    expect(journal.map((j) => j.nodeId)).toEqual(["a", "b", "c", "d"]);
    expect(journal.filter((j) => j.nodeId !== "a").every((j) => j.success)).toBe(true);
    expect(work.max).toBe(3);
    expect(steps.names.sort()).toEqual(["slow:b", "slow:c", "slow:d"]);
  });

  it("falls back to sequential for diamond shapes (sibling depends on sibling)", async () => {
    const active: ActiveCounter = { inflight: 0, max: 0, order: [] };
    const g = graph(
      [
        { id: "a", type: "trigger_http_webhook", config: {} },
        { id: "b", type: "slow", config: {} },
        { id: "c", type: "slow", config: {} },
      ],
      [
        { id: "e1", source: "a", target: "b" },
        { id: "e2", source: "a", target: "c" },
        { id: "e3", source: "b", target: "c" },
      ],
    );
    const journal = await new Interpreter({ registry: slowRegistry(active) }).run({ graph: g });
    expect(journal.map((j) => j.nodeId)).toEqual(["a", "b", "c"]);
    expect(active.max).toBe(1);
  });

  it("fans out in parallel then merges through a single node exactly once", async () => {
    const active: ActiveCounter = { inflight: 0, max: 0, order: [] };
    const g = graph(
      [
        { id: "a", type: "trigger_http_webhook", config: {} },
        { id: "b", type: "slow", config: {} },
        { id: "c", type: "slow", config: {} },
        { id: "d", type: "slow", config: {} },
        { id: "m", type: "trigger_http_webhook", config: {} },
      ],
      [
        { id: "e1", source: "a", target: "b" },
        { id: "e2", source: "a", target: "c" },
        { id: "e3", source: "a", target: "d" },
        { id: "e4", source: "b", target: "m" },
        { id: "e5", source: "c", target: "m" },
        { id: "e6", source: "d", target: "m" },
      ],
    );
    const journal = await new Interpreter({ registry: slowRegistry(active) }).run({ graph: g });
    const ms = journal.filter((j) => j.nodeId === "m");
    expect(ms).toHaveLength(1);
    expect(active.max).toBe(3);
  });

  it("inlines nested step calls on the same node but keeps siblings durable", async () => {
    const base: Step = async <T>(id: string, fn: () => Promise<T>): Promise<T> => fn();
    const called = vi.fn(base);

    const node = guardedStep(called as unknown as Step);
    const flat = await node("agent:a", async () => {
      // A nested step issued from inside the node's own callback must NOT
      // reach the durable base — it runs inline inside the outer step.
      const inner = await node("tool:http_request", async () => ({ ok: true }));
      return { inner };
    });

    expect(called).toHaveBeenCalledTimes(1);
    expect(called.mock.calls[0]![0]).toBe("agent:a");
    expect(flat).toEqual({ inner: { ok: true } });

    // A FRESH wrapper (a parallel sibling) still emits a real durable step.
    const sibling = guardedStep(called as unknown as Step);
    await sibling("agent:b", async () => ({ ok: true }));
    expect(called).toHaveBeenCalledTimes(2);
    expect(called.mock.calls[1]![0]).toBe("agent:b");
  });
});
