import type { Executor, ExecutorInput } from "../types";
import { runExecutor, field } from "./util";

/** Data-plane boundary (spec §5.7) — wired to D1/KV/R2 later. */
export interface DataAdapter {
  store(params: { kind: string; sessionId?: string; payload: unknown; ownerId?: string }): Promise<{ id: string }>;
  query(params: { kind: string; sessionId?: string; query?: unknown }): Promise<{ rows: unknown[] }>;
}

/**
 * Data executor (store / query) — the generic records boundary. Falls back
 * gracefully before the D1 adapter is wired.
 */
export const dataExecutor = (adapter: DataAdapter | undefined): Executor => {
  return async (input: ExecutorInput): Promise<Record<string, unknown>> => {
    return runExecutor(input, async (config, step) => {
      const operation = field<string>(config, "operation", "store");
      const kind = field<string>(config, "kind", "record");
      const sessionId = field<string | undefined>(config, "sessionId", undefined);

      if (!adapter) {
        return { operation, ok: false, fallback: true };
      }
      const out = await step<{ id?: string; rows?: unknown[] }>(`data:${operation}`, () => {
        if (operation === "query") return adapter.query({ kind, sessionId, query: config.query });
        return adapter.store({ kind, sessionId, payload: config.payload });
      });
      return { operation, ...out };
    });
  };
};
