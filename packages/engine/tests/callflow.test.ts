import { describe, it, expect } from "vitest";
import { callFlowImpl, type CallFlowContext } from "../src/interpreter";
import type { Executor, ExecutorInput, NodeOutput, ExecutorRegistry } from "../src/types";
import type { FlowGraph } from "@flenq/shared";

function graph(nodes: Array<{ id: string; type: string; config?: Record<string, unknown> }>): FlowGraph {
  return {
    nodes: nodes.map((n) => ({ id: n.id, type: n.type, position: { x: 0, y: 0 }, config: n.config ?? {} })),
    edges: [],
  };
}

const echo: Executor = async (ctx: ExecutorInput): Promise<NodeOutput> => ({ out: ctx.config.value });
const leaf: Executor = async () => ({ v: 42 });
// A node that invokes a sub-flow by id and returns one of its outputs.
const caller: Executor = async (ctx: ExecutorInput): Promise<NodeOutput> => {
  const r = await ctx.callFlow!({ id: String(ctx.config.sub), inputs: { x: 5 }, outputNodes: ["leaf"] });
  return { subOut: r.outputs.leaf };
};

const registry: ExecutorRegistry = { echo, leaf, caller };

const subFlows: Record<string, FlowGraph> = {
  sub: graph([{ id: "leaf", type: "leaf" }]),
  a: graph([{ id: "c1", type: "caller", config: { sub: "b" } }]),
  b: graph([{ id: "c2", type: "caller", config: { sub: "c" } }]),
  c: graph([{ id: "c3", type: "caller", config: { sub: "d" } }]),
  d: graph([{ id: "leaf", type: "leaf" }]),
  self: graph([{ id: "c", type: "caller", config: { sub: "self" } }]),
};

function ctx(overrides: Partial<CallFlowContext> = {}): CallFlowContext {
  return {
    registry,
    step: (_, fn) => fn(),
    signal: new AbortController().signal,
    log: () => {},
    resolveFlow: (id: string) => subFlows[id],
    ...overrides,
  };
}

describe("callFlowImpl (shared sub-flow primitive)", () => {
  it("runs an inline sub-flow and returns requested outputs", async () => {
    const r = await callFlowImpl(
      ctx(),
      { flow: graph([{ id: "a", type: "echo", config: { value: "hi" } }]), outputNodes: ["a"] },
      [],
      8,
    );
    expect(r.outputs.a).toEqual({ out: "hi" });
    expect(r.all.a).toEqual({ out: "hi" });
    expect(r.journal).toHaveLength(1);
  });

  it("surfaces inputs to the sub-flow via globals._input", async () => {
    const r = await callFlowImpl(
      ctx(),
      { flow: graph([{ id: "a", type: "echo", config: { value: "{{ globals._input.x }}" } }]), outputNodes: ["a"], inputs: { x: 5 } },
      [],
      8,
    );
    expect(r.outputs.a).toEqual({ out: 5 });
    expect(r.all.a).toEqual({ out: 5 });
  });

  it("isolates the sub-flow's outputs from the parent run", async () => {
    const r = await callFlowImpl(ctx(), { id: "sub", outputNodes: ["leaf"] }, [], 8);
    expect(r.outputs.leaf).toEqual({ v: 42 });
    // The sub-flow node id "leaf" is namespaced within the sub-run, not leaked.
    expect(r.all.leaf).toEqual({ v: 42 });
  });

  it("throws on exceeding the nesting depth cap (entry guard)", async () => {
    await expect(callFlowImpl(ctx(), { id: "sub" }, [], 0)).rejects.toThrow(/max nesting depth/);
  });

  it("throws on a cycle when the sub-flow is already on the call stack", async () => {
    await expect(callFlowImpl(ctx(), { id: "self" }, ["self"], 8)).rejects.toThrow(/cycle detected/);
  });

  it("does not infinite-loop on a self-calling custom flow (guard fires as node failure)", async () => {
    // `self` calls itself; the nested guard throws and is caught as a node
    // failure by the interpreter rather than hanging. The run resolves.
    const r = await callFlowImpl(ctx(), { id: "self" }, [], 8);
    expect(Array.isArray(r.journal)).toBe(true);
  });

  it("throws when a sub-flow id cannot be resolved", async () => {
    await expect(callFlowImpl(ctx(), { id: "missing" }, [], 8)).rejects.toThrow(/no flow resolved/);
  });
});
