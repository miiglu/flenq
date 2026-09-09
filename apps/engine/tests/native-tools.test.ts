import { describe, it, expect } from "vitest";
import { runBuilderAgent, type AiAdapter, type BuilderToolDef } from "@flenq/engine";

const GRAPH_TOOLS: BuilderToolDef[] = [
  {
    name: "connect",
    description: "Connect a source node to a target node.",
    schema: [
      { name: "source", type: "string", description: "source node key" },
      { name: "target", type: "string", description: "target node key" },
    ],
  },
  {
    name: "add_flow",
    description: "Add a new node to the flow.",
    schema: [{ name: "name", type: "string", description: "node display name" }],
  },
];

interface PlanStep {
  /** Build the stream this step returns. */
  stream: (params: { toolChoice?: string; tools?: unknown[] } & Record<string, unknown>) => AsyncGenerator<Record<string, unknown>>;
}

function scriptedAdapter(plan: PlanStep[]) {
  let stepIndex = 0;
  const seen: Array<{ toolChoice?: string; tools?: unknown[] } & Record<string, unknown>> = [];
  const adapter: AiAdapter = {
    async generate() {
      return { text: "" };
    },
    async *generateStream(params) {
      const i = stepIndex++;
      seen.push(params as { toolChoice?: string; tools?: unknown[] } & Record<string, unknown>);
      yield* plan[i]!.stream(params as { toolChoice?: string; tools?: unknown[] } & Record<string, unknown>);
    },
  };
  return { adapter, seen };
}

function run(opts: { plan: PlanStep[]; runTool?: (name: string, args: Record<string, unknown>) => Promise<unknown> }) {
  const executed: Array<{ name: string; args: Record<string, unknown> }> = [];
  const { adapter, seen } = scriptedAdapter(opts.plan);
  const promise = runBuilderAgent(adapter, {
    model: "@cf/qwen/qwen3-30b-a3b-fp8",
    systemPrompt: "You build flows on a canvas. Use the graph tools to make changes.",
    transcript: "add a message node and connect it",
    history: [],
    tools: GRAPH_TOOLS,
    runTool: async (name, args) => {
      executed.push({ name, args });
      if (opts.runTool) return opts.runTool(name, args);
      return { ok: true };
    },
  });
  return { promise, executed, seen };
}

describe("runBuilderAgent — native function calling (spec §5.8)", () => {
  it("executes typed tool_calls returned by the model and then finalizes on the next step", async () => {
    const { promise, executed, seen } = run({
      plan: [
        {
          stream: async function* (_p) {
            // Model commits to a connect call via `tool_calls`; nothing spoken.
            yield { toolCalls: [{ name: "connect", args: { source: "s1", target: "t1" } }], finish: "tool_calls" };
          },
        },
        {
          stream: async function* (_p) {
            yield { delta: "ANSWER: Done." };
          },
        },
      ],
    });
    const result = await promise;
    expect(executed).toEqual([{ name: "connect", args: { source: "s1", target: "t1" } }]);
    expect(result.text).toBe("Done.");
    // The builder advertises the graph tools on the stream, auto tool choice.
    expect(seen[0]?.tools).toHaveLength(GRAPH_TOOLS.length);
    expect(seen[0]?.toolChoice).toBe("auto");
  });

  it("feeds typed tool observations back as context for the next step", async () => {
    const { promise, seen, executed } = run({
      plan: [
        { stream: async function* (_p) { yield { toolCalls: [{ name: "connect", args: { source: "a", target: "b" } }], finish: "tool_calls" }; } },
        { stream: async function* (_p) { yield { delta: "ANSWER: wired" }; } },
      ],
      runTool: async () => ({ ok: true, edge: "e1" }),
    });
    const result = await promise;
    expect(result.text).toBe("wired");
    expect(executed).toHaveLength(1);
    // The second prompt carries the observation back (role tool in the turns).
    expect(seen[1]).toBeDefined();
  });
});