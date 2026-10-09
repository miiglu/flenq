import { describe, it, expect } from "vitest";
import { workflowsStep } from "../src/step";

// Structural stand-ins for the runtime module's step types. Test files live
// outside the Workers-typed tsconfig project (the editor can't resolve the
// runtime module there), so this file stays self-contained — vitest aliases
// the runtime module to tests/stubs/cloudflare-workers.ts anyway.
interface WorkflowStepConfig {
  retries?: { limit: number; delay: number | string; backoff?: string };
  timeout?: string | number;
}
interface WorkflowStepContext {
  step: { name: string; count: number };
  attempt: number;
  config: WorkflowStepConfig;
}

interface FakeWorkflowStep {
  do: (...args: unknown[]) => Promise<unknown>;
}

/** Bridge a structural fake into the binding (real param type is not nameable here). */
function bridge(fake: FakeWorkflowStep) {
  return workflowsStep(fake as unknown as Parameters<typeof workflowsStep>[0]);
}

/** A structural stand-in for WorkflowStep — mirrors the real signature:
 *  do(name, config, callback) with a WorkflowStepContext on the callback. */
function fakeStep(
  impl: (name: string, config: WorkflowStepConfig, ctx: WorkflowStepContext, cb: () => Promise<unknown>) => Promise<unknown>,
): FakeWorkflowStep {
  return {
    do: (name, config, cb) => {
      const cfg = (config ?? {}) as WorkflowStepConfig;
      const ctx = {
        step: { name: String(name), count: 1 },
        attempt: 1,
        config: { retries: cfg.retries, timeout: cfg.timeout },
      } as unknown as WorkflowStepContext;
      // impl calls cb() bare (old test style) — forward the ctx the runtime gives.
      return impl(String(name), cfg, ctx, () => (cb as (c: WorkflowStepContext) => Promise<unknown>)(ctx));
    },
  };
}

describe("workflowsStep", () => {
  it("maps the outer call to step.do (one durable step per node)", async () => {
    const calls: string[] = [];
    const step = fakeStep(async (name, _config, _ctx, cb) => {
      calls.push(name);
      return cb();
    });
    const s = bridge(step);

    const result = await s("condition", async () => "out");
    expect(result).toBe("out");
    expect(calls).toEqual(["condition"]);
  });

  it("always passes an explicit retry policy — never the runtime's default", async () => {
    const configs: Array<WorkflowStepConfig | undefined> = [];
    const step = fakeStep(async (_name, config, _ctx, cb) => {
      configs.push(config);
      return cb();
    });
    const s = bridge(step);

    await s("a", async () => "x");
    await s("b", async () => "y", { retries: { limit: 3, delay: 1000, backoff: "exponential" }, timeout: "1 minute" });

    expect(configs[0]?.retries).toEqual({ limit: 0, delay: 1000, backoff: "constant" });
    expect(configs[1]?.retries).toEqual({ limit: 3, delay: 1000, backoff: "exponential" });
    expect(configs[1]?.timeout).toBe("1 minute");
    expect(configs[0]?.timeout).toBeUndefined();
  });

  it("surfaces the runtime's real attempt context to the callback", async () => {
    const seen: Array<{ attempt?: number; retryLimit?: number }> = [];
    // Stand-in for the runtime re-invoking the callback on a retry: attempt 1,
    // then attempt 2, with the resolved config visible on ctx both times.
    const step: FakeWorkflowStep = {
      do: (name, config, cb) => {
        const cfg = (config ?? {}) as WorkflowStepConfig;
        const invoke = (attempt: number) => {
          const ctx = {
            step: { name: String(name), count: 1 },
            attempt,
            config: { retries: cfg.retries, timeout: cfg.timeout },
          } as unknown as WorkflowStepContext;
          return (cb as (c: WorkflowStepContext) => Promise<unknown>)(ctx);
        };
        return (async () => {
          await invoke(1);
          await invoke(2);
          return "ok";
        })();
      },
    };
    const s = bridge(step);

    const out = await s(
      "n",
      async (ctx) => {
        seen.push({ attempt: ctx?.attempt, retryLimit: ctx?.retryLimit });
        return "done";
      },
      { retries: { limit: 3, delay: 1000, backoff: "constant" } },
    );
    expect(out).toBe("ok");
    expect(seen).toEqual([
      { attempt: 1, retryLimit: 3 },
      { attempt: 2, retryLimit: 3 },
    ]);
  });

  it("passes every call through to step.do (nesting is inlined by the interpreter's per-node guard)", async () => {
    const calls: string[] = [];
    const step = fakeStep(async (name, _config, _ctx, cb) => {
      calls.push(name);
      return cb();
    });
    const s = bridge(step);

    const result = await s("http_request", async () => {
      // workflowsStep is a raw bridge: the interpreter wraps each node in its
      // own guardedStep, which is what runs an inner call inline instead of
      // parking a step inside another step. The bridge itself always delegates.
      const inner = await s("https://api.example.com", async () => "inner");
      return `outer+${inner}`;
    });

    expect(result).toBe("outer+inner");
    expect(calls).toEqual(["http_request", "https://api.example.com"]);
  });

  it("resets the guard between separate nodes", async () => {
    const calls: string[] = [];
    const step = fakeStep(async (name, _config, _ctx, cb) => {
      calls.push(name);
      return cb();
    });
    const s = bridge(step);

    await s("node-a", async () => "a");
    await s("node-b", async () => "b");
    expect(calls).toEqual(["node-a", "node-b"]);
  });

  it("rethrows errors and resets the guard", async () => {
    const step = fakeStep(async (_name, _config, _ctx, cb) => cb());
    const s = bridge(step);

    await expect(
      s("node", async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    // Guard reset → a later top-level call still becomes a durable step.
    let durable = 0;
    const step2 = fakeStep(async (_name, _config, _ctx, cb) => {
      durable += 1;
      return cb();
    });
    const s2 = bridge(step2);
    await s2("node2", async () => "ok");
    expect(durable).toBe(1);
  });
});
