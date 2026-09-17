import { describe, expect, it } from "vitest";
import { TokenBucketRateLimiter, createTelegramRateLimiter, tryTelegramSend } from "../src/telegram/rateLimit";

describe("TokenBucketRateLimiter", () => {
  it("allows `capacity` bursts then throttles", () => {
    const limiter = new TokenBucketRateLimiter(3, 1);
    expect(limiter.tryConsume("chat", 1, 0)).toEqual({ ok: true });
    expect(limiter.tryConsume("chat", 1, 0)).toEqual({ ok: true });
    expect(limiter.tryConsume("chat", 1, 0)).toEqual({ ok: true });
    expect(limiter.tryConsume("chat", 1, 0)).toEqual({ ok: false, retryAfterSeconds: 1 });
  });

  it("refills over time", () => {
    const limiter = new TokenBucketRateLimiter(1, 1);
    expect(limiter.tryConsume("chat", 1, 0)).toEqual({ ok: true });
    expect(limiter.tryConsume("chat", 1, 0)).toEqual({ ok: false, retryAfterSeconds: 1 });
    // refilled fully after 2s
    expect(limiter.tryConsume("chat", 1, 2000)).toEqual({ ok: true });
  });

  it("tracks buckets independently per key", () => {
    const limiter = new TokenBucketRateLimiter(1, 1);
    expect(limiter.tryConsume("a", 1, 0)).toEqual({ ok: true });
    expect(limiter.tryConsume("b", 1, 0)).toEqual({ ok: true });
    expect(limiter.tryConsume("a", 1, 0)).toEqual({ ok: false, retryAfterSeconds: 1 });
  });

  it("supports reset", () => {
    const limiter = new TokenBucketRateLimiter(1, 1);
    limiter.tryConsume("a", 1, 0);
    limiter.reset("a");
    expect(limiter.tryConsume("a", 1, 0)).toEqual({ ok: true });
  });
});

describe("createTelegramRateLimiter / tryTelegramSend", () => {
  it("passes both the global and per-chat gate when fresh", () => {
    const limiter = createTelegramRateLimiter();
    expect(tryTelegramSend(limiter, "tg:42", 0)).toEqual({ ok: true });
  });

  it("blocks on the global gate after 30 sends at t=0", () => {
    const limiter = createTelegramRateLimiter();
    for (let i = 0; i < 30; i++) {
      expect(tryTelegramSend(limiter, `tg:${i}`, 0).ok).toBe(true);
    }
    const decision = tryTelegramSend(limiter, "tg:999", 0);
    expect(decision.ok).toBe(false);
    expect(decision.ok === false && decision.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("blocks on the per-chat gate even when the global gate is free", () => {
    const limiter = createTelegramRateLimiter();
    expect(tryTelegramSend(limiter, "tg:1", 0)).toEqual({ ok: true });
    const decision = tryTelegramSend(limiter, "tg:1", 0);
    expect(decision.ok).toBe(false);
    expect(decision.ok === false && decision.retryAfterSeconds).toBe(1);
    // a different chat is unaffected
    expect(tryTelegramSend(limiter, "tg:2", 0)).toEqual({ ok: true });
  });

  it("charges the global gate per API call while the per-chat gate stays per message", () => {
    // Global budget of 3 (a scaled-down ~30/s), per-chat 1.
    const limiter = {
      global: new TokenBucketRateLimiter(3, 3, () => 0),
      perChat: new TokenBucketRateLimiter(1, 1, () => 0),
    };
    // A 3-call envelope (typing + 2 media) fits exactly.
    expect(tryTelegramSend(limiter, "tg:42", 0, 3)).toEqual({ ok: true });
    // The next envelope has no global budget left — the global gate blocks even
    // though the per-chat bucket is a different key and would refill alone.
    const decision = tryTelegramSend(limiter, "tg:99", 0, 1);
    expect(decision.ok).toBe(false);
    expect(decision.ok === false && decision.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("spends only one per-chat token for a multi-call envelope (one message == one cadence slot)", () => {
    const limiter = {
      global: new TokenBucketRateLimiter(30, 30, () => 0),
      perChat: new TokenBucketRateLimiter(1, 1, () => 0),
    };
    expect(tryTelegramSend(limiter, "tg:42", 0, 5)).toEqual({ ok: true });
    // A second envelope on the same chat is blocked by cadence, not by cost.
    const decision = tryTelegramSend(limiter, "tg:42", 0, 2);
    expect(decision.ok).toBe(false);
    expect(decision.ok === false && decision.retryAfterSeconds).toBe(1);
  });
});