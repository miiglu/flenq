import { describe, it, expect } from "vitest";
import { createApiDb } from "../src/db/client";
import * as billingService from "../src/modules/billing/billing.service";

function fakeD1() {
  // Minimal in-memory mock for drizzle-orm/d1 — we test service logic via integration with real D1 local using wrangler?
  // For unit, just test validator integer check
  return null as never;
}

describe("billing validator integer", () => {
  it("rejects float amount", async () => {
    const { flutterwaveWebhookSchema } = await import("../src/modules/billing/billing.validator");
    const parsed = flutterwaveWebhookSchema.safeParse({ tx_ref: "tx", event: "charge.completed", amount: 10.5, currency: "USD" });
    expect(parsed.success).toBe(false);
  });

  it("accepts integer amount", async () => {
    const { flutterwaveWebhookSchema } = await import("../src/modules/billing/billing.validator");
    const parsed = flutterwaveWebhookSchema.safeParse({ tx_ref: "tx", event: "charge.completed", amount: 1050, currency: "USD" });
    expect(parsed.success).toBe(true);
  });
});
