/**
 * Pure execution core for Custom Script (`run_code`). Kept free of any Worker
 * HTTP surface so it can be unit-tested in vitest directly.
 *
 * SECURITY (spec §3.15): Cloudflare Workers forbid `eval`/`new Function` at
 * request time ("Code generation from strings disallowed for this context"),
 * so user code runs inside QuickJS compiled to WASM — a separate JS engine
 * with its own heaps, memory limit, and interrupt handler. Every request gets
 * a fresh runtime + context; nothing is shared between requests, and user code
 * has no access to host globals, bindings, or `fetch`.
 *
 * Injected device: `input` and `globals` are inlined as JSON object literals
 * in the evaluated source (user data and globals are plain JSON data). Host
 * timers (`setTimeout`/`setImmediate`/`setInterval` + clears) are bridged into
 * the VM so async scripts can await real delays while the host pumps QuickJS
 * microtasks.
 */

import {
  shouldInterruptAfterDeadline,
  type InterruptHandler,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSRuntime,
} from "quickjs-emscripten-core";
import { getQuickJS } from "./quickjs";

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
/** How long the runner sleeps between polling checks of the in-VM promise.
 * 4ms keeps the worker far below Cloudflare's CPU budget while waiting on a
 * script that is blocked on a timer or never resolves. */
const POLL_INTERVAL_MS = 4;
/** Caps the user-code heap. QuickJS is compact; 256MB is generous for a 64KB
 * script while keeping the worker's overall memory in check. */
const MAX_MEMORY_BYTES = 256 * 1024 * 1024;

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

  const deadline = Date.now() + timeoutMs;
  const interruptHandler: InterruptHandler = shouldInterruptAfterDeadline(deadline);

  let QuickJS;
  try {
    QuickJS = await getQuickJS();
  } catch (err) {
    return {
      ok: false,
      error: `failed to initialize execution engine: ${err instanceof Error ? err.message : safeJson(err)}`,
      durationMs: Date.now() - started,
    };
  }

  const runtime = QuickJS.newRuntime({
    interruptHandler,
    memoryLimitBytes: MAX_MEMORY_BYTES,
  });
  const vm = runtime.newContext();

  const disposeTimers = installTimers(vm, runtime);

  let resultHandle: QuickJSHandle | undefined;
  try {
    const source = [
      `"use strict";`,
      `const input = ${toLiteral(req.input)};`,
      `const globals = ${toLiteral(req.globals ?? {})};`,
      `(async () => {`,
      code,
      `})()`,
    ].join("\n");

    // A sync infinite loop aborts here via the interrupt handler, surfacing
    // either as an error handle or as a thrown host error.
    let outcome;
    try {
      outcome = vm.evalCode(source, "user-script.js");
    } catch (err) {
      if (isInterrupted(err)) {
        return { ok: false, error: "code timed out", durationMs: Date.now() - started };
      }
      return { ok: false, error: `failed to compile code: ${errMessage(err)}`, durationMs: Date.now() - started };
    }

    if (outcome.error) {
      if (isInterruptedHandle(vm, outcome.error)) {
        outcome.error.dispose();
        return { ok: false, error: "code timed out", durationMs: Date.now() - started };
      }
      const message = errorMessage(vm, outcome.error);
      outcome.error.dispose();
      return { ok: false, error: `failed to compile code: ${message}`, durationMs: Date.now() - started };
    }

    resultHandle = outcome.value;
    const settled = await waitForSettle(vm, runtime, resultHandle, deadline);

    if (settled.kind === "timeout") {
      return { ok: false, error: "code timed out", durationMs: Date.now() - started };
    }
    if (settled.kind === "rejected") {
      const message = errorMessage(vm, settled.rejected);
      settled.rejected.dispose();
      return { ok: false, error: message, durationMs: Date.now() - started };
    }

    let result: unknown;
    try {
      result = vm.dump(settled.value);
      settled.value.dispose();
    } catch (err) {
      return {
        ok: false,
        error: `result is not JSON-serializable: ${err instanceof Error ? err.message : safeJson(err)}`,
        durationMs: Date.now() - started,
      };
    }

    return {
      ok: true,
      result: result === undefined ? undefined : result,
      durationMs: Date.now() - started,
    };
  } finally {
    if (resultHandle) resultHandle.dispose();
    disposeTimers();
    vm.dispose();
    runtime.dispose();
  }
}

/** Serialize a request field as a JS expression usable inside the source. */
function toLiteral(value: unknown): string {
  if (value === undefined) return "undefined";
  const json = JSON.stringify(value);
  if (json === undefined) return "undefined";
  return json;
}

/**
 * Wait for a QuickJS promise to settle by pumping microtasks until the promise
 * is fulfilled/rejected or the deadline passes. Bridged host timers fire while
 * we yield to the event loop between pumps.
 */
async function waitForSettle(
  vm: QuickJSContext,
  runtime: QuickJSRuntime,
  promiseHandle: QuickJSHandle,
  deadline: number,
): Promise<SettleResult> {
  while (Date.now() < deadline) {
    const state = vm.getPromiseState(promiseHandle);
    if (state.type === "fulfilled") {
      return { kind: "fulfilled", value: state.value };
    }
    if (state.type === "rejected") {
      return { kind: "rejected", rejected: state.error };
    }
    // Low-frequency poll: pumping microtasks then yielding on a real timer. A
    // tight setTimeout(0) loop burns CPU, which trips Cloudflare's CPU limit
    // (error 1102) long before the deadline, so wait several ms between checks.
    runtime.executePendingJobs(-1);
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
  return { kind: "timeout" };
}

type SettleResult =
  | { kind: "timeout" }
  | { kind: "rejected"; rejected: QuickJSHandle }
  | { kind: "fulfilled"; value: QuickJSHandle };

/**
 * Install host-backed timer globals into the VM. QuickJS has no event loop, so
 * `setTimeout`/`setImmediate`/`setInterval` (+ clears) are driven by the host.
 * Callback handles are duplicated (`.dup()`) so they outlive the `newFunction`
 * call and are disposed after firing or at teardown.
 */
function installTimers(vm: QuickJSContext, runtime: QuickJSRuntime): () => void {
  const active = new Map<number, QuickJSHandle>();
  const hostTimers = new Map<number, ReturnType<typeof setTimeout>>();
  let nextId = 1;

  const fire = (cb: QuickJSHandle) => {
    try {
      vm.callFunction(cb, vm.undefined);
    } catch {
      // A throw inside the timer callback becomes a rejected promise at the
      // await site; nothing else to do from here.
    }
    runtime.executePendingJobs(-1);
  };

  const mkTimer = (name: "setTimeout" | "setInterval") =>
    vm.newFunction(name, (cbHandle: QuickJSHandle, msHandle: QuickJSHandle) => {
      const ms = Math.max(0, vm.getNumber(msHandle) || 0);
      if (active.size > 100) {
        throw new Error("too many timers scheduled");
      }
      const id = nextId++;
      const cb = cbHandle.dup();
      active.set(id, cb);
      const repeating = name === "setInterval";
      const hostTimer = (repeating ? setInterval : setTimeout)(() => {
        fire(cb);
        if (!repeating) clearTimer(id);
      }, ms);
      hostTimers.set(id, hostTimer);
      return vm.newNumber(id);
    });

  const mkClear = (name: "clearTimeout" | "clearInterval") =>
    vm.newFunction(name, (idHandle: QuickJSHandle) => {
      const id = vm.getNumber(idHandle);
      clearTimer(id);
      return vm.undefined;
    });

  const setImmediateHandle = vm.newFunction("setImmediate", (cbHandle: QuickJSHandle) => {
    const id = nextId++;
    const cb = cbHandle.dup();
    active.set(id, cb);
    const hostTimer = setTimeout(() => {
      fire(cb);
      clearTimer(id);
    }, 0);
    hostTimers.set(id, hostTimer);
    return vm.newNumber(id);
  });

  const clearImmediateHandle = vm.newFunction("clearImmediate", (idHandle: QuickJSHandle) => {
    const id = vm.getNumber(idHandle);
    clearTimer(id);
    return vm.undefined;
  });

  const clearTimer = (id: number) => {
    const cb = active.get(id);
    if (cb) {
      cb.dispose();
      active.delete(id);
    }
    const hostTimer = hostTimers.get(id);
    if (hostTimer) {
      clearTimeout(hostTimer);
      hostTimers.delete(id);
    }
  };

  const define = (name: string, fn: QuickJSHandle) => {
    vm.setProp(vm.global, name, fn);
    fn.dispose();
  };

  define("setTimeout", mkTimer("setTimeout"));
  define("setInterval", mkTimer("setInterval"));
  define("clearTimeout", mkClear("clearTimeout"));
  define("clearInterval", mkClear("clearInterval"));
  define("setImmediate", setImmediateHandle);
  define("clearImmediate", clearImmediateHandle);

  return () => {
    for (const id of Array.from(active.keys())) clearTimer(id);
  };
}

function isInterrupted(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /interrupted/i.test(message) || /deadline/i.test(message);
}

function isInterruptedHandle(vm: QuickJSContext, handle: QuickJSHandle): boolean {
  const message = errorMessage(vm, handle);
  return /interrupted/i.test(message) || /deadline/i.test(message);
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : safeJson(err);
}

function errorMessage(vm: QuickJSContext, handle: QuickJSHandle): string {
  try {
    const dumped = vm.dump(handle);
    if (typeof dumped === "string") return dumped;
    return safeJson(dumped);
  } catch (err) {
    return errMessage(err);
  }
}