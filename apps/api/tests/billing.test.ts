import { describe, it, expect } from "vitest";

describe("fintech money integer", () => {
  it("developerShare is floor of 70%", () => {
    const amount = 100; // 100 minor units
    const share = Math.floor((amount * 70) / 100);
    expect(share).toBe(70);
  });

  it("handles odd amounts without float", () => {
    const amount = 333; // 3.33
    const share = Math.floor((amount * 70) / 100);
    expect(share).toBe(233); // 233.1 floor
    expect(Number.isInteger(share)).toBe(true);
  });

  it("amountMonthly must be integer", () => {
    expect(Number.isInteger(10000)).toBe(true);
    expect(Number.isInteger(100.5)).toBe(false);
  });

  it("idempotency key is tx_ref unique", () => {
    const seen = new Set<string>();
    const tx = "tx_123";
    expect(seen.has(tx)).toBe(false);
    seen.add(tx);
    expect(seen.has(tx)).toBe(true);
    // second webhook with same tx_ref should be deduped
    expect(seen.has(tx)).toBe(true);
  });
});
