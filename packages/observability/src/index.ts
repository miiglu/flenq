/**
 * Flenq platform failure alerting.
 *
 * One normalized event, two delivery modes (generic webhook or Telegram),
 * configured purely from worker env secrets — no UI, no DB. Every export here
 * is safe to call from a hot path: `emitFailure` never throws and never blocks
 * the caller's work (callers void it), and `shouldEmit` fails open so alert
 * bookkeeping can never suppress an alert or break a run.
 */

export type FailureKind = "run" | "trigger" | "cron" | "dormant" | "queue";

export interface FailureEvent {
  kind: FailureKind;
  error: string;
  /** ISO timestamp. Filled by emitFailure when omitted. */
  ts?: string;
  agentId?: string;
  instanceId?: string;
  ownerId?: string;
  turn?: number;
  node?: string;
  extra?: Record<string, unknown>;
}

export type AlertDestination =
  | { mode: "webhook"; url: string }
  | { mode: "telegram"; botToken: string; chatId: string };

/** Read the alert destination from worker env. Absent/empty = disabled. */
export function destFromEnv(env: Record<string, string | undefined>): AlertDestination | undefined {
  const url = env.ALERT_WEBHOOK_URL?.trim();
  if (url) return { mode: "webhook", url };
  const botToken = env.ALERT_TELEGRAM_BOT_TOKEN?.trim();
  const chatId = env.ALERT_TELEGRAM_CHAT_ID?.trim();
  if (botToken && chatId) return { mode: "telegram", botToken, chatId };
  return undefined;
}

const SUMMARY_ERROR_MAX = 800;

/** One-line human summary. Carried as `text` for webhook targets (Slack renders it as-is). */
export function summaryText(event: FailureEvent): string {
  const bits: string[] = [`[flenq:${event.kind}]`];
  if (event.agentId) bits.push(`agent=${event.agentId}`);
  if (event.instanceId) bits.push(`instance=${event.instanceId}`);
  if (event.turn !== undefined) bits.push(`turn=${event.turn}`);
  if (event.node) bits.push(`node=${event.node}`);
  const raw = typeof event.error === "string" ? event.error : String(event.error ?? "");
  const error = raw.length > SUMMARY_ERROR_MAX ? `${raw.slice(0, SUMMARY_ERROR_MAX)}…` : raw;
  return `${bits.join(" ")}\n${error}`;
}

/** Build the HTTP delivery for a destination. Exposed for tests. */
export function deliveryFor(dest: AlertDestination, event: FailureEvent): { url: string; body: string } {
  const text = summaryText(event);
  if (dest.mode === "telegram") {
    return {
      url: `https://api.telegram.org/bot${dest.botToken}/sendMessage`,
      body: JSON.stringify({ chat_id: dest.chatId, text }),
    };
  }
  return {
    url: dest.url,
    body: JSON.stringify({
      text,
      kind: event.kind,
      error: event.error,
      ts: event.ts,
      agentId: event.agentId,
      instanceId: event.instanceId,
      ownerId: event.ownerId,
      turn: event.turn,
      node: event.node,
      extra: event.extra,
    }),
  };
}

const DELIVERY_TIMEOUT_MS = 5_000;

/**
 * Fire the alert. NEVER throws: network errors, aborts, and bad destinations
 * are swallowed with a single `console.warn("alert.delivery.failed", ...)`.
 * Callers should `void` this — it must not gate or delay workflow execution.
 */
export async function emitFailure(
  dest: AlertDestination | undefined,
  event: FailureEvent,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if (!dest) return;
  try {
    const { url, body } = deliveryFor(dest, { ts: new Date().toISOString(), ...event });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DELIVERY_TIMEOUT_MS);
    try {
      await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    console.warn("alert.delivery.failed", err instanceof Error ? err.message : String(err));
  }
}

/** Minimal async key/value surface — Durable Object storage satisfies it. */
export interface ThrottleKv {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
}

/**
 * True when this key has not fired inside `windowMs`. Fails OPEN: any kv error
 * means "emit" (missing an alert is worse than a duplicate one).
 */
export async function shouldEmit(
  key: string,
  windowMs: number,
  kv: ThrottleKv,
  now: number = Date.now(),
): Promise<boolean> {
  try {
    const lastRaw = await kv.get(key);
    const last = typeof lastRaw === "number" ? lastRaw : undefined;
    if (last !== undefined && now - last < windowMs) return false;
    await kv.put(key, now);
    return true;
  } catch {
    return true;
  }
}

/** Standard throttle window for failure alerts (5 min per instance+error). */
export const ALERT_THROTTLE_MS = 5 * 60_000;

/** Stable throttle key for an event. */
export function throttleKey(event: FailureEvent): string {
  const err = typeof event.error === "string" ? event.error : String(event.error ?? "");
  return `alert:${event.kind}:${event.instanceId ?? "-"}:${err.slice(0, 120)}`;
}

const THROTTLE_MAX_KEYS = 500;
const throttleStore = new Map<string, number>();

/** In-memory per-isolate throttle kv (Map-backed, insertion-ordered eviction). */
export const memoryThrottle: ThrottleKv = {
  async get(key: string): Promise<unknown> {
    return throttleStore.get(key);
  },
  async put(key: string, value: unknown): Promise<void> {
    if (throttleStore.size >= THROTTLE_MAX_KEYS && !throttleStore.has(key)) {
      const oldest = throttleStore.keys().next().value;
      if (oldest !== undefined) throttleStore.delete(oldest);
    }
    throttleStore.set(key, typeof value === "number" ? value : Date.now());
  },
};

/**
 * The one entry point callers want: read the destination straight off the
 * worker env, throttle, and fire. Returns immediately (fire-and-forget) and
 * never throws, so it is always safe to `void` from a hot path.
 *
 *   void fireAlert(env, { kind: "run", error, instanceId });
 */
export function fireAlert(env: object, event: Omit<FailureEvent, "ts">, kv?: ThrottleKv): void {
  try {
    const dest = destFromEnv(env as Record<string, string | undefined>);
    if (!dest) return;
    const full: FailureEvent = { ts: new Date().toISOString(), ...event };
    const key = throttleKey(full);
    if (!kv) {
      // Default memory kv: reserve the window SYNCHRONOUSLY so bursts in the
      // same tick collapse to one alert (async get/put would race).
      if (!reserveMemory(key, ALERT_THROTTLE_MS)) return;
    }
    void (async () => {
      if (kv && !(await shouldEmit(key, ALERT_THROTTLE_MS, kv))) return;
      await emitFailure(dest, full);
    })().catch((err) => {
      console.warn("alert.emit.failed", err instanceof Error ? err.message : String(err));
    });
  } catch (err) {
    console.warn("alert.emit.failed", err instanceof Error ? err.message : String(err));
  }
}

/** Synchronous in-memory reserve used by fireAlert's default path. */
function reserveMemory(key: string, windowMs: number, now: number = Date.now()): boolean {
  const last = throttleStore.get(key);
  if (last !== undefined && now - last < windowMs) return false;
  if (throttleStore.size >= THROTTLE_MAX_KEYS && !throttleStore.has(key)) {
    const oldest = throttleStore.keys().next().value;
    if (oldest !== undefined) throttleStore.delete(oldest);
  }
  throttleStore.set(key, now);
  return true;
}
