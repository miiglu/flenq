import { describe, it, expect, beforeEach, vi } from "vitest";
import { handleFlutterwaveWebhook } from "../src/modules/billing/billing.service";
import { HttpError } from "../src/lib/errors";

type Row = Record<string, unknown> & { id?: string; tx_ref?: string };

function getTableName(t: unknown): string {
  if (t && typeof t === "object") {
    const obj = t as Record<string | symbol, unknown>;
    const baseNameSym = Object.getOwnPropertySymbols(obj).find((s) => s.toString() === "Symbol(drizzle:BaseName)");
    if (baseNameSym && typeof obj[baseNameSym] === "string") return obj[baseNameSym] as string;
  }
  return String(t);
}

function makeDb(overrides: Partial<Record<string, Row[]>> = {}) {
  const store: Record<string, Row[]> = {
    users: [],
    templates: [],
    billing_sessions: [],
    marketplace_sales: [],
    royalty_ledger: [],
    ...overrides,
  };
  let batchCalls = 0;

  const mkSel = (table: string) => ({
    where: () => ({
      limit: () => Promise.resolve(store[table] ?? []),
      then: (res: (v: Row[]) => unknown) => Promise.resolve(store[table] ?? []).then(res),
    }),
    limit: () => Promise.resolve(store[table] ?? []),
  });

  const mkIns = (table: string) => ({
    values: (row: Row) => ({
      returning: () => { (store[table] ??= []).push(row); return Promise.resolve([row]); },
      onConflictDoUpdate: () => {
        (store[table] ??= []).push(row);
        return {
          returning: () => Promise.resolve([row]),
          then: (res: (v: unknown) => unknown) => Promise.resolve(res([row])),
        };
      },
      then: (res: (v: unknown) => unknown) => { (store[table] ??= []).push(row); return Promise.resolve(res([row])); },
    }),
  });

  const mkUpd = (table: string) => ({
    set: () => ({
      where: () => ({
        returning: () => Promise.resolve(store[table] ?? []),
        then: (res: (v: unknown) => unknown) => Promise.resolve(res(store[table] ?? [])),
      }),
    }),
  });

  return {
    select: (cols?: unknown) => ({
      from: (t: unknown) => mkSel(getTableName(t)),
    }),
    insert: (t: unknown) => mkIns(getTableName(t)),
    update: (t: unknown) => mkUpd(getTableName(t)),
    delete: (t: unknown) => ({ where: () => Promise.resolve() }),
    batch: async (stmts: unknown[]) => { batchCalls++; for (const s of stmts as Array<Promise<unknown>>) await s; return []; },
    get store() { return store; },
    get batchCalls() { return batchCalls; },
  } as any;
}

describe("billing.service — handleFlutterwaveWebhook", () => {
  let db: ReturnType<typeof makeDb>;

  beforeEach(() => { db = makeDb(); });

  it("rejects mismatched signature", async () => {
    db = makeDb({ users: [{ id: "u1", email: "a@b.com", role: "user" }] });
    const input = { tx_ref: "tx_1", amount: 1000, currency: "USD", status: "successful", event: "charge.completed" };
    await expect(handleFlutterwaveWebhook(db, input as never, {
      rawBody: JSON.stringify(input), signature: "wrong", expectedHash: "correct",
    })).rejects.toMatchObject({ status: 401 });
  });

  it("idempotent: duplicate tx_ref returns existing", async () => {
    db = makeDb({
      users: [{ id: "u1", email: "a@b.com", role: "user" }],
      templates: [{ id: "t1", developerId: "dev1", niche: "health", status: "live", priceMonthly: 1000 }],
      billing_sessions: [{ id: "existing", txRef: "tx_dup", userId: "u1", amount: 500, currency: "USD", status: "completed", event: "charge.completed" }],
    });
    const input = { tx_ref: "tx_dup", amount: 500, currency: "USD", status: "completed", event: "charge.completed", meta: { templateId: "t1" } };
    const res = await handleFlutterwaveWebhook(db, input as never, { rawBody: "", signature: "x", expectedHash: undefined });
    expect(res.id).toBe("existing");
    expect(db.store.marketplace_sales).toHaveLength(0);
  });

  it("creates session + sale + ledger in atomic batch with 70/30 split", async () => {
    db = makeDb({
      users: [{ id: "u1", email: "buyer@b.com", role: "user" }, { id: "dev1", email: "dev@b.com", role: "developer" }],
      templates: [{ id: "t1", developerId: "dev1", niche: "health", status: "live", priceMonthly: 1000 }],
    });
    const amount = 1000;
    const input = { tx_ref: "tx_new", amount, currency: "USD", status: "completed", event: "charge.completed", meta: { templateId: "t1" }, customer: { email: "buyer@b.com" } };
    const res = await handleFlutterwaveWebhook(db, input as never, { rawBody: "", signature: "x", expectedHash: undefined });
    expect(res.txRef).toBe("tx_new");
    expect(db.batchCalls).toBe(1);
    expect(db.store.billing_sessions).toHaveLength(1);
    expect(db.store.marketplace_sales).toHaveLength(1);
    expect(db.store.marketplace_sales[0].developerShare).toBe(700);
    expect(db.store.royalty_ledger).toHaveLength(1);
    expect(db.store.royalty_ledger[0].amountOwed).toBe(700);
  });

  it("throws 422 when no user can be resolved", async () => {
    db = makeDb({ users: [] });
    const input = { tx_ref: "tx_uh", amount: 100, currency: "USD", status: "completed", event: "charge.completed" };
    await expect(handleFlutterwaveWebhook(db, input as never, { rawBody: "", signature: "x", expectedHash: undefined })).rejects.toMatchObject({ status: 422 });
  });
});