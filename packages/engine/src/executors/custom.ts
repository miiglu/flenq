import type { Executor, ExecutorInput, NodeOutput } from "../types";
import { runExecutor, field } from "./util";
import type { FlowGraph } from "@flenq/shared";

/**
 * Custom block — a user-authored, reusable block **wired on the canvas** (distinct
 * from an agent callable, which the model invokes by name). It runs a saved or
 * inline sub-flow in an isolated scope via `callFlow` and returns that sub-flow's
 * node outputs. Because the interpreter namespaces outputs under this node's id,
 * downstream blocks bind sub-results with `{{ step.<customId>.<subNode>.<field> }}`.
 * Caller inputs are surfaced to the sub-flow via `{{ globals._input.* }}`.
 */
export const customExecutor: Executor = async (input: ExecutorInput): Promise<NodeOutput> => {
  return runExecutor(input, async (config) => {
    const subFlow = field<string>(config, "subFlow", "");
    const inline = config.flow as FlowGraph | undefined;
    if (!subFlow && !inline) {
      throw new Error("Custom block requires a `subFlow` id or an inline `flow`");
    }
    const outputNodes = Array.isArray(config.outputNodes)
      ? (config.outputNodes as string[])
      : undefined;
    const inputs = (config.inputs as Record<string, unknown> | undefined) ?? {};

    if (!input.callFlow) throw new Error("callFlow unavailable to custom block");
    const r = await input.callFlow({
      id: subFlow || undefined,
      flow: inline,
      inputs,
      outputNodes,
    });
    // Expose the projected outputs when a projection is requested, else all
    // sub-node outputs (namespaced under this node id by the interpreter).
    return outputNodes ? r.outputs : r.all;
  });
};
