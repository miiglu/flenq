import type { ExecutorInput } from "../types";

/** Resolve a config field, defaulting missing/blank values. */
export function field<T>(config: Record<string, unknown>, name: string, fallback: T): T {
  const v = config[name];
  if (v === undefined || v === null || v === "") return fallback;
  return v as T;
}

/** Guard: fail fast if a required field is absent. */
export function requireField(config: Record<string, unknown>, name: string): asserts config is Record<string, unknown> {
  const v = config[name];
  if (v === undefined || v === null || v === "") {
    throw new Error(`Missing required property "${name}"`);
  }
}

/** Wrap an async fn with an error → {success:false} style so the interpreter journals it. */
export async function runExecutor(
  input: ExecutorInput,
  fn: (config: Record<string, unknown>, step: ExecutorInput["step"]) => Promise<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  if (input.signal.aborted) {
    throw new Error(`Node ${input.nodeType} aborted`);
  }
  return input.step(input.nodeType, () => fn(input.config, input.step));
}
