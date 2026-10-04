import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleTelegramIn } from "../src/inbound";
import { enqueue, makeBatch, makeEnv, textUpdate } from "./helpers";

type Send = (body: unknown) => Promise<void>;

function publishSpy(env = makeEnv()): { env: ReturnType<typeof makeEnv>; sent: unknown[] } {
  const sent: unknown[] = [];
  env.CHAT_QUEUE.send = vi.fn(async (body) => {
    sent.push(body);
  }) as unknown as Send;
  return { env, sent };
}

describe("handleTelegramIn (TG_IN consumer)", () => {
  afterEach(() => vi.restoreAllMocks());

  const resolver = { resolve: vi.fn(async (id: string) => ({ connectionId: id, instanceId: "inst-1" })) };

  it("publishes a normalized InboundEvent for a text message", async () => {
    const { env, sent } = publishSpy();
    const update = textUpdate();
    const { batch } = makeBatch("flenq-connector-telegram-in", [enqueue(update)]);
    await handleTelegramIn(batch, env, { resolver });
    expect(sent).toHaveLength(1);
    const ev = sent[0] as Record<string, unknown>;
    expect(ev.event_id).toBe("tg:777");
    expect(ev.instance_id).toBe("inst-1");
    expect(ev.type).toBe("message");
    expect(ev.channel).toBe("telegram");
    expect((ev.message as Record<string, unknown>).session_id).toBe("tg:42");
    expect((ev.message as Record<string, unknown>).sender).toBe("User");
    expect((ev.message as Record<string, unknown>).text).toBe("hello");
  });

  it("drops bot-sent and empty updates without publishing", async () => {
    const { env, sent } = publishSpy();
    const bot = textUpdate({ message: { from: { id: 9, is_bot: true, first_name: "Bot" } } });
    const empty = { update_id: 778, message: { message_id: 12, date: 1, chat: { id: 42, type: "private" } } };
    const { batch } = makeBatch("flenq-connector-telegram-in", [enqueue(bot), enqueue(empty)]);
    await handleTelegramIn(batch, env, { resolver });
    expect(sent).toHaveLength(0);
  });

  it("drops malformed envelopes and unwired connections", async () => {
    const { env, sent } = publishSpy();
    const { batch } = makeBatch("flenq-connector-telegram-in", [
      { bogus: true },
      enqueue(textUpdate(), "cX"),
    ]);
    const rawResolver = { resolve: vi.fn(async () => ({ connectionId: "cX", instanceId: undefined })) };
    await handleTelegramIn(batch, env, { resolver: rawResolver as never });
    await handleTelegramIn(makeBatch("flenq-connector-telegram-in", [enqueue(textUpdate(), "cX")]).batch, env, {
      resolver: rawResolver as never,
    });
    expect(sent).toHaveLength(0);
  });

  it("re-publishes for the right instance after a second resolve", async () => {
    const { env, sent } = publishSpy();
    const { batch } = makeBatch("flenq-connector-telegram-in", [
      enqueue(textUpdate({ update_id: 1 }), "c1"),
      enqueue(textUpdate({ update_id: 2 }), "c2"),
    ]);
    const r = { resolve: vi.fn(async (id: string) => ({ connectionId: id, instanceId: `inst-${id}` })) };
    await handleTelegramIn(batch, env, { resolver: r });
    expect((sent[0] as Record<string, unknown>).instance_id).toBe("inst-c1");
    expect((sent[1] as Record<string, unknown>).instance_id).toBe("inst-c2");
  });

  it("passes the chat sessionId to the resolver and routes to the per-chat instance", async () => {
    const { env, sent } = publishSpy();
    const r = {
      resolve: vi.fn(async (_id: string, sessionId?: string) => ({ connectionId: "c1", instanceId: `inst-${sessionId}` })),
    };
    const { batch } = makeBatch("flenq-connector-telegram-in", [enqueue(textUpdate())]);
    await handleTelegramIn(batch, env, { resolver: r });
    expect(r.resolve).toHaveBeenCalledWith("c1", "tg:42");
    const ev = sent[0] as Record<string, unknown>;
    expect(ev.instance_id).toBe("inst-tg:42");
    expect(ev.event_id).toBe("tg:777");
  });

  it("is per-chat: two chats on one connection resolve to distinct instances", async () => {
    const { env, sent } = publishSpy();
    const chatA = textUpdate({ update_id: 1 });
    const chatB = textUpdate({
      update_id: 2,
      message: { from: { id: 7, is_bot: false, first_name: "Bob" }, chat: { id: 99, type: "private" } },
    });
    const r = {
      resolve: vi.fn(async (_id: string, sessionId?: string) => ({ connectionId: "c1", instanceId: `inst-${sessionId}` })),
    };
    const { batch } = makeBatch("flenq-connector-telegram-in", [enqueue(chatA), enqueue(chatB)]);
    await handleTelegramIn(batch, env, { resolver: r });
    expect((sent[0] as Record<string, unknown>).instance_id).toBe("inst-tg:42");
    expect((sent[1] as Record<string, unknown>).instance_id).toBe("inst-tg:99");
  });
});

describe("handleTelegramIn callback_query (Tier 1)", () => {
  afterEach(() => vi.unstubAllGlobals());

  const withToken = { resolve: vi.fn(async (id: string) => ({ connectionId: id, instanceId: "inst-1", botToken: "123:ABC" })) };

  function callbackUpdate(overrides: Record<string, unknown> = {}) {
    return {
      update_id: 900,
      callback_query: {
        id: "cb-1",
        from: { id: 11, is_bot: false, first_name: "Alex" },
        data: "yes",
        chat_instance: "ci-1",
        message: {
          message_id: 11,
          date: 1_600_000_000,
          chat: { id: 42, type: "private", first_name: "Alex" },
          from: { id: 1, is_bot: true, first_name: "Bot" },
          text: "Pick an option",
        },
        ...overrides,
      },
    };
  }

  it("publishes a callback_query InboundEvent and routes to the per-chat instance", async () => {
    const { env, sent } = publishSpy();
    vi.stubGlobal("fetch", vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = typeof input === "string" ? input : String(input);
      if (url.includes("answerCallbackQuery")) {
        return new Response(JSON.stringify({ ok: true, result: true }));
      }
      return new Response(JSON.stringify({ ok: false, error_code: 400, description: "unexpected" }), { status: 400 });
    }));
    const r = {
      resolve: vi.fn(async (_id: string, sessionId?: string) => ({ connectionId: "c1", instanceId: `inst-${sessionId}` })),
    };
    const { batch } = makeBatch("flenq-connector-telegram-in", [enqueue(callbackUpdate())]);
    await handleTelegramIn(batch, env, { resolver: r });
    expect(sent).toHaveLength(1);
    const ev = sent[0] as Record<string, unknown>;
    expect(ev.event_id).toBe("tg:cb:900");
    expect(ev.instance_id).toBe("inst-tg:42");
    expect(ev.type).toBe("callback_query");
    expect((ev.message as Record<string, unknown>).session_id).toBe("tg:42");
    expect((ev.message as Record<string, unknown>).text).toBe("yes");
    expect(ev.payload).toMatchObject({ data: "yes" });
  });

  it("auto-answers the callback with answerCallbackQuery (empty ok)", async () => {
    const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
    const env = makeEnv();
    env.CHAT_QUEUE.send = vi.fn(async () => {}) as unknown as Send;
    vi.stubGlobal("fetch", vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = typeof input === "string" ? input : String(input);
      fetchCalls.push({ url, init });
      if (url.includes("api.telegram.org")) {
        return new Response(JSON.stringify({ ok: true, result: true }));
      }
      return new Response("{}", { status: 404 });
    }));
    const { batch } = makeBatch("flenq-connector-telegram-in", [enqueue(callbackUpdate())]);
    await handleTelegramIn(batch, env, { resolver: withToken });
    const ack = fetchCalls.find((c) => c.url.endsWith("/answerCallbackQuery"));
    expect(ack).toBeDefined();
    const parsed = JSON.parse(ack?.init?.body as string);
    expect(parsed).toEqual({ callback_query_id: "cb-1" });
  });

  it("drops a callback with no source chat", async () => {
    const { env, sent } = publishSpy();
    const { batch } = makeBatch("flenq-connector-telegram-in", [
      enqueue(callbackUpdate({ message: undefined })),
    ]);
    await handleTelegramIn(batch, env, { resolver: withToken });
    expect(sent).toHaveLength(0);
  });
});

describe("handleTelegramIn with media", () => {
  const withToken = { resolve: vi.fn(async (id: string) => ({ connectionId: id, instanceId: "inst-1", botToken: "123:ABC" })) };

  afterEach(() => vi.unstubAllGlobals());

  it("downloads photo media to R2 and attaches MediaAttachment to the event", async () => {
    const { env, sent } = publishSpy(makeEnv());
    vi.stubGlobal("fetch", vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = typeof input === "string" ? input : String(input);
      if (url.endsWith("/getFile")) {
        return new Response(JSON.stringify({ ok: true, result: { file_id: "f1", file_unique_id: "u1", file_path: "photos/photo.jpg", file_size: 128 } }));
      }
      if (url.includes("/file/bot")) {
        return new Response(new ArrayBuffer(128), { status: 200, headers: { "content-type": "image/jpeg" } });
      }
      return new Response("{}", { status: 404 });
    }));
    const update = textUpdate({
      message: {
        text: "look",
        photo: [{ file_id: "f1", file_unique_id: "u1", width: 100, height: 100, file_size: 128 }],
      },
    });
    const { batch } = makeBatch("flenq-connector-telegram-in", [enqueue(update)]);
    await handleTelegramIn(batch, env, { resolver: withToken });

    expect(env.ROOT_STORAGE.put).toHaveBeenCalledOnce();
    const [key, body, meta] = (env.ROOT_STORAGE.put as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string, unknown, { httpMetadata: { contentType: string } },
    ];
    expect(key).toBe("telegram/c1/u1.jpg");
    expect(meta.httpMetadata.contentType).toBe("image/jpeg");

    const ev = sent[0] as Record<string, unknown>;
    const media = (ev.message as Record<string, unknown>).media as Array<Record<string, unknown>>;
    expect(media).toHaveLength(1);
    expect(media[0]?.kind).toBe("image");
    expect(media[0]?.url).toBe("/media/telegram/c1/u1.jpg");
    expect(media[0]?.key).toBe("telegram/c1/u1.jpg");
  });

  it("stays text-only when the connection has no bot token", async () => {
    const { env, sent } = publishSpy();
    const noToken = { resolve: vi.fn(async (id: string) => ({ connectionId: id, instanceId: "inst-1" })) };
    const update = textUpdate({
      message: { text: "no media for you", photo: [{ file_id: "f1", file_unique_id: "u1", width: 10, height: 10, file_size: 12 }] },
    });
    const { batch } = makeBatch("flenq-connector-telegram-in", [enqueue(update)]);
    await handleTelegramIn(batch, env, { resolver: noToken });
    expect(env.ROOT_STORAGE.put).not.toHaveBeenCalled();
    const ev = sent[0] as Record<string, unknown>;
    expect((ev.message as Record<string, unknown>).media).toBeUndefined();
    expect((ev.message as Record<string, unknown>).text).toBe("no media for you");
  });

  it("skips oversized media but still publishes the text", async () => {
    const { env, sent } = publishSpy(makeEnv({ MEDIA_MAX_BYTES: "16" }));
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
      const url = typeof input === "string" ? input : String(input);
      if (url.endsWith("/getFile")) {
        return new Response(JSON.stringify({ ok: true, result: { file_id: "f1", file_unique_id: "u1", file_path: "photos/photo.jpg", file_size: 128 } }));
      }
      return new Response(new ArrayBuffer(128), { status: 200, headers: { "content-type": "image/jpeg" } });
    }));
    const update = textUpdate({ message: { photo: [{ file_id: "f1", file_unique_id: "u1", width: 10, height: 10, file_size: 128 }] } });
    const { batch } = makeBatch("flenq-connector-telegram-in", [enqueue(update)]);
    await handleTelegramIn(batch, env, { resolver: withToken });
    expect(env.ROOT_STORAGE.put).not.toHaveBeenCalled();
    const ev = sent[0] as Record<string, unknown>;
    expect((ev.message as Record<string, unknown>).media).toBeUndefined();
  });

  it("skips media with no download path or a failed download", async () => {
    const { env, sent } = publishSpy(makeEnv({ MEDIA_MAX_BYTES: "25" }));
    vi.stubGlobal("fetch", vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = typeof input === "string" ? input : String(input);
      if (url.endsWith("/getFile")) {
        const sent = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        if (sent.file_id === "f2") {
          // file_path omitted — Telegram may answer like this briefly after deletion
          return new Response(JSON.stringify({ ok: true, result: { file_id: "f2", file_unique_id: "u2", file_size: 12 } }));
        }
        return new Response(JSON.stringify({ ok: true, result: { file_id: "f1", file_unique_id: "u1", file_path: "photos/photo.jpg", file_size: 12 } }));
      }
      if (url.includes("/file/bot")) {
        return new Response("{}", { status: 500 });
      }
      return new Response("{}", { status: 404 });
    }));
    const withPath = textUpdate({ update_id: 1, message: { photo: [{ file_id: "f1", file_unique_id: "u1", width: 5, height: 5, file_size: 12 }] } });
    const noPath = textUpdate({ update_id: 2, message: { photo: [{ file_id: "f2", file_unique_id: "u2", width: 5, height: 5, file_size: 12 }] } });
    const { batch } = makeBatch("flenq-connector-telegram-in", [enqueue(withPath), enqueue(noPath)]);
    await handleTelegramIn(batch, env, { resolver: withToken });
    expect(env.ROOT_STORAGE.put).not.toHaveBeenCalled();
    expect(sent).toHaveLength(2); // both still publish as text-only
    for (const ev of sent) {
      expect((ev as Record<string, unknown>).message).toBeDefined();
    }
  });

  it("handles a missing ROOT_STORAGE binding (no media, no throw)", async () => {
    const { env, sent } = publishSpy(makeEnv({ ROOT_STORAGE: undefined } as never));
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
      const url = typeof input === "string" ? input : String(input);
      if (url.endsWith("/getFile")) {
        return new Response(JSON.stringify({ ok: true, result: { file_id: "f1", file_unique_id: "u1", file_path: "photos/photo.jpg", file_size: 12 } }));
      }
      return new Response(new ArrayBuffer(12), { status: 200, headers: { "content-type": "image/jpeg" } });
    }));
    const update = textUpdate({ message: { photo: [{ file_id: "f1", file_unique_id: "u1", width: 5, height: 5, file_size: 12 }] } });
    const { batch } = makeBatch("flenq-connector-telegram-in", [enqueue(update)]);
    await expect(handleTelegramIn(batch, env, { resolver: withToken })).resolves.toBeUndefined();
    const ev = sent[0] as Record<string, unknown>;
    expect((ev.message as Record<string, unknown>).media).toBeUndefined();
  });
});
describe("handleTelegramIn poll_answer (Tier 2)", () => {
  afterEach(() => vi.unstubAllGlobals());

  function voteUpdate(overrides: Record<string, unknown> = {}) {
    return {
      update_id: 910,
      poll_answer: {
        poll_id: "p-1",
        user: { id: 11, is_bot: false, first_name: "Alex" },
        option_ids: [1],
        ...overrides,
      },
    };
  }

  it("publishes a poll_answer InboundEvent on the voter session (no ack, no media fetch)", async () => {
    const { env, sent } = publishSpy();
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ ok: true, result: true })));
    vi.stubGlobal("fetch", fetchSpy);
    const r = {
      resolve: vi.fn(async (_id: string, sessionId?: string) => ({ connectionId: "c1", instanceId: `inst-${sessionId}` })),
    };
    const { batch } = makeBatch("flenq-connector-telegram-in", [enqueue(voteUpdate())]);
    await handleTelegramIn(batch, env, { resolver: r });

    expect(sent).toHaveLength(1);
    const ev = sent[0] as Record<string, unknown>;
    expect(ev.type).toBe("poll_answer");
    expect(ev.event_id).toBe("tg:pa:910");
    expect(ev.instance_id).toBe("inst-tg:11");
    expect(ev.connectionId).toBe("c1");
    expect((ev.message as Record<string, unknown>).session_id).toBe("tg:11");
    expect((ev.message as Record<string, unknown>).text).toBe("1");
    expect(ev.payload).toEqual({ pollId: "p-1", optionIds: [1], userId: 11 });
    expect(r.resolve).toHaveBeenCalledWith("c1", "tg:11");
    // poll votes need no answerCallbackQuery and carry no media
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("routes a group vote on voter_chat to the group session", async () => {
    const { env, sent } = publishSpy();
    const r = {
      resolve: vi.fn(async (_id: string, sessionId?: string) => ({ connectionId: "c1", instanceId: `inst-${sessionId}` })),
    };
    const { batch } = makeBatch("flenq-connector-telegram-in", [
      enqueue(voteUpdate({ voter_chat: { id: -10077, type: "group", title: "Ops" } })),
    ]);
    await handleTelegramIn(batch, env, { resolver: r });

    expect(sent).toHaveLength(1);
    const ev = sent[0] as Record<string, unknown>;
    expect(ev.instance_id).toBe("inst-tg:-10077");
    expect((ev.message as Record<string, unknown>).session_id).toBe("tg:-10077");
    expect((ev.message as Record<string, unknown>).sender_name).toBe("Ops");
    expect(ev.payload).toMatchObject({ pollId: "p-1", optionIds: [1], voterChatId: -10077 });
  });

  it("drops a bare poll state refresh without publishing", async () => {
    const { env, sent } = publishSpy();
    const pollUpdate = {
      update_id: 911,
      poll: {
        id: "p-1",
        question: "Q",
        options: [
          { text: "a", voter_count: 1 },
          { text: "b", voter_count: 0 },
        ],
        total_voter_count: 1,
        is_closed: true,
        is_anonymous: true,
        type: "regular",
        allows_multiple_answers: false,
      },
    };
    const { batch } = makeBatch("flenq-connector-telegram-in", [enqueue(pollUpdate)]);
    await handleTelegramIn(batch, env, { resolver: { resolve: vi.fn() } });
    expect(sent).toHaveLength(0);
  });
});
