import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearConnectionCache } from "../src/connection";
import { handleFetch, handleQueue } from "../src/handlers";
import { enqueue, makeBatch, makeEnv, ORIGIN_DEV, sendBody, sendEnvelope, textUpdate } from "./helpers";

function provisioned(extra: Record<string, unknown> = {}): { fetch: ReturnType<typeof vi.fn> } {
  return { fetch: vi.fn().mockResolvedValue(new Response(JSON.stringify({ connectionId: "c1", instanceId: "inst-1", botToken: "123:ABC", webhookSecret: "sec_1", ...extra }), { status: 200 })) };
}

describe("handleFetch routes", () => {
  beforeEach(() => clearConnectionCache());
  afterEach(() => {
    clearConnectionCache();
    vi.unstubAllGlobals();
  });

  it("serves health", async () => {
    const res = await handleFetch(new Request(`${ORIGIN_DEV}/health`), makeEnv());
    expect(res.status).toBe(200);
    expect((await res.json()).service).toBe("flenq-connector-telegram");
  });

  it("requires the webhook secret echo (401 on mismatch, 403 when unprovisioned)", async () => {
    const env = makeEnv({ API: provisioned() as never });
    let res = await handleFetch(new Request(`${ORIGIN_DEV}/webhooks/c1`, {
      method: "POST",
      headers: { "x-telegram-bot-api-secret-token": "wrong" },
      body: JSON.stringify(textUpdate()),
    }), env);
    expect(res.status).toBe(401);

    const missing = makeEnv({ API: { fetch: vi.fn().mockResolvedValue(new Response("{}", { status: 404 })) } });
    clearConnectionCache(); // different connection universe — don't reuse the c1 cache
    res = await handleFetch(new Request(`${ORIGIN_DEV}/webhooks/cX`, {
      method: "POST",
      headers: { "x-telegram-bot-api-secret-token": "sec_1" },
      body: JSON.stringify(textUpdate()),
    }), missing);
    expect(res.status).toBe(403);
  });

  it("acks valid webhook pushes fast and enqueues onto TG_IN", async () => {
    const env = makeEnv({ API: provisioned() as never });
    const res = await handleFetch(new Request(`${ORIGIN_DEV}/webhooks/c1`, {
      method: "POST",
      headers: { "x-telegram-bot-api-secret-token": "sec_1" },
      body: JSON.stringify(textUpdate()),
    }), env);
    expect(res.status).toBe(200);
    expect(env.TG_IN.send).toHaveBeenCalledOnce();
    const [q] = (env.TG_IN.send as ReturnType<typeof vi.fn>).mock.calls[0] as [unknown];
    expect((q as Record<string, unknown>).connectionId).toBe("c1");
    expect(((q as Record<string, unknown>).update as Record<string, unknown>).update_id).toBe(777);
  });

  it("rejects unparseable webhook bodies", async () => {
    const env = makeEnv({ API: provisioned() as never });
    const res = await handleFetch(new Request(`${ORIGIN_DEV}/webhooks/c1`, {
      method: "POST",
      headers: { "x-telegram-bot-api-secret-token": "sec_1" },
      body: "{not-json",
    }), env);
    expect(res.status).toBe(400);
    expect(env.TG_IN.send).not.toHaveBeenCalled();
  });

  it("token-gates /send, validates the body, and enqueues onto TG_OUT", async () => {
    const env = makeEnv();
    let res = await handleFetch(new Request(`${ORIGIN_DEV}/send`, { method: "POST", body: JSON.stringify(sendBody()) }), env);
    expect(res.status).toBe(403);

    res = await handleFetch(new Request(`${ORIGIN_DEV}/send`, {
      method: "POST",
      headers: { "x-flenq-internal-token": "dev-flenq-internal-token" },
      body: JSON.stringify({ chat: {} }),
    }), env);
    expect(res.status).toBe(400);

    res = await handleFetch(new Request(`${ORIGIN_DEV}/send`, {
      method: "POST",
      headers: { "x-flenq-internal-token": "dev-flenq-internal-token" },
      body: JSON.stringify({ chat: { connectionId: "c1", sessionId: "tg:42" }, message: { text: "ping" } }),
    }), env);
    expect(res.status).toBe(202);
    const [q] = (env.TG_OUT.send as ReturnType<typeof vi.fn>).mock.calls[0] as [unknown];
    expect((q as Record<string, unknown>).attempt).toBe(0);
    expect(((q as Record<string, unknown>).request as Record<string, unknown>).message).toMatchObject({ text: "ping" });
  });

  it("GET /messages/:correlationId resolves a stored receipt (token-gated)", async () => {
    const receipt = {
      correlationId: "uuid-1",
      telegramMessageId: 7,
      chatId: "42",
      connectionId: "c1",
      outcome: "sent",
      sentAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    const env = makeEnv({
      ROOT_STORAGE: {
        put: vi.fn(),
        get: vi.fn(async () => ({ text: async () => JSON.stringify(receipt) })),
        delete: vi.fn(),
      },
    });
    let res = await handleFetch(new Request(`${ORIGIN_DEV}/messages/uuid-1`, { method: "GET" }), env);
    expect(res.status).toBe(403);

    res = await handleFetch(new Request(`${ORIGIN_DEV}/messages/uuid-1`, {
      method: "GET",
      headers: { "x-flenq-internal-token": "dev-flenq-internal-token" },
    }), env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; receipt: { telegramMessageId: number } };
    expect(body.ok).toBe(true);
    expect(body.receipt.telegramMessageId).toBe(7);
    expect(env.ROOT_STORAGE.get).toHaveBeenCalledExactlyOnceWith("outbox/uuid-1");
  });

  it("GET /messages/:correlationId 404s when no receipt exists", async () => {
    const env = makeEnv(); // ROOT_STORAGE.get returns null by default
    const res = await handleFetch(new Request(`${ORIGIN_DEV}/messages/never-sent`, {
      method: "GET",
      headers: { "x-flenq-internal-token": "dev-flenq-internal-token" },
    }), env);
    expect(res.status).toBe(404);
    expect((await res.json())).toMatchObject({ ok: false });
  });

  it("/test enqueues a probe message through the egress path", async () => {
    const env = makeEnv();
    const res = await handleFetch(new Request(`${ORIGIN_DEV}/test`, {
      method: "POST",
      headers: { "x-flenq-internal-token": "dev-flenq-internal-token" },
      body: JSON.stringify({ connectionId: "c1", chat: { sessionId: "tg:42" } }),
    }), env);
    expect(res.status).toBe(202);
    expect(env.TG_OUT.send).toHaveBeenCalledOnce();
  });

  it("/install-webhook calls setWebhook with the webhook origin + secret", async () => {
    const env = makeEnv({ API: provisioned() as never });
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
      const url = typeof input === "string" ? input : String(input);
      if (url.endsWith("/setWebhook")) return new Response(JSON.stringify({ ok: true, result: true }));
      if (url.endsWith("/getWebhookInfo")) return new Response(JSON.stringify({ ok: true, result: { url: "x", has_custom_certificate: false, pending_update_count: 0 } }));
      return new Response("{}", { status: 404 });
    }));
    const res = await handleFetch(new Request(`${ORIGIN_DEV}/install-webhook`, {
      method: "POST",
      headers: { "x-flenq-internal-token": "dev-flenq-internal-token" },
      body: JSON.stringify({ connectionId: "c1" }),
    }), env);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect((body as Record<string, unknown>).ok).toBe(true);
    expect((body as Record<string, unknown>).url).toBe(`${ORIGIN_DEV}/webhooks/c1`);
  });

  it("/install-webhook rejects an invalid secret_token charset", async () => {
    const env = makeEnv({ API: provisioned() as never });
    const res = await handleFetch(new Request(`${ORIGIN_DEV}/install-webhook`, {
      method: "POST",
      headers: { "x-flenq-internal-token": "dev-flenq-internal-token" },
      body: JSON.stringify({ connectionId: "c1", secretToken: "bad token!" }),
    }), env);
    expect(res.status).toBe(400);
  });

  it("/webhook-status reports the provider's registration via getWebhookInfo", async () => {
    const env = makeEnv({ API: provisioned() as never });
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
      const url = typeof input === "string" ? input : String(input);
      if (url.endsWith("/getWebhookInfo")) {
        return new Response(JSON.stringify({ ok: true, result: { url: `${ORIGIN_DEV}/webhooks/c1`, has_custom_certificate: false, pending_update_count: 3 } }));
      }
      return new Response("{}", { status: 404 });
    }));
    const res = await handleFetch(new Request(`${ORIGIN_DEV}/webhook-status`, {
      method: "POST",
      headers: { "x-flenq-internal-token": "dev-flenq-internal-token" },
      body: JSON.stringify({ connectionId: "c1" }),
    }), env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect((body.info as { url: string }).url).toBe(`${ORIGIN_DEV}/webhooks/c1`);
    expect((body.info as { pending_update_count: number }).pending_update_count).toBe(3);
  });

  it("/webhook-status is token-gated and 404s unprovisioned connections", async () => {
    const env = makeEnv({ API: provisioned() as never });
    let res = await handleFetch(new Request(`${ORIGIN_DEV}/webhook-status`, {
      method: "POST",
      body: JSON.stringify({ connectionId: "c1" }),
    }), env);
    expect(res.status).toBe(403);

    const missing = makeEnv({ API: { fetch: vi.fn().mockResolvedValue(new Response("{}", { status: 404 })) } });
    clearConnectionCache();
    res = await handleFetch(new Request(`${ORIGIN_DEV}/webhook-status`, {
      method: "POST",
      headers: { "x-flenq-internal-token": "dev-flenq-internal-token" },
      body: JSON.stringify({ connectionId: "cX" }),
    }), missing);
    expect(res.status).toBe(404);
  });

  it("404s unknown routes", async () => {
    const res = await handleFetch(new Request(`${ORIGIN_DEV}/nope`, { method: "GET" }), makeEnv());
    expect(res.status).toBe(404);
  });
});

describe("handleQueue dispatch", () => {
  beforeEach(() => clearConnectionCache());

  it("routes TG_IN batches to the inbound consumer", async () => {
    const env = makeEnv();
    env.API.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ connectionId: "c1", instanceId: "inst-1" }), { status: 200 }));
    const { batch } = makeBatch("flenq-connector-telegram-in", [enqueue(textUpdate())]);
    await handleQueue(batch, env);
    expect(env.CHAT_QUEUE.send).toHaveBeenCalledOnce();
  });

  it("routes TG_OUT batches to the outbound consumer (drops without a token)", async () => {
    const env = makeEnv();
    env.API.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ connectionId: "c1", instanceId: "inst-1" }), { status: 200 }));
    const { batch } = makeBatch("flenq-connector-telegram-out", [sendEnvelope()]);
    await handleQueue(batch, env);
    expect(env.TG_OUT.send).not.toHaveBeenCalled(); // outbound fired, nothing re-enqueued
  });

  it("drops batches from unknown queues", async () => {
    const env = makeEnv();
    const { batch } = makeBatch("mystery-queue", [{ nope: true }]);
    await expect(handleQueue(batch, env)).resolves.toBeUndefined();
    expect(env.CHAT_QUEUE.send).not.toHaveBeenCalled();
  });
});
describe("handleQueue alert delivery", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("routes alert-queue batches to the strict consumer (deliver, no retry on success)", async () => {
    const env = makeEnv();
    env.ALERT_WEBHOOK_URL = "https://hooks.example/alerts";
    const fetchImpl = vi.fn().mockResolvedValue(new Response("ok"));
    vi.stubGlobal("fetch", fetchImpl);
    const { batch, messages } = makeBatch("flenq-connector-telegram-alerts", [
      { kind: "queue", error: "send failed (attempt 1)", ts: "t" },
    ]);
    await handleQueue(batch, env);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(messages[0]?.retry).not.toHaveBeenCalled();
  });

  it("retries on failed delivery so the message dead-letters instead of vanishing", async () => {
    const env = makeEnv();
    env.ALERT_WEBHOOK_URL = "https://hooks.example/alerts";
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = vi.fn().mockResolvedValue(new Response("err", { status: 503 }));
    vi.stubGlobal("fetch", fetchImpl);
    const { batch, messages } = makeBatch("flenq-connector-telegram-alerts", [
      { kind: "queue", error: "send failed (attempt 1)", ts: "t" },
    ]);
    await handleQueue(batch, env);
    expect(messages[0]?.retry).toHaveBeenCalledOnce();
    vi.restoreAllMocks();
  });

  it("acks (drops) alert batches when no destination is configured", async () => {
    const env = makeEnv(); // no ALERT_WEBHOOK_URL / TELEGRAM pair
    const fetchImpl = vi.fn();
    vi.stubGlobal("fetch", fetchImpl);
    const { batch, messages } = makeBatch("flenq-connector-telegram-alerts", [
      { kind: "queue", error: "x", ts: "t" },
    ]);
    await handleQueue(batch, env);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(messages[0]?.retry).not.toHaveBeenCalled();
  });
});
