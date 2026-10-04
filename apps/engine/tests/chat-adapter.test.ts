import { describe, it, expect, vi } from "vitest";
import { chatAdapter } from "../src/adapters/chat";
import type { ChatSessionBinding } from "../src/env";

function fakeChatSession() {
  const sent: Array<{ id: unknown; text: string; media?: unknown[]; messageId: string }> = [];
  const binding = {
    idFromName: (name: string) => ({ name }),
    get: (id: unknown) => ({
      send: async (msg: { text: string; media?: unknown[]; messageId: string }) => {
        sent.push({ id, ...msg });
      },
      fetch: async () => new Response("ok"),
    }),
  } as unknown as ChatSessionBinding;
  return { binding, sent };
}

describe("chatAdapter", () => {
  it("delivers web-chat replies to the per-session ChatSession DO", async () => {
    const { binding, sent } = fakeChatSession();
    const adapter = chatAdapter({ CHAT_SESSION: binding });
    const res = await adapter.send({ channel: "web-chat", sessionId: "sess-1", text: "hi there", media: [] });
    expect(res.messageId).toBeTruthy();
    expect(sent).toHaveLength(1);
    expect(sent[0].id).toEqual({ name: "sess-1" });
    expect(sent[0].text).toBe("hi there");
    expect(sent[0].messageId).toBe(res.messageId);
  });

  it("scopes delivery by sessionId (different sessions = different DOs)", async () => {
    const { binding, sent } = fakeChatSession();
    const adapter = chatAdapter({ CHAT_SESSION: binding });
    await adapter.send({ channel: "web-chat", sessionId: "alice", text: "a" });
    await adapter.send({ channel: "web-chat", sessionId: "bob", text: "b" });
    expect(sent.map((s) => (s.id as { name: string }).name)).toEqual(["alice", "bob"]);
  });

  it("degrades to a no-op (returns messageId) when binding/sessionId missing", async () => {
    const adapter = chatAdapter({});
    const res = await adapter.send({ channel: "web-chat", sessionId: undefined, text: "x" });
    expect(res.messageId).toBeTruthy();
  });

  it("deferred channels (whatsapp/email/slack) never throw — log + return id", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const adapter = chatAdapter({});
    const res = await adapter.send({ channel: "whatsapp", sessionId: "s", text: "hello" });
    expect(res.messageId).toBeTruthy();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("telegram posts a TelegramSendRequest to the connector /send over the binding", async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: unknown }> = [];
    const fetcher = {
      fetch: async (url: string, init?: { headers?: Record<string, string>; body?: string }) => {
        calls.push({ url, headers: init?.headers as Record<string, string>, body: JSON.parse(init?.body ?? "{}") });
        return new Response(JSON.stringify({ ok: true }), { status: 202 });
      },
    } as unknown as Parameters<typeof chatAdapter>[0]["TELEGRAM_CONNECTOR"];
    const adapter = chatAdapter({ TELEGRAM_CONNECTOR: fetcher, INTERNAL_TOKEN: "tok" });
    const res = await adapter.send({
      channel: "telegram",
      connectionId: "conn_01",
      sessionId: "tg:42",
      text: "hi",
      media: [{ url: "/media/media/s/p.png", key: "media/s/p.png", contentType: "image/png", kind: "image" }],
    });
    expect(res.delivered).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://connector-telegram/send");
    expect(calls[0]!.headers["x-flenq-internal-token"]).toBe("tok");
    expect(calls[0]!.body).toMatchObject({
      chat: { connectionId: "conn_01", sessionId: "tg:42" },
      message: {
        text: "hi",
        media: [{ url: "/media/media/s/p.png", key: "media/s/p.png", contentType: "image/png", kind: "image" }],
      },
    });
  });

  it("telegram non-2xx connector response degrades to delivered:false (never throws)", async () => {
    const fetcher = {
      fetch: async () => new Response(JSON.stringify({ error: "nope" }), { status: 400 }),
    } as unknown as Parameters<typeof chatAdapter>[0]["TELEGRAM_CONNECTOR"];
    const adapter = chatAdapter({ TELEGRAM_CONNECTOR: fetcher, INTERNAL_TOKEN: "tok" });
    const res = await adapter.send({ channel: "telegram", connectionId: "c", sessionId: "tg:1", text: "x" });
    expect(res.messageId).toBeTruthy();
    expect(res.delivered).toBe(false);
    expect(res.noop).toContain("rejected");
  });

  it("telegram no-ops when the binding/connectionId/sessionId are missing", async () => {
    const boom = {
      fetch: async () => {
        throw new Error("must not fetch");
      },
    } as unknown as Parameters<typeof chatAdapter>[0]["TELEGRAM_CONNECTOR"];

    const noBinding = await chatAdapter({}).send({ channel: "telegram", connectionId: "c", sessionId: "tg:1", text: "x" });
    expect(noBinding.noop).toContain("TELEGRAM_CONNECTOR");

    const noConn = await chatAdapter({ TELEGRAM_CONNECTOR: boom }).send({ channel: "telegram", sessionId: "tg:1", text: "x" });
    expect(noConn.noop).toContain("connectionId");

    const noSession = await chatAdapter({ TELEGRAM_CONNECTOR: boom }).send({ channel: "telegram", connectionId: "c", text: "x" });
    expect(noSession.noop).toContain("sessionId");
  });

  it("telegram forwards Tier 1 keyboard/action/edit/delete on the /send body", async () => {
    const calls: Array<{ body: unknown }> = [];
    const fetcher = {
      fetch: async (_url: string, init?: { body?: string }) => {
        calls.push({ body: JSON.parse(init?.body ?? "{}") });
        return new Response(JSON.stringify({ ok: true }), { status: 202 });
      },
    } as unknown as Parameters<typeof chatAdapter>[0]["TELEGRAM_CONNECTOR"];
    const adapter = chatAdapter({ TELEGRAM_CONNECTOR: fetcher, INTERNAL_TOKEN: "tok" });
    await adapter.send({
      channel: "telegram",
      connectionId: "conn_01",
      sessionId: "tg:42",
      text: "Pick one",
      keyboard: { inline: true, rows: [[{ text: "Yes", callback_data: "yes" }]] },
      action: { type: "typing" },
    });
    expect(calls[0]!.body).toMatchObject({
      message: {
        text: "Pick one",
        keyboard: { inline: true, rows: [[{ text: "Yes", callback_data: "yes" }]] },
        action: { type: "typing" },
      },
    });

    await adapter.send({
      channel: "telegram",
      connectionId: "conn_01",
      sessionId: "tg:42",
      text: "Confirmed ✓",
      edit: { messageId: 7, replaceMedia: { url: "https://example.com/x.mp4", kind: "video" } },
    });
    expect(calls[1]!.body).toMatchObject({
      correlationId: expect.any(String),
      message: { text: "Confirmed ✓", edit: { messageId: 7, replaceMedia: { url: "https://example.com/x.mp4", kind: "video" } } },
    });

    await adapter.send({
      channel: "telegram",
      connectionId: "conn_01",
      sessionId: "tg:42",
      text: "",
      delete: true,
      edit: { messageId: 7 },
    });
    expect(calls[2]!.body).toMatchObject({ correlationId: expect.any(String), message: { delete: true, edit: { messageId: 7 } } });
  });

  it("telegram forwards Tier 2 structured kinds + pin/forward/reply/album on the /send body", async () => {
    const calls: Array<{ body: unknown }> = [];
    const fetcher = {
      fetch: async (_url: string, init?: { body?: string }) => {
        calls.push({ body: JSON.parse(init?.body ?? "{}") });
        return new Response(JSON.stringify({ ok: true }), { status: 202 });
      },
    } as unknown as Parameters<typeof chatAdapter>[0]["TELEGRAM_CONNECTOR"];
    const adapter = chatAdapter({ TELEGRAM_CONNECTOR: fetcher, INTERNAL_TOKEN: "tok" });

    await adapter.send({
      channel: "telegram",
      connectionId: "conn_01",
      sessionId: "tg:42",
      text: "",
      poll: { question: "Lunch?", options: ["Pizza", "Sushi"], isAnonymous: false },
      pin: true,
      forwardTo: "@archive",
      replyTo: 55,
      mediaGroup: true,
    });
    expect(calls[0]!.body).toMatchObject({
      chat: { connectionId: "conn_01", sessionId: "tg:42" },
      message: {
        text: "",
        poll: { question: "Lunch?", options: ["Pizza", "Sushi"], isAnonymous: false },
        pin: true,
        forwardTo: "@archive",
        replyTo: 55,
        mediaGroup: true,
      },
    });

    await adapter.send({
      channel: "telegram",
      connectionId: "conn_01",
      sessionId: "tg:42",
      text: "",
      contact: { phoneNumber: "+15551234567", firstName: "Ada" },
      location: { latitude: 51.5, longitude: -0.12 },
      venue: { latitude: 51.5, longitude: -0.12, title: "Palace", address: "Westminster" },
    });
    expect(calls[1]!.body).toMatchObject({
      message: {
        contact: { phoneNumber: "+15551234567", firstName: "Ada" },
        location: { latitude: 51.5, longitude: -0.12 },
        venue: { latitude: 51.5, longitude: -0.12, title: "Palace", address: "Westminster" },
      },
    });

    // Plain text carries no Tier 2 fields (no stale passthrough).
    await adapter.send({ channel: "telegram", connectionId: "conn_01", sessionId: "tg:42", text: "hi" });
    expect(calls[2]!.body).toMatchObject({ message: { text: "hi" } });
    expect((calls[2]!.body as { message: Record<string, unknown> }).message).not.toHaveProperty("poll");
    expect((calls[2]!.body as { message: Record<string, unknown> }).message).not.toHaveProperty("pin");
  });

  it("telegram tags every /send with correlationId (the outbox receipt handle)", async () => {
    const calls: Array<{ body: unknown }> = [];
    const fetcher = {
      fetch: async (_url: string, init?: { body?: string }) => {
        calls.push({ body: JSON.parse(init?.body ?? "{}") });
        return new Response(JSON.stringify({ ok: true }), { status: 202 });
      },
    } as unknown as Parameters<typeof chatAdapter>[0]["TELEGRAM_CONNECTOR"];
    const adapter = chatAdapter({ TELEGRAM_CONNECTOR: fetcher, INTERNAL_TOKEN: "tok" });
    const res = await adapter.send({
      channel: "telegram",
      connectionId: "conn_01",
      sessionId: "tg:42",
      text: "hi",
      messageId: "explicit-id",
    });
    expect(res.delivered).toBe(true);
    expect(calls[0]!.body).toMatchObject({ correlationId: "explicit-id" });
  });

  it("resolves an engine correlation id to the Telegram message id before an edit", async () => {
    const calls: Array<{ url: string; method?: string; body?: unknown }> = [];
    const fetcher = {
      fetch: async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
        calls.push({ url, method: init?.method, body: init?.body ? JSON.parse(init.body) : undefined });
        if (url.startsWith("https://connector-telegram/messages/")) {
          return new Response(JSON.stringify({ ok: true, receipt: { telegramMessageId: 7 } }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 202 });
      },
    } as unknown as Parameters<typeof chatAdapter>[0]["TELEGRAM_CONNECTOR"];
    const adapter = chatAdapter({ TELEGRAM_CONNECTOR: fetcher, INTERNAL_TOKEN: "tok" });
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await adapter.send({
      channel: "telegram",
      connectionId: "conn_01",
      sessionId: "tg:42",
      text: "Confirmed ✓",
      edit: { messageId: "uuid-of-first-send" },
    });
    spy.mockRestore();
    expect(res.delivered).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({
      url: "https://connector-telegram/messages/uuid-of-first-send",
      method: undefined, // GET — no method set by resolve
    });
    expect(calls[1].url).toBe("https://connector-telegram/send");
    expect(calls[1].body).toMatchObject({
      message: { edit: { messageId: 7 } },
      correlationId: expect.any(String),
    });
  });

  it("turns an unresolved correlation id into a no-op (never sends an edit with a string id)", async () => {
    const calls: Array<{ url: string }> = [];
    const fetcher = {
      fetch: async (url: string) => {
        calls.push({ url });
        return new Response(JSON.stringify({ ok: false, error: "message receipt not found" }), { status: 404 });
      },
    } as unknown as Parameters<typeof chatAdapter>[0]["TELEGRAM_CONNECTOR"];
    const adapter = chatAdapter({ TELEGRAM_CONNECTOR: fetcher, INTERNAL_TOKEN: "tok" });
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await adapter.send({
      channel: "telegram",
      connectionId: "conn_01",
      sessionId: "tg:42",
      text: "gone",
      edit: { messageId: "never-sent" },
    });
    spy.mockRestore();
    expect(res.delivered).toBe(false);
    expect(res.noop).toContain("not found");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: "https://connector-telegram/messages/never-sent" });
  });
});
