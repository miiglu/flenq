import { afterEach, describe, expect, it, vi } from "vitest";
import { TokenBucketRateLimiter, createTelegramRateLimiter } from "@flenq/connectors";
import { handleTelegramOut, telegramChatIdOf } from "../src/outbound";
import { makeBatch, makeEnv, sendEnvelope } from "./helpers";

function botApi() {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal("fetch", vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = typeof input === "string" ? input : String(input);
    calls.push({ url, init });
    if (url.endsWith("/sendMessage") || url.includes("/send")) {
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1, date: 1, chat: { id: 42, type: "private" } } }));
    }
    return new Response(JSON.stringify({ ok: false, error_code: 400, description: "unexpected" }), { status: 400 });
  }));
  return calls;
}

const WITH_TOKEN = { resolve: vi.fn(async () => ({ connectionId: "c1", instanceId: "inst-1", botToken: "123:ABC" })) };

describe("telegramChatIdOf", () => {
  it("parses the channel-scoped session id back to a chat id", () => {
    expect(telegramChatIdOf("tg:42")).toBe("42");
    expect(telegramChatIdOf("tg:-100123456789")).toBe("-100123456789");
    expect(telegramChatIdOf("nope")).toBeNull();
    expect(telegramChatIdOf("tg:")).toBeNull();
  });
});

describe("handleTelegramOut (TG_OUT consumer)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends a text message to the resolved chat id", async () => {
    const calls = botApi();
    const env = makeEnv();
    const { batch } = makeBatch("flenq-connector-telegram-out", [sendEnvelope()]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.telegram.org/bot123:ABC/sendMessage");
    const body = JSON.parse(calls[0]?.init?.body as string);
    expect(body.chat_id).toBe("42");
    expect(body.text).toBe("reply");
  });

  it("waits inside the consumer when the token bucket blocks (same-chat burst)", async () => {
    const calls = botApi();
    let now = 0;
    const sleep = vi.fn(async (ms: number) => {
      now += ms; // the bucket's clock advances with the sleep
    });
    const env = makeEnv();
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [
      sendEnvelope({ request: { chat: { connectionId: "c1", sessionId: "tg:42" }, message: { text: "first" } } }),
      sendEnvelope({ request: { chat: { connectionId: "c1", sessionId: "tg:42" }, message: { text: "second" } } }),
    ]);
    await handleTelegramOut(batch, env, {
      resolver: WITH_TOKEN,
      limiter: createTelegramRateLimiter(() => now),
      sleep,
    });
    expect(messages[0]?.retry).not.toHaveBeenCalled();
    expect(messages[1]?.retry).not.toHaveBeenCalled();
    expect(sleep).toHaveBeenCalledExactlyOnceWith(1000); // one 1s reset for the second message
    expect(calls).toHaveLength(2); // both messages eventually reach Telegram
  });

  it("defers to queue retry when the bucket window exceeds the wait budget", async () => {
    const calls = botApi();
    const env = makeEnv();
    const blocked = { global: new TokenBucketRateLimiter(0, 0, () => 0), perChat: new TokenBucketRateLimiter(1, 1, () => 0) };
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [sendEnvelope()]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: blocked });
    expect(messages[0]?.retry).toHaveBeenCalledOnce();
    expect(calls).toHaveLength(0); // never touched Telegram
  });

  it("retries on 429 flood control with retry_after", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response(JSON.stringify({ ok: false, error_code: 429, description: "Too Many Requests", parameters: { retry_after: 60 } }), { status: 429 })));
    const env = makeEnv();
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [sendEnvelope()]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });
    expect(messages[0]?.retry).toHaveBeenCalledOnce();
  });

  it("retries on permanent 400/403 so the queue moves them toward the DLQ", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response(JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: chat not found" }), { status: 400 })));
    const env = makeEnv();
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [sendEnvelope()]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });
    expect(messages[0]?.retry).toHaveBeenCalledOnce();
  });

  it("drops (acks) a send with no bot token — nothing to send", async () => {
    const calls = botApi();
    const env = makeEnv();
    const noToken = { resolve: vi.fn(async () => ({ connectionId: "c1", instanceId: "inst-1" })) };
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [sendEnvelope()]);
    await handleTelegramOut(batch, env, { resolver: noToken, limiter: createTelegramRateLimiter(() => 0) });
    expect(messages[0]?.retry).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it("drops malformed envelopes", async () => {
    const calls = botApi();
    const env = makeEnv();
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [{ junk: true }]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN });
    expect(messages[0]?.retry).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it("uploads an R2-hosted image via sendPhoto", async () => {
    const calls = botApi();
    const env = makeEnv({
      ROOT_STORAGE: {
        put: vi.fn(),
        get: vi.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(4), httpMetadata: { contentType: "image/jpeg" } })),
      },
    });
    const body = sendEnvelope({
      request: {
        chat: { connectionId: "c1", sessionId: "tg:42" },
        message: { text: "caption", media: [{ kind: "image", url: "/media/telegram/c1/u1.jpg", key: "telegram/c1/u1.jpg", contentType: "image/jpeg", name: "u1.jpg" }] },
      },
    });
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [body]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });
    expect(messages[0]?.retry).not.toHaveBeenCalled();
    const mediaCall = calls.find((c) => c.url.endsWith("/sendPhoto"));
    expect(mediaCall).toBeDefined();
    expect(mediaCall?.init?.method).toBe("POST");
  });

  it("uploads R2-hosted voice via sendVoice", async () => {
    const calls = botApi();
    const env = makeEnv({
      ROOT_STORAGE: {
        put: vi.fn(),
        get: vi.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(4), httpMetadata: { contentType: "audio/ogg" } })),
      },
    });
    const body = sendEnvelope({
      request: {
        chat: { connectionId: "c1", sessionId: "tg:42" },
        message: { media: [{ kind: "voice", url: "/media/telegram/c1/v1.ogg", key: "telegram/c1/v1.ogg", contentType: "audio/ogg", name: "v1.ogg" }] },
      },
    });
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [body]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });
    expect(messages[0]?.retry).not.toHaveBeenCalled();
    expect(calls.some((c) => c.url.endsWith("/sendVoice"))).toBe(true);
  });

  it("fetches external-url media and sends it as a document", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = typeof input === "string" ? input : String(input);
      calls.push({ url, init });
      if (url.startsWith("https://example.com/")) {
        return new Response(new ArrayBuffer(4), { status: 200, headers: { "content-type": "application/pdf" } });
      }
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1, date: 1, chat: { id: 42, type: "private" } } }));
    }));
    const env = makeEnv(); // R2 get returns null — external URL is the only route
    const body = sendEnvelope({
      request: {
        chat: { connectionId: "c1", sessionId: "tg:42" },
        message: { media: [{ kind: "file", url: "https://example.com/file.pdf", name: "f.pdf" }] },
      },
    });
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [body]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });
    expect(messages[0]?.retry).not.toHaveBeenCalled();
    expect(calls.some((c) => c.url === "https://example.com/file.pdf")).toBe(true);
    expect(calls.some((c) => c.url.endsWith("/sendDocument"))).toBe(true);
  });

  it("drops sends with an invalid session id", async () => {
    const calls = botApi();
    const env = makeEnv();
    const body = sendEnvelope({ request: { chat: { connectionId: "c1", sessionId: "plain-not-a-chat" }, message: { text: "hi" } } } as never);
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [body]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN });
    expect(messages[0]?.retry).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });
});