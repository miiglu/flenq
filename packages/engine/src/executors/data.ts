import type { Executor, ExecutorInput } from "../types";
import { runExecutor, field } from "./util";

/** Data-plane boundary (spec §5.7) — wired to D1/Postgres/etc. later (BYOD). */
export interface DataAdapter {
  store(params: {
    connection?: string;
    table?: string;
    operation: "insert" | "update" | "delete";
    values?: unknown;
    where?: string;
    sessionId?: string;
    ownerId?: string;
  }): Promise<{ id?: string; affected?: number }>;
  query(params: {
    connection?: string;
    table?: string;
    columns?: string;
    where?: string;
    limit?: number;
    sql?: string;
    /** Bound parameters for a raw `sql` query (used by the PollTrigger DO). */
    values?: unknown[];
    sessionId?: string;
    ownerId?: string;
  }): Promise<{ rows: unknown[] }>;
}

/**
 * Data executor (store / query) — the generic records boundary. Falls back
 * gracefully before the DB adapter is wired.
 */
export const dataExecutor = (adapter: DataAdapter | undefined): Executor => {
  return async (input: ExecutorInput): Promise<Record<string, unknown>> => {
    return runExecutor(input, async (config, step) => {
      const operation = field<string>(config, "operation", "select");
      const connection = field<string | undefined>(config, "connection", undefined);
      const sessionId = field<string | undefined>(config, "sessionId", undefined);

      if (!adapter) {
        throw new Error(`Data adapter not configured — bind DATA_STORE / D1 before using "${operation}"`);
      }

      if (operation === "query") {
        const out = await step<{ rows: unknown[] }>("data:query", () =>
          adapter.query({
            connection,
            sql: field<string | undefined>(config, "sql", undefined),
            table: field<string | undefined>(config, "table", undefined),
            columns: field<string | undefined>(config, "columns", undefined),
            where: field<string | undefined>(config, "where", undefined),
            limit: field<number | undefined>(config, "limit", undefined),
            sessionId,
          }),
        );
        return { operation, ...out };
      }

      if (operation === "select") {
        const out = await step<{ rows: unknown[] }>("data:select", () =>
          adapter.query({
            connection,
            table: field<string | undefined>(config, "table", undefined),
            columns: field<string | undefined>(config, "columns", undefined),
            where: field<string | undefined>(config, "where", undefined),
            limit: field<number | undefined>(config, "limit", undefined),
            sessionId,
          }),
        );
        return { operation, ...out };
      }

      const out = await step<{ id?: string; affected?: number }>(`data:${operation}`, () =>
        adapter.store({
          connection,
          table: field<string | undefined>(config, "table", undefined),
          operation: operation as "insert" | "update" | "delete",
          values: config.values,
          where: field<string | undefined>(config, "where", undefined),
          sessionId,
        }),
      );
      return { operation, ...out };
    });
  };
};
