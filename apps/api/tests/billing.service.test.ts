import { describe, it, expect, beforeEach } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { handleFlutterwaveWebhook } from "../src/modules/billing/billing.service";
import { HttpError } from "../src/lib/errors";

describe("billing.service — handleFlutterwaveWebhook", () => {
  let fake: FakeDb;
  let hashed: (input: unknown) => { rawBody: string; signature: string; expectedHash: string };

  beforeEach(() => {
    fake = new FakeDb();
    const secret = "test-secret";
    hashed = (input: unknown) => {
      const raw = JSON.stringify(input);
      // naive sha256-ish of raw using a stable transform (webhook hash check only needs equality)
      let h = 0;
      for (let i = 0; i < raw.length; i++) h = (Math.imul(h, 31) + raw.charCodeAt(i)) | 0;
      const sig = `h${h}`;
      return { rawBody: raw, signature: sig, expectedHash: sig };
    };
  });

  it("rejects a webhook with a mismatched signature hash", async () => {
    fake.seed("users", [{ id: "u1", email: "a@b.com", role: "user" }]);
    const input = { tx_ref: "tx_1", amount: 1000, currency: "USD", status: "successful", event: "charge.completed" };
    await expect(
      handleFlutterwaveWebhook(fake.db, input as never, {
        rawBody: JSON.stringify(input),
        signature: "wrong",
        expectedHash: "correct",
      }),
    ).rejects.toThrow(HttpError);
  });

  it("is idempotent: duplicate tx_ref returns existing session, no extra ledger write", async () => {
    fake.seed("users", [{ id: "u1", email: "a@b.com", role: "user" }]);
    fake.seed("templates", [{ id: "t1", developerId: "dev1", niche: "health", status: "live", priceMonthly: 1000 }]);
    fake.seed("billing_sessions", [{ id: "existing", txRef: "tx_dup", userId: "u1", amount: 500, currency: "USD", status: "completed", event: "charge.completed" }]);
    fake.seed("marketplace_sales", []);
    fake.seed("royalty_ledger", []);

    const input = { tx_ref: "tx_dup", amount: 500, currency: "USD", status: "completed", event: "charge.completed", meta: { templateId: "t1" } };
    const res = await handleFlutterwaveWebhook(fake.db, input as never, {
      rawBody: JSON.stringify(input),
      signature: "x",
      expectedHash: undefined,
    });
    expect(res.id).toBe("existing");
    expect(fake.rows("marketplace_sales")).toHaveLength(0);
    expect(fake.rows("royalty_ledger")).toHaveLength(0);
  });

  it("credits user and writes session + 70/30 sale + ledger in ONE atomic batch", async () => {
    fake.seed("users", [
      { id: "u1", email: "buyer@b.com", role: "user" },
      { id: "dev1", email: "dev@b.com", role: "developer" },
    ]);
    fake.seed("templates", [{ id: "t1", developerId: "dev1", niche: "health", status: "live", priceMonthly: 1000 }]);
    fake.seed("billing_sessions", []);
    fake.seed("marketplace_sales", []);
    fake.seed("royalty_ledger", []);

    const amount = 1000; // $10 in minor units
    const input = { tx_ref: "tx_new", amount, currency: "USD", status: "completed", event: "charge.completed", meta: { templateId: "t1" }, customer: { email: "buyer@b.com" } };
    const res = await handleFlutterwaveWebhook(fake.db, input as never, {
      rawBody: JSON.stringify(input),
      signature: "x",
      expectedHash: undefined,
    });

    expect(res.txRef).toBe("tx_new");
    expect(res.amount).toBe(1000);
    expect(fake.lastBatchSize).toBe(3); // session + sale + ledger upsert

    const sessions = fake.rows("billing_sessions");
    expect(sessions).toHaveLength(1);
    expect(sessions[0].txRef).toBe("tx_new");

    const sales = fake.rows("marketplace_sales");
    expect(sales).toHaveLength(1);
    expect(sales[0].developerShare).toBe(700); // floor(1000*70/100)
    expect(Number.isInteger(sales[0].developerShare)).toBe(true);

    const ledger = fake.rows("royalty_ledger");
    expect(ledger).toHaveLength(1);
    expect(ledger[0].developerId).toBe("dev1");
    expect(ledger[0].amountOwed).toBe(700);
    expect(ledger[0].status).toBe("open");
  });

  it("accumulates 70% share onto an existing open ledger for the same period", async () => {
    const period = new Date().toISOString().slice(0, 7);
    fake.seed("users", [
      { id: "u1", email: "buyer@b.com", role: "user" },
      { id: "dev1", email: "dev@b.com", role: "developer" },
    ]);
    fake.seed("templates", [{ id: "t1", developerId: "dev1", niche: "health", status: "live", priceMonthly: 1000 }]);
    fake.seed("royalty_ledger", [{ id: "lg1", developerId: "dev1", period, amountOwed: 100, amountPaid: 0, status: "open" }]);

    const input = { tx_ref: "tx_acc", amount: 1000, currency: "USD", status: "completed", event: "charge.completed", meta: { templateId: "t1" }, customer: { email: "buyer@b.com" } };
    await handleFlutterwaveWebhook(fake.db, input as never, { rawBody: "", signature: "x", expectedHash: undefined });

    const ledger = fake.rows("royalty_ledger");
    expect(ledger).toHaveLength(1);
    expect(ledger[0].amountOwed).toBe(800); // 100 + 700
  });

  it("throws HttpError(422) when no user can be resolved", async () => {
    fake.seed("users", []);
    const input = { tx_ref: "tx_uh", amount: 100, currency: "USD", status: "completed", event: "charge.completed" };
    await expect(
      handleFlutterwaveWebhook(fake.db, input as never, { rawBody: "", signature: "x", expectedHash: undefined }),
    ).rejects.toMatchObject({ status: 422 });
  });
});
