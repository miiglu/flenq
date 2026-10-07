import { afterEach, describe, expect, it, vi } from "vitest";
import { TokenBucketRateLimiter, createTelegramRateLimiter } from "@flenq/connectors";
import { handleTelegramOut, outboundCallCost, telegramChatIdOf } from "../src/outbound";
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

  it("accepts a public @username session (Tier 2 channel posts)", () => {
    expect(telegramChatIdOf("tg:@mychannel")).toBe("@mychannel");
    expect(telegramChatIdOf("tg:@my_channel1")).toBe("@my_channel1");
    expect(telegramChatIdOf("tg:@")).toBeNull();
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

  it("fires a platform alert to ALERT_WEBHOOK_URL when a send fails outright", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("api.telegram.org")) throw new Error("network down");
      return new Response("ok");
    }));
    const env = makeEnv({ ALERT_WEBHOOK_URL: "https://hooks.example/alerts" });
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [sendEnvelope()]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });
    expect(messages[0]?.retry).toHaveBeenCalledOnce();
    // fireAlert is fire-and-forget — let its promise settle.
    await new Promise((r) => setTimeout(r, 20));
    expect(urls).toContain("https://hooks.example/alerts");
  });

  it("stays silent without an alert destination configured", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("api.telegram.org")) throw new Error("network down");
      return new Response("ok");
    }));
    const env = makeEnv();
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [sendEnvelope()]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });
    expect(messages[0]?.retry).toHaveBeenCalledOnce();
    await new Promise((r) => setTimeout(r, 20));
    expect(urls).toHaveLength(1); // only the failed Telegram call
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

describe("handleTelegramOut Tier 1 (keyboard / typing / native media / edit / delete)", () => {
  afterEach(() => vi.unstubAllGlobals());

  // Records every outbound call; returns ok for all Telegram API methods and
  // bytes for external media URLs (so native uploads can be exercised).
  function tier1Api() {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = typeof input === "string" ? input : String(input);
      calls.push({ url, init });
      if (url.startsWith("https://example.com/")) {
        return new Response(new ArrayBuffer(4), { status: 200, headers: { "content-type": "video/mp4" } });
      }
      if (url.includes("api.telegram.org")) {
        return new Response(JSON.stringify({ ok: true, result: { message_id: 1, date: 1, chat: { id: 42, type: "private" } } }));
      }
      return new Response(JSON.stringify({ ok: false, error_code: 400, description: "unexpected" }), { status: 400 });
    }));
    return calls;
  }

  const env = makeEnv();
  it("passes an inline keyboard through as reply_markup", async () => {
    const calls = tier1Api();
    const body = sendEnvelope({
      request: {
        chat: { connectionId: "c1", sessionId: "tg:42" },
        message: {
          text: "Pick one",
          keyboard: { inline: true, rows: [[{ text: "Yes", callback_data: "yes" }]] },
        },
      },
    });
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [body]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });
    expect(messages[0]?.retry).not.toHaveBeenCalled();
    const send = calls.find((c) => c.url.endsWith("/sendMessage"));
    const parsed = JSON.parse(send?.init?.body as string);
    expect(parsed.reply_markup).toEqual({ inline_keyboard: [[{ text: "Yes", callback_data: "yes" }]] });
  });

  it("sends the typing indicator before the message", async () => {
    const calls = tier1Api();
    const body = sendEnvelope({
      request: {
        chat: { connectionId: "c1", sessionId: "tg:42" },
        message: { text: "hang on", action: { type: "typing" } },
      },
    });
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [body]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });
    expect(messages[0]?.retry).not.toHaveBeenCalled();
    const action = calls.find((c) => c.url.endsWith("/sendChatAction"));
    expect(action).toBeDefined();
    const parsed = JSON.parse(action?.init?.body as string);
    expect(parsed).toMatchObject({ chat_id: "42", action: "typing" });
    expect(calls.findIndex((c) => c.url.endsWith("/sendChatAction"))).toBeLessThan(
      calls.findIndex((c) => c.url.endsWith("/sendMessage")),
    );
  });

  it("routes kind=video to the native sendVideo method", async () => {
    const calls = tier1Api();
    const body = sendEnvelope({
      request: {
        chat: { connectionId: "c1", sessionId: "tg:42" },
        message: { media: [{ kind: "video", url: "https://example.com/v.mp4", name: "v.mp4", contentType: "video/mp4" }] },
      },
    });
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [body]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });
    expect(messages[0]?.retry).not.toHaveBeenCalled();
    expect(calls.some((c) => c.url.endsWith("/sendVideo"))).toBe(true);
    expect(calls.some((c) => c.url.endsWith("/sendDocument"))).toBe(false);
  });

  it("routes kind=sticker to sendSticker", async () => {
    const calls = tier1Api();
    const body = sendEnvelope({
      request: {
        chat: { connectionId: "c1", sessionId: "tg:42" },
        message: { media: [{ kind: "sticker", url: "https://example.com/s.webp", name: "s.webp", contentType: "image/webp" }] },
      },
    });
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [body]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });
    expect(messages[0]?.retry).not.toHaveBeenCalled();
    expect(calls.some((c) => c.url.endsWith("/sendSticker"))).toBe(true);
  });

  it("edits an existing message's text via editMessageText", async () => {
    const calls = tier1Api();
    const body = sendEnvelope({
      request: {
        chat: { connectionId: "c1", sessionId: "tg:42" },
        message: { text: "Confirmed ✓", edit: { messageId: 7 } },
      },
    });
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [body]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });
    expect(messages[0]?.retry).not.toHaveBeenCalled();
    const edit = calls.find((c) => c.url.endsWith("/editMessageText"));
    expect(edit).toBeDefined();
    const parsed = JSON.parse(edit?.init?.body as string);
    expect(parsed).toMatchObject({ chat_id: "42", message_id: 7, text: "Confirmed ✓" });
  });

  it("deletes an existing message via deleteMessage", async () => {
    const calls = tier1Api();
    const body = sendEnvelope({
      request: {
        chat: { connectionId: "c1", sessionId: "tg:42" },
        message: { delete: true, edit: { messageId: 7 } },
      },
    });
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [body]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });
    expect(messages[0]?.retry).not.toHaveBeenCalled();
    const del = calls.find((c) => c.url.endsWith("/deleteMessage"));
    expect(del).toBeDefined();
    const parsed = JSON.parse(del?.init?.body as string);
    expect(parsed).toMatchObject({ chat_id: "42", message_id: 7 });
  });

  it("replaces media on an edit via editMessageMedia", async () => {
    const calls = tier1Api();
    const body = sendEnvelope({
      request: {
        chat: { connectionId: "c1", sessionId: "tg:42" },
        message: {
          edit: { messageId: 7, replaceMedia: { kind: "video", url: "https://example.com/update.mp4", name: "update.mp4", contentType: "video/mp4" } },
        },
      },
    });
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [body]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });
    expect(messages[0]?.retry).not.toHaveBeenCalled();
    expect(calls.some((c) => c.url.endsWith("/editMessageMedia"))).toBe(true);
  });

  it("edits with a fresh keyboard attached (reply markup on the edited message)", async () => {
    const calls = tier1Api();
    const body = sendEnvelope({
      request: {
        chat: { connectionId: "c1", sessionId: "tg:42" },
        message: {
          text: "Choice locked in",
          keyboard: { inline: true, rows: [[{ text: "No, cancel", callback_data: "cancel" }]] },
          edit: { messageId: 7 },
        },
      },
    });
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [body]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });
    expect(messages[0]?.retry).not.toHaveBeenCalled();
    const edit = calls.find((c) => c.url.endsWith("/editMessageText"));
    const parsed = JSON.parse(edit?.init?.body as string);
    expect(parsed.reply_markup).toEqual({ inline_keyboard: [[{ text: "No, cancel", callback_data: "cancel" }]] });
  });

  it("strips a consumed message's buttons with an empty inline keyboard on edit", async () => {
    const calls = tier1Api();
    const body = sendEnvelope({
      request: {
        chat: { connectionId: "c1", sessionId: "tg:42" },
        message: {
          text: "✓ Booked — see you Tue 9 AM",
          keyboard: { inline: true, rows: [] },
          edit: { messageId: 7 },
        },
      },
    });
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [body]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });
    expect(messages[0]?.retry).not.toHaveBeenCalled();
    const edit = calls.find((c) => c.url.endsWith("/editMessageText"));
    expect(edit).toBeDefined();
    const parsed = JSON.parse(edit?.init?.body as string);
    expect(parsed).toMatchObject({ chat_id: "42", message_id: 7, text: "✓ Booked — see you Tue 9 AM" });
    expect(parsed.reply_markup).toEqual({ inline_keyboard: [] });
  });
});

describe("handleTelegramOut production (receipts + cost-aware gating)", () => {
  afterEach(() => vi.unstubAllGlobals());

  function prodApi() {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = typeof input === "string" ? input : String(input);
      calls.push({ url, init });
      if (url.startsWith("https://example.com/")) {
        return new Response(new ArrayBuffer(4), { status: 200, headers: { "content-type": "image/png" } });
      }
      if (url.includes("api.telegram.org")) {
        return new Response(JSON.stringify({ ok: true, result: { message_id: 1, date: 1, chat: { id: 42, type: "private" } } }));
      }
      return new Response(JSON.stringify({ ok: false, error_code: 400, description: "unexpected" }), { status: 400 });
    }));
    return calls;
  }

  it("receipts a delivery under the engine's correlationId (outbox/<id>)", async () => {
    prodApi();
    const env = makeEnv();
    const body = sendEnvelope({
      request: {
        chat: { connectionId: "c1", sessionId: "tg:42" },
        message: { text: "reply" },
        correlationId: "uuid-send-1",
      },
    });
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [body]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });
    expect(messages[0]?.retry).not.toHaveBeenCalled();
    expect(env.ROOT_STORAGE.put).toHaveBeenCalledOnce();
    const [key, value, meta] = (env.ROOT_STORAGE.put as ReturnType<typeof vi.fn>).mock.calls[0] as [unknown, unknown, unknown];
    expect(key).toBe("outbox/uuid-send-1");
    expect((meta as { httpMetadata: { contentType: string } }).httpMetadata.contentType).toBe("application/json");
    const receipt = JSON.parse(value as string);
    expect(receipt).toMatchObject({ correlationId: "uuid-send-1", telegramMessageId: 1, chatId: "42", connectionId: "c1", outcome: "sent" });
    expect(typeof receipt.expiresAt).toBe("string");
  });

  it("receipts an edit's target id so the edited message stays editable", async () => {
    prodApi();
    const env = makeEnv();
    const body = sendEnvelope({
      request: {
        chat: { connectionId: "c1", sessionId: "tg:42" },
        message: { text: "Confirmed ✓", edit: { messageId: 7 } },
        correlationId: "uuid-edit-2",
      },
    });
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [body]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });
    expect(messages[0]?.retry).not.toHaveBeenCalled();
    const [key, value] = (env.ROOT_STORAGE.put as ReturnType<typeof vi.fn>).mock.calls[0] as [unknown, unknown];
    expect(key).toBe("outbox/uuid-edit-2");
    expect(JSON.parse(value as string).telegramMessageId).toBe(7);
  });

  it("clears the receipt when the receipted message is deleted", async () => {
    prodApi();
    const env = makeEnv();
    const body = sendEnvelope({
      request: {
        chat: { connectionId: "c1", sessionId: "tg:42" },
        message: { delete: true, edit: { messageId: 7 } },
        correlationId: "uuid-del-3",
      },
    });
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [body]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });
    expect(messages[0]?.retry).not.toHaveBeenCalled();
    expect(env.ROOT_STORAGE.delete).toHaveBeenCalledExactlyOnceWith("outbox/uuid-del-3");
    expect(env.ROOT_STORAGE.put).not.toHaveBeenCalled();
  });

  it("receipts a failed send never happens (no receipt write on error)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response(JSON.stringify({ ok: false, error_code: 400, description: "Bad Request" }), { status: 400 })));
    const env = makeEnv();
    const body = sendEnvelope({
      request: {
        chat: { connectionId: "c1", sessionId: "tg:42" },
        message: { text: "boom" },
        correlationId: "uuid-boom-4",
      },
    });
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [body]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });
    expect(messages[0]?.retry).toHaveBeenCalled();
    expect(env.ROOT_STORAGE.put).not.toHaveBeenCalled();
  });

  it("reserves global tokens for every API call a capsule fans out to", async () => {
    const calls = prodApi();
    let now = 0;
    const sleep = vi.fn(async (ms: number) => {
      now += ms;
    });
    const env = makeEnv();
    // Global budget of 3 tokens (matches ~30/s at a 10x smaller scale).
    const tightGlobal = {
      global: new TokenBucketRateLimiter(3, 3, () => now),
      perChat: new TokenBucketRateLimiter(1, 1, () => now),
    };
    // First envelope: 1 call. Second: typing + 2 media = 3 calls (needs 3 free
    // global tokens — 2 remain after the first, so it waits 1s, not 6× 429s).
    const { batch, messages } = makeBatch("flenq-connector-telegram-out", [
      sendEnvelope({
        request: { chat: { connectionId: "c1", sessionId: "tg:42" }, message: { text: "first" } },
        correlationId: "uuid-a",
      }),
      sendEnvelope({
        request: {
          chat: { connectionId: "c1", sessionId: "tg:42" },
          message: {
            media: [
              { kind: "image", url: "https://example.com/a.png", name: "a.png" },
              { kind: "image", url: "https://example.com/b.png", name: "b.png" },
            ],
            action: { type: "typing" },
          },
        },
        correlationId: "uuid-b",
      }),
    ]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: tightGlobal, sleep });
    expect(messages[0]?.retry).not.toHaveBeenCalled();
    expect(messages[1]?.retry).not.toHaveBeenCalled();
    expect(sleep).toHaveBeenCalledExactlyOnceWith(1000); // 1s for 1 missing token
    const apiCalls = calls.filter((c) => c.url.includes("api.telegram.org"));
    expect(apiCalls).toHaveLength(4); // 1 text + typing + 2 media
  });
});
describe("handleTelegramOut Tier 2 (poll / structured / album / pin / forward)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("dispatches a poll payload to sendPoll", async () => {
    const calls = botApi();
    const env = makeEnv();
    const { batch } = makeBatch("flenq-connector-telegram-out", [
      sendEnvelope({
        request: {
          chat: { connectionId: "c1", sessionId: "tg:42" },
          message: { text: "", poll: { question: "Lunch?", options: ["Pizza", "Sushi"], isAnonymous: false } },
        },
      }),
    ]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.telegram.org/bot123:ABC/sendPoll");
    const body = JSON.parse(calls[0]?.init?.body as string);
    expect(body).toMatchObject({ chat_id: "42", question: "Lunch?", options: ["Pizza", "Sushi"], is_anonymous: false });
  });

  it("dispatches contact / location / venue payloads to their methods", async () => {
    const calls = botApi();
    const env = makeEnv();
    const { batch } = makeBatch("flenq-connector-telegram-out", [
      sendEnvelope({
        request: {
          chat: { connectionId: "c1", sessionId: "tg:42" },
          message: { text: "", contact: { phoneNumber: "+1555", firstName: "Ada" } },
        },
      }),
      sendEnvelope({
        request: {
          chat: { connectionId: "c1", sessionId: "tg:42" },
          message: { text: "", location: { latitude: 51.5, longitude: -0.12 } },
        },
      }),
      sendEnvelope({
        request: {
          chat: { connectionId: "c1", sessionId: "tg:42" },
          message: {
            text: "",
            venue: { latitude: 51.5, longitude: -0.12, title: "Palace", address: "Westminster" },
          },
        },
      }),
    ]);
    let now = 0;
    const sleep = vi.fn(async (ms: number) => {
      now += ms;
    });
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => now), sleep });

    expect(calls.map((c) => c.url.split("/").pop())).toEqual(["sendContact", "sendLocation", "sendVenue"]);
    expect(JSON.parse(calls[0]?.init?.body as string)).toMatchObject({ chat_id: "42", phone_number: "+1555" });
    expect(JSON.parse(calls[1]?.init?.body as string)).toMatchObject({ latitude: 51.5, longitude: -0.12 });
    expect(JSON.parse(calls[2]?.init?.body as string)).toMatchObject({ title: "Palace", address: "Westminster" });
  });

  it("pins the delivered message and forwards it onward", async () => {
    const calls = botApi();
    const env = makeEnv();
    const { batch } = makeBatch("flenq-connector-telegram-out", [
      sendEnvelope({
        request: {
          chat: { connectionId: "c1", sessionId: "tg:42" },
          message: { text: "pinned", pin: true, forwardTo: "@archive" },
        },
      }),
    ]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });

    expect(calls.map((c) => c.url.split("/").pop())).toEqual(["sendMessage", "pinChatMessage", "forwardMessage"]);
    expect(JSON.parse(calls[1]?.init?.body as string)).toEqual({ chat_id: "42", message_id: 1 });
    expect(JSON.parse(calls[2]?.init?.body as string)).toEqual({ chat_id: "@archive", from_chat_id: "42", message_id: 1 });
  });

  it("replies to a prior message via reply_parameters", async () => {
    const calls = botApi();
    const env = makeEnv();
    const { batch } = makeBatch("flenq-connector-telegram-out", [
      sendEnvelope({ request: { chat: { connectionId: "c1", sessionId: "tg:42" }, message: { text: "hi", replyTo: 55 } } }),
    ]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });

    const body = JSON.parse(calls[0]?.init?.body as string);
    expect(body.reply_parameters).toEqual({ message_id: 55 });
  });

  it("delivers media[] as ONE album when mediaGroup is set", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown, init?: RequestInit) => {
        const url = typeof input === "string" ? input : String(input);
        calls.push({ url, init });
        if (url.startsWith("https://api.telegram.org")) {
          return new Response(
            JSON.stringify({ ok: true, result: [{ message_id: 1, date: 1, chat: { id: 42, type: "private" } }] }),
          );
        }
        return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/png" } });
      }),
    );
    const env = makeEnv();
    const { batch } = makeBatch("flenq-connector-telegram-out", [
      sendEnvelope({
        request: {
          chat: { connectionId: "c1", sessionId: "tg:42" },
          message: {
            text: "Album caption",
            mediaGroup: true,
            media: [
              { url: "https://cdn.example/a.png", kind: "image" },
              { url: "https://cdn.example/b.png", kind: "image" },
            ],
          },
        },
      }),
    ]);
    await handleTelegramOut(batch, env, { resolver: WITH_TOKEN, limiter: createTelegramRateLimiter(() => 0) });

    const apiCalls = calls.filter((c) => c.url.startsWith("https://api.telegram.org"));
    expect(apiCalls.map((c) => c.url.split("/").pop())).toEqual(["sendMediaGroup"]);
    const form = apiCalls[0]?.init?.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    const media = JSON.parse(form.get("media") as string);
    expect(media).toHaveLength(2);
    expect(media[0]).toMatchObject({ type: "photo", caption: "Album caption" });
    expect(media[1].caption).toBeUndefined();
  });

  it("outboundCallCost reserves one call per structured kind and per pin/forward", () => {
    type Msg = Parameters<typeof outboundCallCost>[0];
    const poll = { question: "Q", options: ["a", "b"] };
    expect(outboundCallCost({ text: "hi" } as Msg, 0)).toBe(1);
    expect(outboundCallCost({ text: "", poll } as Msg, 0)).toBe(1);
    expect(outboundCallCost({ text: "", contact: { phoneNumber: "+1", firstName: "A" } } as Msg, 0)).toBe(1);
    expect(outboundCallCost({ text: "", mediaGroup: true, media: [] } as Msg, 3)).toBe(1);
    expect(outboundCallCost({ text: "hi", pin: true } as Msg, 0)).toBe(2);
    expect(outboundCallCost({ text: "hi", forwardTo: "@a" } as Msg, 0)).toBe(2);
    expect(outboundCallCost({ text: "", poll, pin: true, forwardTo: "@a" } as Msg, 0)).toBe(3);
    expect(outboundCallCost({ text: "" } as Msg, 0)).toBe(0);
    expect(outboundCallCost({ text: "hi" } as Msg, 2)).toBe(2); // fan-out: one call per item
  });
});
