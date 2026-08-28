import { evaluateConditions } from "@flenq/shared";
import type { Executor, ExecutorInput } from "../types";
import { runExecutor, field } from "./util";

/**
 * Condition executor — evaluates the node's condition schema (bindings already
 * resolved by the interpreter) and exposes the boolean result so the
 * interpreter follows the matching `true`/`false` output edge.
 */
export const conditionExecutor: Executor = async (input: ExecutorInput): Promise<Record<string, unknown>> => {
  return runExecutor(input, async (config) => {
    const schema = config.conditions as Parameters<typeof evaluateConditions>[0] | undefined;
    if (!schema || !Array.isArray(schema.conditions) || schema.conditions.length === 0) {
      return { result: true, conditions: [] };
    }
    const result = evaluateConditions(schema, (v) => v);
    return { result, conditions: schema };
  });
};

const UNIT_MS: Record<string, number> = { seconds: 1_000, minutes: 60_000, hours: 3_600_000 };

/**
 * Delay executor — computes the requested wait duration. The actual durable
 * sleep is owned by the runtime step layer (Cloudflare Workflows `step.sleep`),
 * not a JS timer; this executor only declares how long to wait.
 */
export const delayExecutor: Executor = async (input: ExecutorInput): Promise<Record<string, unknown>> => {
  return runExecutor(input, async (config) => {
    const amount = field<number>(config, "amount", 0);
    const unit = field<string>(config, "unit", "seconds");
    const waitedMs = (amount || 0) * (UNIT_MS[unit] ?? 1_000);
    return { waitedMs };
  });
};
