import { describe, it, expect } from "vitest";
import { customExecutor } from "../src/executors/custom";
import { agentExecutor } from "../src/executors/agent";
import { callFlowImpl, Interpreter } from "../src/interpreter";
import type { ExecutorInput, CallFlowFn, ExecutorRegistry } from "../src/types";
import type { AiAdapter, FlowGraph } from "@flenq/shared";

const base = {
  nodeId: "n1",
  nodeType: "custom",
  config: {},
  outputs: {},
  step: (async (_id: string, fn: () => Promise<unknown>) => fn()) as ExecutorInput["step"],
  log: () => {},
  signal: new AbortController().signal,
};
function input(partial: Partial<ExecutorInput>): ExecutorInput {
  return { ...base, ...partial } as ExecutorInput;
}

describe("customExecutor (wired custom block)", () => {
  it("runs a saved sub-flow via callFlow and returns its node outputs", async () => {
    const callFlow: CallFlowFn = async (req) => {
      expect(req.id).toBe("sub1");
      expect(req.inputs).toEqual({ name: "Bob" });
      return { outputs: {}, all: { leaf: { v: 42 } }, journal: [] };
    };
    const out = await customExecutor(input({ config: { subFlow: "sub1", inputs: { name: "Bob" } }, callFlow }));
    expect(out).toEqual({ leaf: { v: 42 } });
  });

  it("returns only projected outputs when outputNodes is set", async () => {
    const callFlow: CallFlowFn = async () => ({
      outputs: { leaf: { v: 42 } },
      all: { leaf: { v: 42 }, other: { x: 1 } },
      journal: [],
    });
    const out = await customExecutor(input({ config: { subFlow: "sub1", outputNodes: ["leaf"] }, callFlow }));
    expect(out).toEqual({ leaf: { v: 42 } });
  });

  it("throws when neither subFlow nor inline flow is provided", async () => {
    await expect(
      customExecutor(input({ config: {}, callFlow: async () => ({ outputs: {}, all: {}, journal: [] }) })),
    ).rejects.toThrow(/subFlow/);
  });

  it("runs end-to-end through the interpreter with a custom node", async () => {
    const registry: ExecutorRegistry = {
      custom: customExecutor,
      leaf: (async (ctx) => ({ v: ctx.config.mult })) as ExecutorRegistry["leaf"],
    };
    const subFlows: Record<string, FlowGraph> = {
      sub1: {
        nodes: [{ id: "leaf", type: "leaf", position: { x: 0, y: 0 }, config: { mult: 21 } }],
        edges: [],
      },
    };
    const g: FlowGraph = {
      nodes: [{ id: "c", type: "custom", position: { x: 0, y: 0 }, config: { subFlow: "sub1" } }],
      edges: [],
    };
    const journal = await new Interpreter({
      registry,
      resolveFlow: (id) => subFlows[id],
    }).run({ graph: g });
    expect(journal[0]!.success).toBe(true);
    expect(journal[0]!.output).toEqual({ leaf: { v: 21 } });
  });
});

function scriptedAdapter(responses: string[]): AiAdapter {
  let i = 0;
  return { generate: async () => ({ text: responses[i++] ?? "ANSWER: done" }) };
}

describe("agent callable function (model-called)", () => {
  it("invokes a user callable via callFlow and feeds the result back", async () => {
    const adapter = scriptedAdapter([
      'TOOL: myFunc\n{"q":"hi"}',
      "ANSWER: done",
    ]);
    const calls: Array<{ id?: string; inputs?: unknown }> = [];
    const exec = agentExecutor(adapter);
    const out = await exec(input({
      nodeId: "agent_01",
      nodeType: "agent",
      config: { provider: "workers-ai", model: "m", prompt: "go", tools: [{ name: "myFunc", subFlow: "sub_x" }] },
      callFlow: async (req) => {
        calls.push({ id: req.id, inputs: req.inputs });
        return { outputs: {}, all: { result: "ok" }, journal: [] };
      },
      toolRunner: async () => ({}),
    }));
    expect(calls).toEqual([{ id: "sub_x", inputs: { q: "hi" } }]);
    expect(out.text).toBe("done");
  });

  it("still routes built-in block tools through toolRunner", async () => {
    const adapter = scriptedAdapter([
      'TOOL: http_request\n{"url":"https://x.test"}',
      "ANSWER: ok",
    ]);
    const blockCalls: Array<{ type: string; args: unknown }> = [];
    const exec = agentExecutor(adapter);
    const out = await exec(input({
      nodeId: "agent_01",
      nodeType: "agent",
      config: { prompt: "go", tools: ["http_request"] },
      callFlow: async () => ({ outputs: {}, all: {}, journal: [] }),
      toolRunner: async (type, cfg) => {
        blockCalls.push({ type, args: cfg });
        return { status: 200 };
      },
    }));
    expect(blockCalls).toEqual([{ type: "http_request", args: { url: "https://x.test" } }]);
    expect(out.text).toBe("ok");
  });
});
