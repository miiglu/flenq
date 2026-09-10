/**
 * Channel-side rate limiting (`connector-telegram-v1.md` §2.5, §6.3). Bot API
 * guidance: ~1 msg/sec per chat, ~30/sec total across chats; 429 carries
 * `retry_after`. The `_OUT` consumer token-limits *before* calling the API and
 * falls back to `retry_after` when a 429 still slips through.
 *
 * Pure wall-clock token buckets — testable with an injected `nowMs`.
 */

export type RateLimitDecision =
  | { ok: true }
  | { ok: false; retryAfterSeconds: number };

export class TokenBucketRateLimiter {
  private readonly buckets = new Map<string, { tokens: number; lastRefill: number }>();

  constructor(
    private readonly capacity: number,
    private readonly refillPerSecond: number,
    private readonly nowMs: () => number = Date.now,
  ) {}

  tryConsume(key: string, cost = 1, now?: number): RateLimitDecision {
    const t = now ?? this.nowMs();
    const state = this.buckets.get(key) ?? { tokens: this.capacity, lastRefill: t };
    const elapsedMs = Math.max(0, t - state.lastRefill);
    state.tokens = Math.min(this.capacity, state.tokens + (elapsedMs / 1000) * this.refillPerSecond);
    if (state.tokens >= cost) {
      state.tokens -= cost;
      this.buckets.set(key, { tokens: state.tokens, lastRefill: t });
      return { ok: true };
    }
    const retryAfterSeconds = (cost - state.tokens) / this.refillPerSecond;
    this.buckets.set(key, { tokens: state.tokens, lastRefill: t });
    return { ok: false, retryAfterSeconds: Math.ceil(retryAfterSeconds) };
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }

  clear(): void {
    this.buckets.clear();
  }
}

/** Per-chat (~1/s) + global (~30/s) limiters in one shape for the `_OUT` consumer. */
export interface TelegramRateLimiter {
  perChat: TokenBucketRateLimiter;
  global: TokenBucketRateLimiter;
}

export function createTelegramRateLimiter(nowMs: () => number = Date.now): TelegramRateLimiter {
  return {
    perChat: new TokenBucketRateLimiter(1, 1, nowMs),
    global: new TokenBucketRateLimiter(30, 30, nowMs),
  };
}

/** A single send attempt must pass BOTH gates (global first — cheaper to wait). */
export function tryTelegramSend(limiter: TelegramRateLimiter, chatId: string, now?: number): RateLimitDecision {
  const g = limiter.global.tryConsume("__global__", 1, now);
  if (!g.ok) return g;
  return limiter.perChat.tryConsume(`tg:${chatId}`, 1, now);
}