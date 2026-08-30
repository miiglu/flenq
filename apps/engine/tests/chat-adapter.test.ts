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

  it("deferred channels (whatsapp/telegram/email) never throw — log + return id", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const adapter = chatAdapter({});
    const res = await adapter.send({ channel: "whatsapp", sessionId: "s", text: "hello" });
    expect(res.messageId).toBeTruthy();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
