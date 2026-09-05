/**
 * Test stub for the `cloudflare:workers` runtime module. Vitest runs in Node,
 * which cannot resolve the Workers runtime module, so the config aliases it here.
 * Only runtime class values are needed; everything else is used as types (erased
 * at compile time). The base classes are inert — tests drive them structurally.
 */
export class DurableObject<Env = unknown> {
  constructor(protected readonly ctx: unknown, protected readonly env: Env) {}
}

export class WorkflowEntrypoint<Env = unknown, Params = unknown, Input = unknown> {
  constructor(protected readonly ctx: unknown, protected readonly env: Env) {}
}

export type WorkflowEvent<T> = { payload: T };
export type WorkflowStep = unknown;
export type WorkflowStepEvent<T> = { payload: T };

// Workers global used by setWebSocketAutoResponse. Vitest (Node) has no such
// global, so provide a structural stand-in when this module is loaded.
if (typeof globalThis.WebSocketRequestResponsePair === "undefined") {
  (globalThis as Record<string, unknown>).WebSocketRequestResponsePair = class {
    constructor(public request: string, public response: string | ArrayBuffer) {}
  };
}