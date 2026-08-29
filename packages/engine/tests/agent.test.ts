import { describe, it, expect } from "vitest";
import { agentExecutor } from "../src/executors/agent";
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
    const out = await exec(input({ config: { prompt: "say hi" }, tools: [] }));
    expect(out.text).toBe("hi there");
  });

  it("falls back to the raw text when no ANSWER: marker is present", async () => {
    const adapter = scriptedAdapter(["just a plain reply"]);
    const exec = agentExecutor(adapter);
    const out = await exec(input({ config: { prompt: "?" }, tools: [] }));
    expect(out.text).toBe("just a plain reply");
  });

  it("returns a fallback result when no adapter is supplied", async () => {
    const exec = agentExecutor(undefined);
    const out = await exec(input({ config: { prompt: "?" }, tools: [] }));
    expect(out.fallback).toBe(true);
  });

  it("stores under memoryKey (resolved session key)", async () => {
    const store = new InMemoryStore();
    const exec = agentExecutor(scriptedAdapter(["ANSWER: hi"]), store);
    await exec(input({
      nodeId: "agent_01",
      config: { prompt: "x", memoryKey: "convX" },
      tools: [],
    }));
    expect((await store.load("mem:convX")).length).toBeGreaterThanOrEqual(2);
  });

  it("persists conversation to memory across runs when memoryRef is set", async () => {
    const store = new InMemoryStore();
    const adapter = scriptedAdapter(["ANSWER: hello", "ANSWER: again"]);
    const exec = agentExecutor(adapter, store);

    await exec(input({ config: { prompt: "first", memoryKey: "mem_01" }, tools: [] }));
    const mid: MemoryTurn[] = await store.load("mem:mem_01");
    expect(mid.length).toBeGreaterThanOrEqual(2);

    await exec(input({ config: { prompt: "second", memoryKey: "mem_01" }, tools: [] }));
    const after: MemoryTurn[] = await store.load("mem:mem_01");
    expect(after.length).toBeGreaterThan(mid.length);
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

  it("returns empty history when no store is supplied", async () => {
    const exec = memoryExecutor(undefined);
    const out = await exec(input({ config: { sessionKey: "x" } }));
    expect(out.count).toBe(0);
    expect(out.fallback).toBe(true);
  });
});
