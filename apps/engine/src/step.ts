/**
 * The Workflows `Step` binding (spec §5.4). Bridges the deployment-free
 * interpreter's `Step` surface to `step.do` so each node is a durable,
 * retryable Workflows step.
 *
 * Nesting rule: Cloudflare Workflows forbids calling a step from inside another
 * step's callback. The engine up to two layers deep — `runExecutor` wraps every
 * executor in one `step(...)` call, and the http/ai/browser executors issue a
 * *second* inner `step(...)` for the actual external call. We map the outer wrap
 * to a real `step.do` and let inner calls run inline (they already execute
 * inside a durable step, so replay-safe). The guard is a synchronous flag, which
 * is correct because the interpreter fully `await`s each node before the next.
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
