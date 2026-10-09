/**
 * The Workflows `Step` binding (spec §5.4). Bridges the deployment-free
 * interpreter's `Step` surface to `step.do` so each node is a durable,
 * retryable Workflows step.
 *
 * Flat steps: every node executor wraps itself in a single `input.step` call
 * (`runExecutor` in executors/util.ts). Because `run()` never wraps a turn in
 * an enclosing step, and no executor issues an inner `step` call anymore, each
 * node step is a REAL top-level `step.do` — the shape Cloudflare Workflows
 * requires for durable checkpointing and replay.
 *
 * Retry policy: this bridge is the single hand-off point. The caller's
 * StepOptions (built from the block's inspector config) become the step's
 * WorkflowStepConfig, so Cloudflare executes the retries and its real
 * `ctx.attempt` is what hosts journal — there is no second counter.
 *
 * This bridge is intentionally a raw passthrough: the interpreter creates a
 * per-node guarded wrapper around it (see `guardedStep` in the engine) so that
 * nested `input.step` calls made inside a node's own executor — agent tools,
 * callFlow sub-flows, custom blocks — run inline instead of parking a step
 * inside another step (which Workflows forbids). Because nodes address this
 * bridge through their OWN guarded wrapper, parallel fan-out siblings each get
 * a real, independent `step.do` instead of being inlined behind a shared flag.
 */
import type { Step, StepAttemptContext, StepOptions } from "@flenq/engine";
import type { WorkflowStep, WorkflowStepConfig, WorkflowStepContext } from "cloudflare:workers";

/** The config overload of step.do with our generic unpinned — the Serializable
 *  constraint on the public overloads rejects the interpreter's free `T`. */
type DoStep = <T>(name: string, config: WorkflowStepConfig, callback: (ctx: WorkflowStepContext) => Promise<T>) => Promise<T>;

export function workflowsStep(step: WorkflowStep): Step {
  const doStep = step.do as unknown as DoStep;
  return <T>(id: string, fn: (ctx?: StepAttemptContext) => Promise<T>, opts?: StepOptions): Promise<T> => {
    const config: WorkflowStepConfig = {
      // Always explicit: without it Cloudflare applies its own default
      // (5 retries, 10s exponential, 10-minute timeout) instead of the block's.
      retries: opts?.retries ?? { limit: 0, delay: 1000, backoff: "constant" },
    };
    if (opts?.timeout !== undefined) config.timeout = opts.timeout as WorkflowStepConfig["timeout"];
    return doStep(id, config, (ctx) => fn({ attempt: ctx?.attempt ?? 1, retryLimit: ctx?.config.retries?.limit }));
  };
}
