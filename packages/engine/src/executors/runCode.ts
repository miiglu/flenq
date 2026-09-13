import type { Executor, ExecutorInput, ScriptResolver } from "../types";
import { runExecutor, field } from "./util";
import { EMBEDDED_STEP_RE, EMBEDDED_GLOBALS_RE, EMBEDDED_SECRET_RE, deepGet } from "@flenq/shared";

/**
 * Interpolate embedded `{{ step.<id>.<field> }}`, `{{ globals.<path> }}` and
 * `{{ secret[:.]<name> }}` bindings inside a code body. Unlike the prompt-text
 * interpolation (`resolveNodeConfig`), EVERY substituted value is JSON.stringify'd
 * (strings included) so the result is always a valid JS literal — `{{ ...kind }}`
 * becomes `"insert"`, not a bare `insert` identifier — which is what code needs.
 * Unresolvable references are left verbatim so the linter/runner report them.
 */
function resolveCodeBindings(
  code: string,
  opts: { outputs?: Record<string, Record<string, unknown>>; globals?: Record<string, unknown>; secrets?: Record<string, unknown> },
): string {
  if (!code.includes("{{")) return code;
  // JSON.stringify makes the substitution a valid JS literal (strings get
  // quotes). Missing values stay verbatim so the error surfaces to the user.
  const literal = (v: unknown): string | null => (v === undefined || v === null ? null : JSON.stringify(v));
  let out = code;
  out = out.replace(EMBEDDED_STEP_RE, (_m, nodeId: string, field: string | undefined) => {
    const nodeOutputs = opts.outputs?.[nodeId];
    if (!nodeOutputs) return _m;
    return literal(field === undefined ? nodeOutputs : deepGet(nodeOutputs, field)) ?? _m;
  });
  out = out.replace(EMBEDDED_GLOBALS_RE, (_m, path: string) => {
    if (!opts.globals) return _m;
    return literal(deepGet(opts.globals, path)) ?? _m;
  });
  out = out.replace(EMBEDDED_SECRET_RE, (_m, name: string) => {
    if (!opts.secrets) return _m;
    return literal(opts.secrets[name]) ?? _m;
  });
  return out;
}

/**
 * Custom Script (`run_code`) boundary (spec §3.15).
 *
 * Runs a user-authored pure-JS function body against `input` (the run's
 * inbound payload) plus `globals` (run id, session id, timestamp). Embedded
 * `{{ step.<id>.<field> }}` bindings in the code body are resolved here —
 * for BOTH the inline draft and saved-library bodies — so any upstream value
 * can be referenced inside the script the same way in any deployment. The
 * code runner Worker is the sandbox; this executor is just the transport.
 * Falls back to a clear error when no runner is configured.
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
      // Resolve embedded bindings ({step...}/{globals...}/{secret...}) so a
      // saved script body behaves identically to an inline draft — in deployed
      // and test runs alike. Values are JSON-stringified into valid JS literals.
      const finalCode = resolveCodeBindings(code, { outputs: input.outputs, globals, secrets: input.secrets });

      const out = await runner.run({
        code: finalCode,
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
