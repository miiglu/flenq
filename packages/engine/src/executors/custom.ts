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
    // Inputs may come from the friendly key/value editor in the builder. The
    // sub-flow reads them via `{{globals._input.*}}`. When absent, pass empty.
    const inputs = (config.inputs as Record<string, unknown> | undefined) ?? {};

    if (!input.callFlow) throw new Error("callFlow unavailable to custom block");
    // outputNodes: declaration (manual) vs all (default). The Function save modal
    // exposes All | Manual with auto-fill after Test; when omitted we return all
    // so downstream `{{ step.<customId>.<subNode>.<field> }}` works immediately
    // and the inspector can auto-populate declaredOutputs from `r.all`.
    const declared = (config.outputNodes as string[] | undefined) ?? (config.declaredOutputs as unknown[] | undefined);
    const outputNodes = Array.isArray(declared)
      ? (declared as Array<string | { path: string }>).map((v) => (typeof v === "string" ? v : v.path)).filter(Boolean)
      : undefined;
    const r = await input.callFlow({
      id: subFlow || undefined,
      flow: inline,
      inputs,
      ...(outputNodes?.length ? { outputNodes } : {}),
    });
    // Declaration present → return only those (`r.outputs`); otherwise all.
    // In both cases `r.all` is used to auto-fill the inspector's declaredOutputs.
    if (outputNodes?.length) return r.outputs;
    return r.all;
  });
};
