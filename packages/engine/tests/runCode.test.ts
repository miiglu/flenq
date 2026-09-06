import { describe, it, expect, vi } from "vitest";
import { runCodeExecutor, type CodeRunnerAdapter } from "../src/executors/runCode";
import type { ExecutorInput } from "../src/types";

const base = {
  nodeId: "n1",
  nodeType: "run_code",
  config: {},
  outputs: {},
  step: (async (_id: string, fn: () => Promise<unknown>) => fn()) as ExecutorInput["step"],
  log: () => {},
  signal: new AbortController().signal,
};

function input(partial: Partial<ExecutorInput>): ExecutorInput {
  return { ...base, ...partial } as ExecutorInput;
}

function fakeRunner(impl?: CodeRunnerAdapter["run"]): { adapter: CodeRunnerAdapter; run: ReturnType<typeof vi.fn> } {
  const run = vi.fn(impl ?? (async () => ({ ok: true as const, result: { total: 42 }, durationMs: 3 })));
  return { adapter: { run }, run };
}

describe("runCodeExecutor", () => {
  it("forwards code, input, globals and timeout to the runner", async () => {
    const { adapter, run } = fakeRunner();
    await runCodeExecutor(adapter)(
      input({
        config: { code: "return input.qty * 2", timeoutMs: 1234 },
        input: { qty: 5 },
        globals: { runId: "r1", sessionId: "s1" },
      }),
    );
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({
        code: "return input.qty * 2",
        input: { qty: 5 },
        globals: { runId: "r1", sessionId: "s1" },
        timeoutMs: 1234,
        language: "js",
      }),
    );
  });

  it("spreads an object result and also exposes result", async () => {
    const { adapter } = fakeRunner(async () => ({ ok: true as const, result: { total: 100, currency: "USD" }, durationMs: 5 }));
    const out = await runCodeExecutor(adapter)(input({ config: { code: "return {}" } }));
    expect(out.total).toBe(100);
    expect(out.currency).toBe("USD");
    expect(out.result).toEqual({ total: 100, currency: "USD" });
    expect(out.durationMs).toBe(5);
  });

  it("exposes a primitive result under result", async () => {
    const { adapter } = fakeRunner(async () => ({ ok: true as const, result: 7, durationMs: 1 }));
    const out = await runCodeExecutor(adapter)(input({ config: { code: "return 7" } }));
    expect(out.result).toBe(7);
  });

  it("surfaces a runner failure as a node error", async () => {
    const { adapter } = fakeRunner(async () => ({ ok: false as const, error: "boom", durationMs: 10 }));
    await expect(runCodeExecutor(adapter)(input({ config: { code: "throw 1" } }))).rejects.toThrow(/boom/);
  });

  it("throws when code is missing", async () => {
    const { adapter } = fakeRunner();
    await expect(runCodeExecutor(adapter)(input({ config: {} }))).rejects.toThrow(/Missing required property "code"/);
  });

  it("throws a clear error when no runner is configured", async () => {
    await expect(runCodeExecutor(undefined)(input({ config: { code: "return 1" } }))).rejects.toThrow(/not configured/);
  });

  it("defaults timeout to 5000", async () => {
    const { adapter, run } = fakeRunner();
    await runCodeExecutor(adapter)(input({ config: { code: "return 1" } }));
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 5000 }));
  });
});
