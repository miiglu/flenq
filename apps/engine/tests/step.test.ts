import { describe, it, expect, vi } from "vitest";
import { workflowsStep } from "../src/step";
import type { WorkflowStep } from "cloudflare:workers";

interface FakeWorkflowStep {
  do: (...args: unknown[]) => Promise<unknown>;
}

/** A structural stand-in for WorkflowStep (only `.do` is used by the binding). */
function fakeStep(impl: (name: string, cb: () => Promise<unknown>) => Promise<unknown>): FakeWorkflowStep {
  return { do: (name, cb) => impl(String(name), cb as () => Promise<unknown>) };
}

describe("workflowsStep", () => {
  it("maps the outer call to step.do (one durable step per node)", async () => {
    const calls: string[] = [];
    const step = fakeStep(async (name, cb) => {
      calls.push(name);
      return cb();
    });
    const s = workflowsStep(step as unknown as WorkflowStep);

    const result = await s("condition", async () => "out");
    expect(result).toBe("out");
    expect(calls).toEqual(["condition"]);
  });

  it("passes every call through to step.do (nesting is inlined by the interpreter's per-node guard)", async () => {
    const calls: string[] = [];
    const step = fakeStep(async (name, cb) => {
      calls.push(name);
      return cb();
    });
    const s = workflowsStep(step as unknown as WorkflowStep);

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
    const step = fakeStep(async (name, cb) => {
      calls.push(name);
      return cb();
    });
    const s = workflowsStep(step as unknown as WorkflowStep);

    await s("node-a", async () => "a");
    await s("node-b", async () => "b");
    expect(calls).toEqual(["node-a", "node-b"]);
  });

  it("rethrows errors and resets the guard", async () => {
    const step = fakeStep(async (_name, cb) => cb());
    const s = workflowsStep(step as unknown as WorkflowStep);

    await expect(
      s("node", async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    // Guard reset → a later top-level call still becomes a durable step.
    let durable = 0;
    const step2 = fakeStep(async (_name, cb) => {
      durable += 1;
      return cb();
    });
    const s2 = workflowsStep(step2 as unknown as WorkflowStep);
    await s2("node2", async () => "ok");
    expect(durable).toBe(1);
  });
});
