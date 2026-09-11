/**
 * The Workflows `Step` binding (spec §5.4). Bridges the deployment-free
 * interpreter's `Step` surface to `step.do` so each node is a durable,
 * retryable Workflows step.
 *
 * Flat steps: every node executor wraps itself in a single `input.step` call
 * (`runExecutor` in executors/util.ts). Because `run()` never wraps a turn in
 * an enclosing step, each node step is a REAL top-level `step.do` — the shape
 * Cloudflare Workflows requires for durable checkpointing and replay. Any
 * second-layer `step` call made from *inside* a node's own executor (the
 * http/ai/browser executors issue an inner call for the actual external
 * request) would nest and violate that rule; the synchronous `inside` guard
 * runs those inline instead. The guard is correct because the interpreter
 * fully `await`s each node before the next.
 */
import type { Step } from "@flenq/engine";
import type { WorkflowStep } from "cloudflare:workers";

export function workflowsStep(step: WorkflowStep): Step {
  let inside = false;
  const doStep = step.do as (name: string, callback: () => Promise<unknown>) => Promise<unknown>;
  return <T>(id: string, fn: () => Promise<T>): Promise<T> => {
    if (inside) return fn();
    inside = true;
    try {
      return doStep(id, () => fn()) as Promise<T>;
    } finally {
      inside = false;
    }
  };
}
