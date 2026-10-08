import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ALERT_THROTTLE_MS,
  consumeAlertBatch,
  deliverFailure,
  deliveryFor,
  destFromEnv,
  emitFailure,
  fireAlert,
  shouldEmit,
  summaryText,
  throttleKey,
  type AlertDestination,
  type FailureEvent,
  type ThrottleKv,
} from "../src/index";

const baseEvent: FailureEvent = {
  kind: "run",
  error: "Node n_ag1 failed after 2 attempts: boom",
  agentId: "agent-1",
  instanceId: "flow-agent-1-tg_99",
  ownerId: "owner-1",
  turn: 3,
  node: "n_ag1",
};

function envOf(pairs: Record<string, string | undefined>): Record<string, string | undefined> {
  return pairs;
}

describe("destFromEnv", () => {
  it("returns undefined when nothing is configured", () => {
    expect(destFromEnv(envOf({}))).toBeUndefined();
    expect(destFromEnv(envOf({ ALERT_WEBHOOK_URL: "   " }))).toBeUndefined();
  });

  it("prefers the webhook url when present", () => {
    const dest = destFromEnv(
      envOf({ ALERT_WEBHOOK_URL: "https://hooks.example/x", ALERT_TELEGRAM_BOT_TOKEN: "t", ALERT_TELEGRAM_CHAT_ID: "1" }),
    );
    expect(dest).toEqual({ mode: "webhook", url: "https://hooks.example/x" });
  });

  it("requires both telegram fields", () => {
    expect(destFromEnv(envOf({ ALERT_TELEGRAM_BOT_TOKEN: "t" }))).toBeUndefined();
    expect(destFromEnv(envOf({ ALERT_TELEGRAM_CHAT_ID: "1" }))).toBeUndefined();
    expect(destFromEnv(envOf({ ALERT_TELEGRAM_BOT_TOKEN: "t", ALERT_TELEGRAM_CHAT_ID: "1" }))).toEqual({
      mode: "telegram",
      botToken: "t",
      chatId: "1",
    });
  });
});

describe("summaryText / deliveryFor", () => {
  it("builds a readable summary with kind and context", () => {
    const text = summaryText(baseEvent);
    expect(text).toContain("[flenq:run]");
    expect(text).toContain("agent=agent-1");
    expect(text).toContain("turn=3");
    expect(text).toContain("node=n_ag1");
    expect(text).toContain("boom");
  });

  it("truncates very long errors", () => {
    const text = summaryText({ ...baseEvent, error: "x".repeat(5000) });
    // Under Telegram's 4096-char message cap, but much more than the old 800.
    expect(text.length).toBeLessThan(4096);
    expect(text.length).toBeGreaterThan(1000);
    expect(text).toContain("…");
  });

  it("webhook body carries text first plus structured fields", () => {
    const { url, body } = deliveryFor({ mode: "webhook", url: "https://hooks.example/x" }, { ...baseEvent, ts: "T" });
    const parsed = JSON.parse(body);
    expect(url).toBe("https://hooks.example/x");
    expect(Object.keys(parsed)[0]).toBe("text");
    expect(parsed.kind).toBe("run");
    expect(parsed.instanceId).toBe("flow-agent-1-tg_99");
    expect(parsed.ts).toBe("T");
  });

  it("telegram body is sendMessage with chat_id and text", () => {
    const { url, body } = deliveryFor({ mode: "telegram", botToken: "TOKEN", chatId: "42" }, baseEvent);
    const parsed = JSON.parse(body);
    expect(url).toBe("https://api.telegram.org/botTOKEN/sendMessage");
    expect(parsed.chat_id).toBe("42");
    expect(parsed.text).toContain("[flenq:run]");
  });
});

describe("emitFailure", () => {
  it("does nothing without a destination", async () => {
    const fetchImpl = vi.fn();
    await emitFailure(undefined, baseEvent, fetchImpl as unknown as typeof fetch);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("posts the delivery and never throws on success", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("ok"));
    await emitFailure({ mode: "webhook", url: "https://hooks.example/x" }, baseEvent, fetchImpl as unknown as typeof fetch);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://hooks.example/x");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body).kind).toBe("run");
  });

  it("swallows fetch rejection (never throws)", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("network down"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(emitFailure({ mode: "webhook", url: "https://x" }, baseEvent, fetchImpl as unknown as typeof fetch)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("alert.delivery.failed", "network down");
    warn.mockRestore();
  });

  it("swallows a bad destination shape (never throws)", async () => {
    const fetchImpl = vi.fn();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(emitFailure({ mode: "webhook", url: "https://x" }, { kind: "run" }, fetchImpl as unknown as typeof fetch)).resolves.toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledTimes(1); // summary tolerates missing fields
    warn.mockRestore();
  });
});

describe("shouldEmit throttle", () => {
  const kvState = () => {
    const map = new Map<string, unknown>();
    return {
      map,
      kv: {
        get: async (k: string) => map.get(k),
        put: async (k: string, v: unknown) => void map.set(k, v),
      },
    };
  };

  it("emits first time, blocks inside the window, emits after it", async () => {
    const { kv } = kvState();
    const key = throttleKey(baseEvent);
    expect(await shouldEmit(key, ALERT_THROTTLE_MS, kv, 1_000)).toBe(true);
    expect(await shouldEmit(key, ALERT_THROTTLE_MS, kv, 1_000 + ALERT_THROTTLE_MS - 1)).toBe(false);
    expect(await shouldEmit(key, ALERT_THROTTLE_MS, kv, 1_000 + ALERT_THROTTLE_MS)).toBe(true);
  });

  it("fails open when the kv errors", async () => {
    const kv = {
      get: async () => {
        throw new Error("kv down");
      },
      put: async () => {},
    };
    expect(await shouldEmit("k", ALERT_THROTTLE_MS, kv)).toBe(true);
  });

  it("keys differ per instance and error", () => {
    const a = throttleKey(baseEvent);
    const b = throttleKey({ ...baseEvent, instanceId: "other" });
    const c = throttleKey({ ...baseEvent, error: "different" });
    expect(new Set([a, b, c]).size).toBe(3);
  });
});

describe("fireAlert", () => {
  const freshKv = (): ThrottleKv => {
    const map = new Map<string, unknown>();
    return {
      get: async (k) => map.get(k),
      put: async (k, v) => void map.set(k, v),
    };
  };

  it("is a silent no-op when the env has no destination", async () => {
    const fetchImpl = vi.fn();
    vi.stubGlobal("fetch", fetchImpl);
    fireAlert({}, { kind: "run", error: "boom" }, freshKv());
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchImpl).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("fires once and throttles the repeat inside the window", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("ok"));
    vi.stubGlobal("fetch", fetchImpl);
    const env = { ALERT_WEBHOOK_URL: "https://hooks.example/x" };
    // Default (memory) kv: same-tick bursts must collapse synchronously.
    fireAlert(env, { kind: "run", error: "boom", instanceId: "burst-1" });
    fireAlert(env, { kind: "run", error: "boom", instanceId: "burst-1" });
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it("never throws when fetch rejects", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("net down")));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(() => fireAlert({ ALERT_WEBHOOK_URL: "https://x" }, { kind: "run", error: "boom" }, freshKv())).not.toThrow();
    await new Promise((r) => setTimeout(r, 10));
    vi.unstubAllGlobals();
    warn.mockRestore();
  });
});

describe("delivery dedup key", () => {
  it("includes a stable dedupKey in the webhook body (same event → same key)", () => {
    const dest: AlertDestination = { mode: "webhook", url: "https://hooks.example/x" };
    const ev: FailureEvent = { kind: "cron", error: "queue write failed", instanceId: "i1", ts: "2026-01-01T00:00:00.000Z" };
    const a = JSON.parse(deliveryFor(dest, ev).body);
    const b = JSON.parse(deliveryFor(dest, { ...ev, ts: "2026-01-02T00:00:00.000Z" }).body);
    expect(a.dedupKey).toBe(throttleKey(ev));
    expect(a.dedupKey).toBe(b.dedupKey);
    expect(typeof a.dedupKey).toBe("string");
  });
});

describe("deliverFailure (strict)", () => {
  it("resolves on 2xx", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("ok"));
    await expect(
      deliverFailure({ mode: "webhook", url: "https://h.example/x" }, { kind: "run", error: "e" }, fetchImpl as never),
    ).resolves.toBeUndefined();
  });

  it("throws on non-2xx (queue consumer will retry)", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("nope", { status: 500 }));
    await expect(
      deliverFailure({ mode: "webhook", url: "https://h.example/x" }, { kind: "run", error: "e" }, fetchImpl as never),
    ).rejects.toThrow("alert delivery HTTP 500");
  });

  it("throws on network error", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("net down"));
    await expect(
      deliverFailure({ mode: "telegram", botToken: "t", chatId: "1" }, { kind: "run", error: "e" }, fetchImpl as never),
    ).rejects.toThrow("net down");
  });
});

function fakeBatch(bodies: unknown[]): { batch: MessageBatch<unknown>; retried: boolean[] } {
  const retried = bodies.map(() => false);
  const messages = bodies.map((body, i) => ({
    body,
    retry: () => {
      retried[i] = true;
    },
    ack: () => {},
  }));
  return { batch: { queue: "alerts", messages } as unknown as MessageBatch<unknown>, retried };
}

describe("consumeAlertBatch", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("delivers and does not retry on success", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("ok"));
    const { batch, retried } = fakeBatch([{ kind: "run", error: "boom", ts: "t" }]);
    await consumeAlertBatch(batch, { ALERT_WEBHOOK_URL: "https://h.example/x" }, { fetchImpl: fetchImpl as never });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(retried).toEqual([false]);
  });

  it("retries the message when delivery fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = vi.fn().mockResolvedValue(new Response("err", { status: 503 }));
    const { batch, retried } = fakeBatch([{ kind: "queue", error: "send failed", ts: "t" }]);
    await consumeAlertBatch(batch, { ALERT_WEBHOOK_URL: "https://h.example/x" }, { fetchImpl: fetchImpl as never });
    expect(retried).toEqual([true]);
    vi.restoreAllMocks();
  });

  it("acks (drops) everything when no destination is configured", async () => {
    const fetchImpl = vi.fn();
    const { batch, retried } = fakeBatch([{ kind: "run", error: "boom" }]);
    await consumeAlertBatch(batch, {}, { fetchImpl: fetchImpl as never });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(retried).toEqual([false]);
  });

  it("retries malformed payloads so they end on the DLQ, not silently dropped", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { batch, retried } = fakeBatch([null, { nope: true }]);
    await consumeAlertBatch(batch, { ALERT_WEBHOOK_URL: "https://h.example/x" });
    expect(retried).toEqual([true, true]);
    vi.restoreAllMocks();
  });
});

describe("fireAlert queue mode", () => {
  it("enqueues with dedupKey instead of fetching when ALERT_QUEUE is bound", async () => {
    const fetchImpl = vi.fn();
    vi.stubGlobal("fetch", fetchImpl);
    const sent: unknown[] = [];
    const env = {
      ALERT_WEBHOOK_URL: "https://hooks.example/alerts",
      ALERT_QUEUE: { send: async (p: unknown) => void sent.push(p) },
    };
    fireAlert(env, { kind: "cron", error: "queue write failed", instanceId: "inst-q" });
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(sent).toHaveLength(1);
    const payload = sent[0] as { kind: string; dedupKey: string; ts: string };
    expect(payload.kind).toBe("cron");
    expect(payload.dedupKey).toContain("alert:cron:inst-q:");
    expect(typeof payload.ts).toBe("string");
    vi.unstubAllGlobals();
  });

  it("falls back to a direct fetch when no queue binding exists", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("ok"));
    vi.stubGlobal("fetch", fetchImpl);
    fireAlert({ ALERT_WEBHOOK_URL: "https://hooks.example/alerts" }, { kind: "run", error: "fb", instanceId: "inst-fb" });
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});

describe("source tagging", () => {
  it("renders the source in the summary text and the webhook JSON body", () => {
    expect(summaryText({ kind: "queue", source: "telegram", error: "x" })).toBe("[flenq:telegram:queue]\nx");
    expect(summaryText({ kind: "run", error: "x" })).toBe("[flenq:run]\nx");
    const body = JSON.parse(
      deliveryFor({ mode: "webhook", url: "https://h.example" }, { kind: "cron", source: "engine", error: "x" }).body,
    );
    expect(body.source).toBe("engine");
    expect(body.text).toContain("[flenq:engine:cron]");
  });
});
