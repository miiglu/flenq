import { describe, it, expect } from "vitest";
import { agentExecutor, describeTools } from "../src/executors/agent";
import { memoryExecutor } from "../src/executors/memoryNode";
import { InMemoryStore, type MemoryTurn } from "../src/memory";
import type { AiAdapter } from "../src/executors/ai";
import type { ExecutorInput } from "../src/types";

const base = {
  nodeId: "agent_01",
  nodeType: "agent",
  config: {},
  outputs: {},
  step: (async (_id: string, fn: () => Promise<unknown>) => fn()) as ExecutorInput["step"],
  log: () => {},
  signal: new AbortController().signal,
};

function input(partial: Partial<ExecutorInput>): ExecutorInput {
  return { ...base, ...partial } as ExecutorInput;
}

/** Adapter that returns scripted responses (simulating a tool-using model). */
function scriptedAdapter(responses: string[]): AiAdapter {
  let i = 0;
  return {
    generate: async () => {
      const text = responses[i++] ?? "ANSWER: done";
      return { text };
    },
  };
}

describe("agentExecutor", () => {
  it("uses a tool when the model emits a TOOL: line, then answers", async () => {
    const adapter = scriptedAdapter([
      'TOOL: http_request\n{"url":"https://x.test"}',
      "ANSWER: fetched the page",
    ]);
    const toolCalls: Array<{ type: string; args: unknown }> = [];
    const exec = agentExecutor(adapter);
    const out = await exec(input({
      config: { provider: "workers-ai", model: "m", prompt: "go", tools: ["http_request"] },
      toolRunner: async (type, cfg) => {
        toolCalls.push({ type, args: cfg });
        return { status: 200, body: "ok" };
      },
    }));
    expect(toolCalls).toEqual([{ type: "http_request", args: { url: "https://x.test" } }]);
    expect(out.text).toBe("fetched the page");
  });

  it("answers directly when no tools are needed", async () => {
    const adapter = scriptedAdapter(["ANSWER: hi there"]);
    const exec = agentExecutor(adapter);
    const out = await exec(input({ config: { prompt: "say hi", tools: [] } }));
    expect(out.text).toBe("hi there");
  });

  it("falls back to the raw text when no ANSWER: marker is present", async () => {
    const adapter = scriptedAdapter(["just a plain reply"]);
    const exec = agentExecutor(adapter);
    const out = await exec(input({ config: { prompt: "?", tools: [] } }));
    expect(out.text).toBe("just a plain reply");
  });

  it("strips leaked ReAct protocol when the model never emits a clean ANSWER:", async () => {
    const adapter = scriptedAdapter([
      "<<assistant>>\nTOOL: web_search\n{\"q\":\"dolphins\"}\nLet me look that up.\nANSWER: Dolphins are smart.\nSome trailing filler.",
    ]);
    const exec = agentExecutor(adapter);
    const out = await exec(input({ config: { prompt: "?", tools: [] } }));
    expect(out.text).toContain("Dolphins are smart.");
    expect(out.text).not.toContain("TOOL:");
    expect(out.text).not.toContain("<<");
  });

  it("emits thinking plus stream deltas and a complete status when streaming", async () => {
    const streamAdapter: AiAdapter = {
      generate: async () => ({ text: "" }),
      async *generateStream() {
        yield { delta: "Hel" };
        yield { delta: "lo" };
      },
    };
    const events: Array<{ type: string; status?: string; delta?: string }> = [];
    const exec = agentExecutor(streamAdapter);
    const out = await exec(input({
      config: { prompt: "hi", tools: [] },
      emit: (e) => events.push(e as { type: string; status?: string; delta?: string }),
    }));
    expect(events.some((e) => e.type === "status" && e.status === "thinking")).toBe(true);
    expect(events.some((e) => e.type === "status" && e.status === "complete")).toBe(true);
    expect(events.filter((e) => e.type === "stream" && e.delta).map((e) => e.delta)).toEqual(["Hel", "lo"]);
    expect(out.text).toBe("Hello");
  });

  it("fails loudly when no adapter is supplied", async () => {
    const exec = agentExecutor(undefined);
    await expect(exec(input({ config: { prompt: "?", tools: [] } }))).rejects.toThrow(/adapter not configured/i);
  });

  it("stores under memoryKey (resolved session key)", async () => {
    const store = new InMemoryStore();
    const exec = agentExecutor(scriptedAdapter(["ANSWER: hi"]), store);
    await exec(input({
      nodeId: "agent_01",
      config: { prompt: "x", memoryKey: "convX", tools: [] },
    }));
    expect((await store.load("mem:convX")).length).toBeGreaterThanOrEqual(2);
  });

  it("persists conversation to memory across runs when memoryRef is set", async () => {
    const store = new InMemoryStore();
    const adapter = scriptedAdapter(["ANSWER: hello", "ANSWER: again"]);
    const exec = agentExecutor(adapter, store);

    await exec(input({ config: { prompt: "first", memoryKey: "mem_01", tools: [] } }));
    const mid: MemoryTurn[] = await store.load("mem:mem_01");
    expect(mid.length).toBeGreaterThanOrEqual(2);

    await exec(input({ config: { prompt: "second", memoryKey: "mem_01", tools: [] } }));
    const after: MemoryTurn[] = await store.load("mem:mem_01");
    expect(after.length).toBeGreaterThan(mid.length);
  });

  it("invokes a callable with an embedded schema and passes model args through", async () => {
    const adapter = scriptedAdapter([
      'TOOL: calculate_shipping\n{"city":"Lagos","weightKg":2.5}',
      "ANSWER: shipped",
    ]);
    const calls: Array<{ id?: string; inputs?: unknown }> = [];
    const exec = agentExecutor(adapter);
    const out = await exec(input({
      nodeId: "agent_01",
      config: {
        prompt: "ship it",
        tools: [{
          name: "calculate_shipping",
          subFlow: "sub_x",
          label: "Calculate Shipping",
          schema: [
            { name: "city", type: "string", description: "The destination city" },
            { name: "weightKg", type: "number" },
          ],
        }],
      },
      callFlow: async (req) => {
        calls.push({ id: req.id, inputs: req.inputs });
        return { outputs: {}, all: { result: "ok" }, journal: [] };
      },
      toolRunner: async () => ({}),
    }));
    expect(calls).toEqual([{ id: "sub_x", inputs: { city: "Lagos", weightKg: 2.5 } }]);
    expect(out.text).toBe("shipped");
  });

  it("falls back to label/id for legacy tool names that do not match the TOOL: charset", async () => {
    // Old stores wrote display names directly as `name`; the map must still
    // produce an addressable key (slug regex only accepts [a-zA-Z0-9_-]).
    const adapter = scriptedAdapter([
      'TOOL: sub_x\n{"q":1}',
      "ANSWER: ok",
    ]);
    const calls: Array<{ id?: string; inputs?: unknown }> = [];
    const exec = agentExecutor(adapter);
    const out = await exec(input({
      nodeId: "agent_01",
      config: {
        prompt: "go",
        tools: [{ name: "Calculate Shipping", subFlow: "sub_x" }],
      },
      callFlow: async (req) => {
        calls.push({ id: req.id, inputs: req.inputs });
        return { outputs: {}, all: {}, journal: [] };
      },
      toolRunner: async () => ({}),
    }));
    expect(calls).toEqual([{ id: "sub_x", inputs: { q: 1 } }]);
    expect(out.text).toBe("ok");
  });
});

describe("describeTools", () => {
  it("renders callable labels and declared parameters into the prompt", async () => {
    const text = describeTools({
      calculate_shipping: {
        kind: "callable",
        subFlow: "sub_x",
        label: "Calculate Shipping",
        schema: [
          { name: "city", type: "string", description: "The destination city" },
          { name: "weightKg", type: "number" },
        ],
      },
      http_request: { kind: "block" },
    });
    expect(text).toContain("- calculate_shipping (Calculate Shipping) — parameters: city(string): The destination city, weightKg(number)");
    expect(text).toContain("- http_request");
    expect(text).toContain("TOOL: <name>");
  });

  it("renders a plain name when no schema or label is present", () => {
    const text = describeTools({ noop: { kind: "callable", subFlow: "z" } });
    expect(text).toContain("- noop");
    expect(text).not.toContain("parameters:");
  });

  it("instructs the model when no tools are available", () => {
    expect(describeTools({})).toBe("No tools available. Reply with the answer directly.");
  });
});

describe("memoryExecutor", () => {
  it("exposes history, count and token estimate, capped to maxTurns", async () => {
    const store = new InMemoryStore();
    await store.append("mem:conv", [
      { role: "user", content: "a" },
      { role: "assistant", content: "b" },
      { role: "user", content: "c" },
      { role: "assistant", content: "d" },
      { role: "user", content: "e" },
    ]);
    const exec = memoryExecutor(store);
    const out = await exec(input({
      nodeId: "mem1",
      config: { sessionKey: "conv", maxTurns: 3 },
    }));
    expect(out.count).toBe(3);
    expect((out.history as MemoryTurn[]).map((t) => t.content)).toEqual(["c", "d", "e"]);
    expect(typeof out.tokenEstimate).toBe("number");
  });

  it("fails loudly when no store is supplied", async () => {
    const exec = memoryExecutor(undefined);
    await expect(exec(input({ config: { sessionKey: "x" } }))).rejects.toThrow(/memory store not configured/i);
  });
});
