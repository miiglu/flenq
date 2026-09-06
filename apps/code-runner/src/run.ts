/**
 * Pure execution core for Custom Script (`run_code`). Kept free of any Worker
 * HTTP surface so it can be unit-tested in vitest directly.
 *
 * SECURITY (spec §3.15): `node:vm` is a non-functional stub on Workers, so the
 * sandbox is the calling isolate + per-request limits, NOT a real JS context.
 * We run the user body as an async function scoped to a single injected
 * `ctx` object (`{ input, globals }`). User code is pure compute; it has no
 * bindings access and nothing shared between requests.
 */

export interface ScriptGlobals {
  runId: string;
  sessionId?: string;
  timestamp: string;
  [key: string]: unknown;
}

export interface RunRequest {
  code: string;
  input?: unknown;
  globals?: ScriptGlobals;
  timeoutMs?: number;
  /** Execution language. v1 supports only "js" (Workers are V8 isolates with
   *  no Python runtime). Accepting the field keeps the contract stable so
   *  Python can bolt on via the Container-VM path later. */
  language?: string;
}

export interface RunSuccess {
  ok: true;
  result: unknown;
  durationMs: number;
}

export interface RunFailure {
  ok: false;
  error: string;
  durationMs: number;
}

export type RunResult = RunSuccess | RunFailure;

const DEFAULT_TIMEOUT_MS = 5000;
const MAX_TIMEOUT_MS = 60000;
const MAX_SOURCE_LENGTH = 64 * 1024;

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return "<unserializable>";
  }
}

/**
 * Execute a user code body. `code` is a plain JS function body (no
 * class/exports). It receives `input` and `globals` as free identifiers and
 * must `return` a value/object.
 */
export async function runScript(req: RunRequest): Promise<RunResult> {
  const started = Date.now();
  const timeoutMs = Math.min(
    req.timeoutMs && req.timeoutMs > 0 ? req.timeoutMs : DEFAULT_TIMEOUT_MS,
    MAX_TIMEOUT_MS,
  );
  const code = typeof req.code === "string" ? req.code : "";
  const language = req.language || "js";

  if (language !== "js") {
    return { ok: false, error: `unsupported language "${language}" (v1 supports "js" only)`, durationMs: Date.now() - started };
  }

  if (!code.trim()) {
    return { ok: false, error: "code is empty", durationMs: Date.now() - started };
  }
  if (code.length > MAX_SOURCE_LENGTH) {
    return { ok: false, error: `code exceeds ${MAX_SOURCE_LENGTH} characters`, durationMs: Date.now() - started };
  }

  const source = `"use strict";\nreturn (async () => {\nconst { input, globals } = ctx;\n${code}\n})()`;

  let fn: (ctx: { input: unknown; globals: unknown }) => Promise<unknown>;
  try {
    // eslint-disable-next-line no-new-func
    fn = new Function("ctx", source) as typeof fn;
  } catch (err) {
    return {
      ok: false,
      error: `failed to compile code: ${err instanceof Error ? err.message : String(err)}`,
      durationMs: Date.now() - started,
    };
  }

  const ctx = {
    input: req.input,
    globals: req.globals ?? {},
  };

  let result: unknown;
  try {
    result = await withTimeout(fn(ctx), timeoutMs, "code timed out");
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : safeJson(err),
      durationMs: Date.now() - started,
    };
  }

  return {
    ok: true,
    result: result === undefined ? undefined : result,
    durationMs: Date.now() - started,
  };
}

async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
