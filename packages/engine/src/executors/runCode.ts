import type { Executor, ExecutorInput, ScriptResolver } from "../types";
import { runExecutor, field } from "./util";

/**
 * Custom Script (`run_code`) boundary (spec §3.15).
 *
 * Runs a user-authored pure-JS function body against `input` (the run's
 * inbound payload) plus `globals` (run id, session id, timestamp). Embedded
 * `{{ step.<id>.<field> }}` bindings in the code are already resolved by the
 * interpreter's binding engine before execution, so any upstream value can be
 * referenced inside the body. The code runner Worker is the sandbox; this
 * executor is just the transport. Falls back to a clear error when no runner
 * is configured.
 */
export interface CodeRunnerRequest {
  code: string;
  input?: unknown;
  globals?: Record<string, unknown>;
  timeoutMs?: number;
  language?: string;
}

export type CodeRunnerResult =
  | { ok: true; result: unknown; durationMs: number }
  | { ok: false; error: string; durationMs: number };

export interface CodeRunnerAdapter {
  run(req: CodeRunnerRequest): Promise<CodeRunnerResult>;
}

export const runCodeExecutor = (runner: CodeRunnerAdapter | undefined, resolveScript?: ScriptResolver): Executor => {
  return async (input: ExecutorInput): Promise<Record<string, unknown>> => {
    return runExecutor(input, async (config) => {
      if (!runner) {
        throw new Error("Code runner not configured — no code-runner service bound");
      }

      // A saved script is referenced by id; it is resolved over the API bridge
      // (`/internal/scripts/:id`) so the code + timeout stay authoritative
      // client-side isn't trusted/bound to the canvas node config. Inline
      // `config.code` is still supported for the "draft / not yet saved" path.
      const scriptId = field<string>(config, "scriptId", "");
      let code = field<string>(config, "code", "");
      let timeoutMs = field<number>(config, "timeoutMs", 5000);
      if (scriptId) {
        if (!resolveScript) {
          throw new Error("Script resolver not configured — cannot load saved script by id");
        }
        const script = await resolveScript(scriptId);
        if (!script) {
          throw new Error(`Saved script "${scriptId}" not found`);
        }
        code = script.code;
        timeoutMs = script.timeoutMs ?? timeoutMs;
      }
      if (!code.trim()) {
        throw new Error('Missing required property "code"');
      }
      const globals = (input.globals ?? {}) as Record<string, unknown>;

      const out = await runner.run({
        code,
        input: input.input,
        globals,
        timeoutMs,
        language: "js",
      });

      if (!out.ok) {
        throw new Error(`Custom Script failed: ${out.error}`);
      }

      const result = out.result;
      const output: Record<string, unknown> = {};
      if (result && typeof result === "object" && !Array.isArray(result)) {
        Object.assign(output, result);
        output.result = result;
      } else {
        output.result = result;
      }
      output.durationMs = out.durationMs;
      return output;
    });
  };
};
