import { describe, it, expect } from "vitest";
import { Interpreter } from "../src/interpreter";
import { buildRegistry } from "../src/registry";

const scripted = (lines: string[]) => {
  let i = 0;
  return async () => ({ text: lines[Math.min(i++, lines.length - 1)]! });
};

// Real engine graph shape: per-node `config` at the top level (FlowNode).
const graph = (tools: unknown[]) => ({
  nodes: [
    { id: "n_in", type: "chat_input", position: { x: 0, y: 0 }, config: {} },
    {
      id: "n_ag",
      type: "agent",
      position: { x: 0, y: 100 },
      config: { provider: "workers-ai", model: "m", prompt: "go", tools },
    },
  ],
  edges: [{ id: "e1", source: "n_in", target: "n_ag", sourceHandle: "main", targetHandle: "main" }],
});

describe("connection layer tool dispatch", () => {
  it("agent TOOL: web_search dispatches through interpreter.runTool to web_search executor", async () => {
    const called: string[] = [];
    const ai = { generate: scripted(['TOOL: web_search\n{"query":"x"}', "ANSWER: ok"]) };
    const registry = buildRegistry({ ai: ai as never });
    const realWeb = registry.web_search;
    registry.web_search = (async (input: unknown): Promise<Record<string, unknown>> => {
      called.push("web_search");
      return (await realWeb({
        nodeId: "tool:web_search",
        nodeType: "web_search",
        config: { query: "x" },
        outputs: {},
        step: async (_id: string, fn: () => Promise<unknown>) => fn(),
        signal: new AbortController().signal,
        log: () => {},
      })) as never;
    }) as never;
    const interp = new Interpreter({ registry, turn: 0, onNode: () => {}, log: () => {} });
    const journal = await interp.run({ graph: graph(["web_search"]) as never, input: { message: { text: "go" } }, secrets: {} });
    expect(called).toEqual(["web_search"]);
    expect(journal[1]?.nodeId).toBe("n_ag");
    expect(journal[1]?.output?.text).toBe("ok");
  }, 15000);

  it("http_request tool reaches the http executor with the URL the model passed", async () => {
    const seen: Array<{ name: string; cfg: unknown }> = [];
    const ai = { generate: scripted(['TOOL: http_request\n{"url":"https://a.test"}', "ANSWER: ok"]) };
    const registry = buildRegistry({ ai: ai as never });
    const realHttp = registry.http_request;
    registry.http_request = (async (input: unknown): Promise<Record<string, unknown>> => {
      seen.push({ name: "http_request", cfg: (input as { config?: unknown }).config });
      return (await realHttp(input as never)) as never;
    }) as never;
    const interp = new Interpreter({ registry, turn: 0, onNode: () => {}, log: () => {} });
    const journal = await interp.run({ graph: graph(["http_request"]) as never, input: { message: { text: "go" } }, secrets: {} });
    expect(seen).toHaveLength(1);
    expect((seen[0]!.cfg as { url?: unknown }).url).toBe("https://a.test");
    expect(journal[1]?.output?.text).toBe("ok");
  }, 15000);
});