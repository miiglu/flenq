import type { ApiDb } from "../../src/db/client";

type Row = Record<string, unknown> & { id?: string; tx_ref?: string };

/** Conditions produced by eq() in tests: { [colName]: value }. */
export type Cond = Record<string, unknown>;

const TABLES = new Set([
  "users",
  "agents",
  "instances",
  "templates",
  "subscriptions",
  "billing_sessions",
  "marketplace_sales",
  "royalty_ledger",
  "records",
  "journals",
]);

function tableName(t: unknown): string {
  if (t && typeof t === "object" && "name" in (t as object)) {
    const n = (t as { name?: unknown }).name as string;
    if (n) return n;
  }
  throw new Error(`Unknown table: ${String(t)}`);
}

function matches(row: Row, cond?: Cond): boolean {
  if (!cond) return true;
  return Object.entries(cond).every(([k, v]) => row[k] === v);
}

/** Make an object thenable so `await builder` executes it (mirrors drizzle builders). */
function thenable<T>(exec: () => T): T & Promise<T> {
  const p = (() => exec()) as unknown as T & Promise<T>;
  (p as Promise<T>).then = (onF, onR) => Promise.resolve().then(exec).then(onF, onR);
  (p as Promise<T>).catch = (onR) => Promise.resolve().then(exec).catch(onR);
  (p as Promise<T>).finally = (onF) => Promise.resolve().then(exec).finally(onF);
  return p;
}

export class FakeDb {
  private store = new Map<string, Row[]>();
  public lastBatchSize = 0;

  constructor() {
    for (const t of TABLES) this.store.set(t, []);
  }

  seed(table: string, rows: Row[]) {
    this.store.set(table, [...rows]);
  }

  rows(table: string): Row[] {
    return this.store.get(table) ?? [];
  }

  private selectAll(table: string, cond: Cond | undefined, cols?: string[]): Promise<Row[]> {
    const all = this.store.get(table) ?? [];
    const filtered = all.filter((r) => matches(r, cond));
    if (cols) return Promise.resolve(filtered.map((r) => Object.fromEntries(cols.map((c) => [c, (r as Record<string, unknown>)[c]])) as Row));
    return Promise.resolve(filtered);
  }

  /** The drizzle-shaped object to pass as ApiDb. */
  get db(): ApiDb {
    const self = this;
    return {
      select: (cols?: unknown) => ({
        from: (t: unknown) => {
          const table = tableName(t);
          const colList = cols ? Object.keys(cols as Record<string, unknown>) : undefined;
          return {
            where: (cond?: Cond) => ({
              limit: (n: number) => self.selectAll(table, cond, colList).then((r) => r.slice(0, n)),
              then: (res: (v: Row[]) => unknown) => self.selectAll(table, cond, colList).then(res),
            }),
          };
        },
      }),
      insert: (t: unknown) => {
        const table = tableName(t);
        return {
          values: (row: Row) => {
            const builder = {
              returning: () => {
                self.store.get(table)!.push(row);
                return Promise.resolve([row]);
              },
              onConflictDoUpdate: () => {
                const existing = self.store.get(table)!;
                const prev = existing.find((r) => r.id === row.id);
                if (prev) Object.assign(prev, row);
                else existing.push(row);
                return { returning: () => Promise.resolve([row]) };
              },
              then: (res: (v: unknown) => unknown) => {
                self.store.get(table)!.push(row);
                return Promise.resolve(res([row]));
              },
              catch: (onR: (e: unknown) => unknown) => {
                self.store.get(table)!.push(row);
                return Promise.resolve().catch(onR);
              },
              finally: (onF: () => void) => {
                self.store.get(table)!.push(row);
                return Promise.resolve().finally(onF);
              },
            };
            return builder;
          },
        };
      },
      update: (t: unknown) => {
        const table = tableName(t);
        const all = self.store.get(table)!;
        return {
          set: (patch: Row) => ({
            where: (cond?: Cond) => {
              const builder = {
                returning: () => {
                  const matched = all.filter((r) => matches(r, cond));
                  for (const r of matched) Object.assign(r, patch);
                  return Promise.resolve(matched);
                },
                then: (res: (v: unknown) => unknown) => {
                  const matched = all.filter((r) => matches(r, cond));
                  for (const r of matched) Object.assign(r, patch);
                  return Promise.resolve(res(matched));
                },
                catch: (onR: (e: unknown) => unknown) => {
                  const matched = all.filter((r) => matches(r, cond));
                  for (const r of matched) Object.assign(r, patch);
                  return Promise.resolve().catch(onR);
                },
                finally: (onF: () => void) => {
                  const matched = all.filter((r) => matches(r, cond));
                  for (const r of matched) Object.assign(r, patch);
                  return Promise.resolve().finally(onF);
                },
              };
              return builder;
            },
          }),
        };
      },
      delete: (t: unknown) => {
        const table = tableName(t);
        return {
          where: (cond?: Cond) => {
            const all = self.store.get(table)!;
            const kept = all.filter((r) => !matches(r, cond));
            self.store.set(table, kept);
            return Promise.resolve();
          },
        };
      },
      batch: async (stmts: unknown[]) => {
        self.lastBatchSize = stmts.length;
        // atomic-ish: execute each builder (they're thenable)
        for (const s of stmts as unknown as Array<Promise<unknown>>) {
          await s;
        }
        return [] as never;
      },
    } as unknown as ApiDb;
  }
}
