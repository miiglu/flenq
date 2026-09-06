/**
 * Flenq code-runner Worker entry — executes Custom Script (`run_code`) bodies.
 * Stateless and binding-free: the isolate + per-request limits are the sandbox
 * (spec §3.15). No durable state, no shared memory, no secrets accessible to
 * user code.
 */
import { runScript, type RunRequest } from "./run";

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST") {
      return json({ ok: false, error: "method not allowed" }, 405);
    }

    let requestBody: RunRequest;
    try {
      const text = await request.text();
      requestBody = JSON.parse(text) as RunRequest;
    } catch {
      return json({ ok: false, error: "invalid JSON body" }, 400);
    }

    const result = await runScript({
      code: requestBody.code,
      input: requestBody.input,
      globals: requestBody.globals,
      timeoutMs: requestBody.timeoutMs,
      language: requestBody.language,
    });

    return json(result, result.ok ? 200 : 200);
  },
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}
