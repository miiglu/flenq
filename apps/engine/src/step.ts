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
 * This bridge is intentionally a raw passthrough: the interpreter creates a
 * per-node guarded wrapper around it (see `guardedStep` in the engine) so that
 * nested `input.step` calls made inside a node's own executor — agent tools,
 * callFlow sub-flows, custom blocks — run inline instead of parking a step
 * inside another step (which Workflows forbids). Because nodes address this
 * bridge through their OWN guarded wrapper, parallel fan-out siblings each get
 * a real, independent `step.do` instead of being inlined behind a shared flag.
 */
import type { Step } from "@flenq/engine";
import type { WorkflowStep } from "cloudflare:workers";

export function workflowsStep(step: WorkflowStep): Step {
  const doStep = step.do as (name: string, callback: () => Promise<unknown>) => Promise<unknown>;
  return <T>(id: string, fn: () => Promise<T>): Promise<T> => doStep(id, () => fn()) as Promise<T>;
}