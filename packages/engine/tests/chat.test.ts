import { describe, it, expect, vi } from "vitest";
import { chatInputExecutor, chatOutputExecutor, type ChatAdapter } from "../src/executors/chat";
import type { ExecutorInput } from "../src/types";

const base = {
  nodeId: "chat_01",
  nodeType: "chat_input",
  config: {},
  outputs: {},
  step: (async (_id: string, fn: () => Promise<unknown>) => fn()) as ExecutorInput["step"],
  log: () => {},
  signal: new AbortController().signal,
};

function input(partial: Partial<ExecutorInput>): ExecutorInput {
  return { ...base, ...partial } as ExecutorInput;
}

describe("chatInputExecutor", () => {
  it("exposes the inbound message and attached media", async () => {
    const out = await chatInputExecutor(input({
      input: {
        message: {
          session_id: "s1",
          sender: "User",
          text: "check this photo",
          media: [{ kind: "image", url: "/media/media/s/p.png", key: "media/s/p.png" }],
        },
      },
    }));
    expect(out.message).toBe("check this photo");
    expect(Array.isArray(out.media)).toBe(true);
    expect((out.media as Array<{ url: string }>)[0]!.url).toBe("/media/media/s/p.png");
  });

  it("returns empty media when the message has none", async () => {
    const out = await chatInputExecutor(input({ input: { message: { text: "hi" } } }));
    expect(out.media).toEqual([]);
  });
});

describe("chatOutputExecutor", () => {
  it("sends text and attached media through the adapter", async () => {
    const sent = vi.fn<ChatAdapter["send"]>().mockResolvedValue({ messageId: "m1", delivered: true });
    const adapter: ChatAdapter = { send: sent };
    const out = await chatOutputExecutor(adapter)(input({
      nodeType: "chat_output",
      config: {
        text: "here you go",
        media: [
{ url: "/media/media/s/p.png", contentType: "image/png" },
      { kind: "image", url: "/media/media/s/q.png", name: "q.png" },
    ],
  },
}));
    expect(sent).toHaveBeenCalledTimes(1);
    const arg = sent.mock.calls[0]![0];
    expect(arg.text).toBe("here you go");
    // Legacy url-only media gets a kind inferred from content type / name.
    expect(arg.media![0]).toMatchObject({ url: "/media/media/s/p.png", kind: "image" });
    expect(arg.media![1]).toMatchObject({ kind: "image", name: "q.png" });
    expect(out.media).toHaveLength(2);
  });

  it("attaches upstream-produced media (agent/screenshot) when config has none", async () => {
    // chat_output with no explicit media wiring must still surface media an
    // upstream node produced — the generic agent-returned-images rule. No tool
    // name involved: the agent node output carries a `media` array.
    const sent = vi.fn<ChatAdapter["send"]>().mockResolvedValue({ messageId: "m1", delivered: true });
    const adapter: ChatAdapter = { send: sent };
    const out = await chatOutputExecutor(adapter)(input({
      nodeType: "chat_output",
      config: { text: "found it" },
      outputs: {
        agent_01: {
          text: "found it",
          media: [
            { url: "/media/media/s/shot.png", key: "media/s/shot.png", contentType: "image/png" },
            { url: "/media/media/s/shot.png", key: "media/s/shot.png", contentType: "image/png" },
          ],
        },
        browser_02: { action: "navigate", url: "https://x.test", ok: true, title: "Page" },
      },
    }));
    const arg = sent.mock.calls[0]![0];
    expect(arg.media).toHaveLength(1);
    expect(arg.media![0]).toMatchObject({ url: "/media/media/s/shot.png", kind: "image" });
    // The non-media browser output (page url, no key/content type) is ignored.
    expect(out.media).toHaveLength(1);
  });

  it("prefers explicit media config over upstream media", async () => {
    const sent = vi.fn<ChatAdapter["send"]>().mockResolvedValue({ messageId: "m1", delivered: true });
    const adapter: ChatAdapter = { send: sent };
    await chatOutputExecutor(adapter)(input({
      nodeType: "chat_output",
      config: { text: "x", media: [{ url: "/media/media/a.png", contentType: "image/png" }] },
      outputs: {
        agent_01: { text: "x", media: [{ url: "/media/media/b.png", key: "media/b.png", contentType: "image/png" }] },
      },
    }));
    const arg = sent.mock.calls[0]![0];
    expect(arg.media![0]).toMatchObject({ url: "/media/media/a.png" });
  });

  it("passes the chat_output connectionId to the adapter (channel egress)", async () => {
    const sent = vi.fn<ChatAdapter["send"]>().mockResolvedValue({ messageId: "m1", delivered: true });
    const adapter: ChatAdapter = { send: sent };
    await chatOutputExecutor(adapter)(input({
      nodeType: "chat_output",
      config: { text: "hello", channel: "telegram", connectionId: "conn_01" },
      input: { message: { session_id: "tg:42" } },
    }));
    const arg = sent.mock.calls[0]![0];
    expect(arg.channel).toBe("telegram");
    expect(arg.connectionId).toBe("conn_01");
    expect(arg.sessionId).toBe("tg:42");
  });

  it("telegram_output pins the channel to telegram regardless of config", async () => {
    const sent = vi.fn<ChatAdapter["send"]>().mockResolvedValue({ messageId: "m1", delivered: true });
    const adapter: ChatAdapter = { send: sent };
    // config deliberately tries to set a different channel — the pinned block wins.
    const out = await chatOutputExecutor(adapter, { channel: "telegram" })(input({
      nodeType: "telegram_output",
      config: { text: "hi", channel: "web_chat", connectionId: "conn_01" },
      input: { message: { session_id: "tg:42" } },
    }));
    const arg = sent.mock.calls[0]![0];
    expect(arg.channel).toBe("telegram");
    expect(arg.connectionId).toBe("conn_01");
    expect(arg.sessionId).toBe("tg:42");
    expect(out.channel).toBe("telegram");
  });

  it("telegram_output resolves connectionId from run globals when not on the node", async () => {
    const sent = vi.fn<ChatAdapter["send"]>().mockResolvedValue({ messageId: "m1", delivered: true });
    const adapter: ChatAdapter = { send: sent };
    await chatOutputExecutor(adapter, { channel: "telegram" })(input({
      nodeType: "telegram_output",
      config: { text: "hi" },
      globals: { connectionId: "glob_conn", sessionId: "tg:7", instanceId: "flow-x" },
    }));
    const arg = sent.mock.calls[0]![0];
    expect(arg.connectionId).toBe("glob_conn");
    expect(arg.sessionId).toBe("tg:7");
  });

  it("flags a cancelled turn's reply as stoppedByUser (spec §8)", async () => {
    const sent = vi.fn<ChatAdapter["send"]>().mockResolvedValue({ messageId: "m1", delivered: true });
    const adapter: ChatAdapter = { send: sent };
    const out = await chatOutputExecutor(adapter)(input({
      nodeType: "chat_output",
      config: { text: "partial answer" },
      cancelCheck: async () => true,
    }));
    const arg = sent.mock.calls[0]![0];
    expect(arg.stoppedByUser).toBe(true);
    expect(out.stoppedByUser).toBe(true);
  });

  it("skips delivery entirely when a cancelled turn produced no text (spec §8)", async () => {
    const sent = vi.fn<ChatAdapter["send"]>().mockResolvedValue({ messageId: "m1", delivered: true });
    const adapter: ChatAdapter = { send: sent };
    const out = await chatOutputExecutor(adapter)(input({
      nodeType: "chat_output",
      config: { text: "" },
      cancelCheck: async () => true,
    }));
    expect(sent).not.toHaveBeenCalled();
    expect(out.stoppedByUser).toBe(true);
  });

  it("does not flag the reply when no cancel is requested", async () => {
    const sent = vi.fn<ChatAdapter["send"]>().mockResolvedValue({ messageId: "m1", delivered: true });
    const adapter: ChatAdapter = { send: sent };
    const out = await chatOutputExecutor(adapter)(input({
      nodeType: "chat_output",
      config: { text: "full answer" },
      cancelCheck: async () => false,
    }));
    const arg = sent.mock.calls[0]![0];
    expect(arg.stoppedByUser).toBeUndefined();
    expect(out.stoppedByUser).toBeUndefined();
  });

  it("telegram_output lifecycle config drives edit/delete on the send", async () => {
    const sent = vi.fn<ChatAdapter["send"]>().mockResolvedValue({ messageId: "m1", delivered: true });
    const adapter: ChatAdapter = { send: sent };
    // editMessageId as a numeric string ("7") coerces to a number; a correlation
    // uuid passes through as a string for the adapter to resolve.
    await chatOutputExecutor(adapter, { channel: "telegram" })(input({
      nodeType: "telegram_output",
      config: { text: "Confirmed ✓", editMessageId: "7", connectionId: "conn_01" },
    }));
    expect(sent.mock.calls[0]![0].edit).toEqual({ messageId: 7 });

    await chatOutputExecutor(adapter, { channel: "telegram" })(input({
      nodeType: "telegram_output",
      config: { text: "New answer", editMessageId: "uuid-of-first-send" },
    }));
    expect(sent.mock.calls[1]![0].edit).toEqual({ messageId: "uuid-of-first-send" });

    await chatOutputExecutor(adapter, { channel: "telegram" })(input({
      nodeType: "telegram_output",
      config: { text: "gone", deleteMessage: true, editMessageId: "uuid-of-first-send" },
    }));
    expect(sent.mock.calls[2]![0]).toMatchObject({ delete: true, edit: { messageId: "uuid-of-first-send" } });
  });

  it("telegram_output Tier 2: kind selects the structured config passed to the adapter", async () => {
    const sent = vi.fn<ChatAdapter["send"]>().mockResolvedValue({ messageId: "m1", delivered: true });
    const adapter: ChatAdapter = { send: sent };

    await chatOutputExecutor(adapter, { channel: "telegram" })(input({
      nodeType: "telegram_output",
      config: {
        text: "",
        kind: "poll",
        pollConfig: { question: "Lunch?", options: ["Pizza", "Sushi"], isAnonymous: false },
        // Wrong-kind config present on the node must NOT leak into the send.
        contactConfig: { phoneNumber: "+1555", firstName: "Ada" },
        connectionId: "conn_01",
      },
    }));
    expect(sent.mock.calls[0]![0]).toMatchObject({
      poll: { question: "Lunch?", options: ["Pizza", "Sushi"], isAnonymous: false },
    });
    expect(sent.mock.calls[0]![0].contact).toBeUndefined();

    await chatOutputExecutor(adapter, { channel: "telegram" })(input({
      nodeType: "telegram_output",
      config: {
        text: "",
        kind: "venue",
        venueConfig: { latitude: 51.5, longitude: -0.12, title: "Palace", address: "Westminster" },
      },
    }));
    expect(sent.mock.calls[1]![0].venue).toMatchObject({ title: "Palace", address: "Westminster" });

    // Message-level ops ride the send regardless of kind; replyTo coerces.
    await chatOutputExecutor(adapter, { channel: "telegram" })(input({
      nodeType: "telegram_output",
      config: {
        text: "hi",
        pinMessage: true,
        forwardTo: "@archive",
        replyToMessageId: "55",
        mediaGroup: true,
      },
    }));
    expect(sent.mock.calls[2]![0]).toMatchObject({
      pin: true,
      forwardTo: "@archive",
      replyTo: 55,
      mediaGroup: true,
    });
    // No kind → plain text path: no structured payload at all.
    expect(sent.mock.calls[2]![0].poll).toBeUndefined();
  });
});