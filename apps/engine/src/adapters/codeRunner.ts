/**
 * Code Runner adapter — transports Custom Script (`run_code`) bodies to the
 * dedicated code-runner Worker over a service binding (`CODE_RUNNER`). The
 * code-runner Worker isolate + per-request limits are the sandbox (spec §3.15).
 * When the binding is absent the executor surfaces a clear "not configured"
 * error (no silent degradation).
 */
import type { CodeRunnerAdapter, CodeRunnerResult } from "@flenq/engine";
import type { Fetcher } from "@cloudflare/workers-types";

export function codeRunnerAdapter(codeRunner: Fetcher | undefined): CodeRunnerAdapter | undefined {
  if (!codeRunner) return undefined;

  return {
    async run(req): Promise<CodeRunnerResult> {
      const res = await codeRunner.fetch("https://code-runner/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code: req.code,
          input: req.input,
          globals: req.globals,
          timeoutMs: req.timeoutMs,
          language: req.language,
        }),
      });
      if (!res.ok) {
        return { ok: false, error: `code runner ${res.status}: ${await res.text()}`, durationMs: 0 };
      }
      const data = (await res.json()) as CodeRunnerResult;
      return data;
    },
  };
}
