import { evaluateConditions, resolveBinding, type SwitchCase } from "@flenq/shared";
import type { Executor, ExecutorInput } from "../types";
import { runExecutor, field } from "./util";

/**
 * Resolves nested `{{step.<id>.<field>}}` / `{{globals.<path>}}` bindings inside a
 * condition's left/right values against prior node outputs. The interpreter only
 * resolves top-level config keys; condition values live one level deeper.
 */
function conditionResolver(input: ExecutorInput) {
  return (v: unknown) => resolveBinding(v, { outputs: input.outputs, globals: input.globals });
}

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
    const result = evaluateConditions(schema, conditionResolver(input));
    return { result, conditions: schema };
  });
};

const UNIT_MS: Record<string, number> = { seconds: 1_000, minutes: 60_000, hours: 3_600_000 };

/**
 * Switch / Router executor — evaluates each case in order and returns the
 * name of the first matching case. If none match, returns the `default`
 * handle. The interpreter routes to the output edge whose `sourceHandle`
 * equals `output.match`.
 */
export const switchExecutor: Executor = async (input: ExecutorInput): Promise<Record<string, unknown>> => {
  return runExecutor(input, async (config) => {
    // The editor/templates persist cases either canonically top-level
    // (cases: [...], default) or nested (cases: { default, cases: [...] }).
    // Tolerate both so every switch the editor produces evaluates its cases.
    const raw = (config ?? {}) as { cases?: unknown; default?: unknown };
    let list: SwitchCase[] = [];
    let def: unknown = raw.default;
    if (Array.isArray(raw.cases)) {
      list = raw.cases as SwitchCase[];
    } else if (raw.cases && typeof raw.cases === "object") {
      const o = raw.cases as { cases?: unknown; default?: unknown };
      list = Array.isArray(o.cases) ? (o.cases as SwitchCase[]) : [];
      def ??= o.default;
    }
    for (const c of list) {
      if (!c.condition || !Array.isArray(c.condition.conditions) || c.condition.conditions.length === 0) continue;
      if (evaluateConditions(c.condition, conditionResolver(input))) {
        return { match: c.name ?? def ?? "default", cases: list.length };
      }
    }
    return { match: def ?? "default", cases: list.length };
  });
};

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

/**
 * Wait / Listen executor — exposes the inbound event that woke the current
 * turn (message, payload, channel, timestamp, type) as the node's output, so
 * downstream blocks can bind e.g. `{{step.<id>.message}}`. It also reports
 * `matched` — whether THIS block's Listen for / Channel / When filter accepted
 * the event. The durable gate between turns already dropped events no block
 * matched, so `matched:false` here only appears when several listener blocks
 * coexist and a sibling block claimed the event. The durable wait itself is
 * owned by the runtime loop (`step.waitForEvent` between turns).
 */
export const waitForInboundExecutor: Executor = async (input: ExecutorInput): Promise<Record<string, unknown>> => {
  return runExecutor(input, async (config) => {
    const event = (input.input ?? {}) as Record<string, unknown>;
    const listen = config.listen;
    const channel = config.channel;
    const schema = config.conditions as Parameters<typeof evaluateConditions>[0] | undefined;
    const kindOk = !listen || listen === "any" || event.type === listen;
    const channelOk = !channel || channel === "any" || event.channel === channel;
    const whenOk =
      !schema || !Array.isArray(schema.conditions) || schema.conditions.length === 0
        ? true
        : evaluateConditions(schema);
    return { matched: kindOk && channelOk && whenOk, ...event };
  });
};
