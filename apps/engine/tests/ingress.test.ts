import { describe, it, expect, vi } from "vitest";
import { InboundEvent } from "@flenq/shared";
import { chatMessageToEvent } from "../src/durable/chat-inbound";
import { handleFetch, queueMessages } from "../src/handlers";
import { INBOUND_EVENT_TYPE } from "../src/inbound";
import type { Env } from "../src/env";

/** Minimal Map-backed KV stand-in for session state. */
class MapKv {
  private m = new Map<string, string>();
  async get(key: string): Promise<string | null> {
    return this.m.get(key) ?? null;
  }
  async put(key: string, value: string, _opts?: unknown): Promise<void> {
    this.m.set(key, value);
  }
}

interface RecordedResume {
  instanceId: string;
  resume: unknown;
}

function makeEnv(overrides: Record<string, unknown> = {}) {
  const sends: unknown[] = [];
  const resumes: RecordedResume[] = [];
  const env = {
    FLENQ_ENV: "development",
    INBOUND_QUEUE: {
      send: vi.fn(async (msg: unknown) => {
        sends.push(msg);
      }),
    },
    SESSION_STATE: new MapKv(),
    AGENT_WORKFLOW: {
      get: (instanceId: string) => ({
        sendEvent: vi.fn(async (resume: unknown) => {
          resumes.push({ instanceId: String(instanceId), resume });
        }),
      }),
    },
    ...overrides,
  };
  return { env: env as unknown as Env, sends, resumes };
}

describe("POST /events (engine inbound inlet)", () => {
  it("enqueues a chat message event (plain string → InboundEvent)", async () => {
    const { env, sends } = makeEnv();
    const res = await handleFetch(
      new Request("http://engine/events", {
        method: "POST",
        body: JSON.stringify({ instance_id: "inst-1", channel: "web-chat", message: "hello" }),
      }),
      env,
    );
    expect(res.status).toBe(202);
    expect(sends).toHaveLength(1);
    const sent = InboundEvent.safeParse(sends[0]);
    expect(sent.success).toBe(true);
    expect(sent.data?.instance_id).toBe("inst-1");
    expect(sent.data?.type).toBe("message");
    expect(sent.data?.message?.text).toBe("hello");
    expect(sent.data?.message?.sender).toBe("User");
    expect(sent.data?.message?.session_id).toBe("inst-1");
    expect(sent.data?.message?.channel).toBe("web-chat");
    expect(sent.data?.event_id).toBeTruthy();
    expect(sent.data?.timestamp).toBeTruthy();
  });

  it("enqueues a payload-only event (webhook/cron/data_change)", async () => {
    const { env, sends } = makeEnv();
    const res = await handleFetch(
      new Request("http://engine/events", {
        method: "POST",
        body: JSON.stringify({
          instance_id: "inst-9",
          type: "webhook",
          payload: { method: "POST", path: "/hook", body: { email: "a@b.c" } },
        }),
      }),
      env,
    );
    expect(res.status).toBe(202);
    const sent = InboundEvent.safeParse(sends[0]);
    expect(sent.success).toBe(true);
    expect(sent.data?.type).toBe("webhook");
    expect(sent.data?.message).toBeUndefined();
    expect(sent.data?.payload).toEqual({ method: "POST", path: "/hook", body: { email: "a@b.c" } });
  });

  it("defaults type to message when the body omits it", async () => {
    const { env, sends } = makeEnv();
    await handleFetch(
      new Request("http://engine/events", { method: "POST", body: JSON.stringify({ instance_id: "i", message: "hi" }) }),
      env,
    );
    expect(InboundEvent.safeParse(sends[0]).data?.type).toBe("message");
  });

  it("rejects a body without instance_id", async () => {
    const { env } = makeEnv();
    const res = await handleFetch(
      new Request("http://engine/events", { method: "POST", body: JSON.stringify({ message: "hi" }) }),
      env,
    );
    expect(res.status).toBe(400);
  });

  it("rejects an invalid message object", async () => {
    const { env } = makeEnv();
    const res = await handleFetch(
      new Request("http://engine/events", {
        method: "POST",
        body: JSON.stringify({ instance_id: "i", message: { text: "no session_id/sender" } }),
      }),
      env,
    );
    expect(res.status).toBe(400);
  });
});

describe("chatMessageToEvent (ChatSession inbound producer)", () => {
  it("builds a valid web-chat InboundEvent for the session", () => {
    const ev = chatMessageToEvent("inst-7", "  hello there  ");
    const parsed = InboundEvent.safeParse(ev);
    expect(parsed.success).toBe(true);
    expect(ev.instance_id).toBe("inst-7");
    expect(ev.type).toBe("message");
    expect(ev.channel).toBe("web-chat");
    expect(ev.message?.session_id).toBe("inst-7");
    expect(ev.message?.text).toBe("hello there");
    expect(ev.message?.sender).toBe("User");
    expect(ev.event_id).toBeTruthy();
    expect(ev.timestamp).toBeTruthy();
  });

  it("gives each event a fresh event_id", () => {
    expect(chatMessageToEvent("a", "hi").event_id).not.toBe(chatMessageToEvent("a", "hi").event_id);
  });
});

describe("/chat/<sessionId> proxy (engine → ChatSession DO)", () => {
  function chatStub() {
    const fetchFn = vi.fn(async (request: Request) => new Response("ok", { status: 202 }));
    return {
      env: makeEnv({
        CHAT_SESSION: {
          idFromName: (name: string) => ({ tag: `id:${name}` }),
          get: () => ({ send: vi.fn(), fetch: fetchFn }),
        },
      }).env,
      fetchFn,
    };
  }

  it("forwards a POST with the session in the query string", async () => {
    const { env, fetchFn } = chatStub();
    const res = await handleFetch(
      new Request("http://engine/chat/sess-1", { method: "POST", body: JSON.stringify({ text: "hi" }) }),
      env,
    );
    expect(res.status).toBe(202);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const forwarded = fetchFn.mock.calls[0][0] as Request;
    expect(forwarded.url).toContain("?session=sess-1");
    expect(forwarded.method).toBe("POST");
  });

  it("forwards a websocket upgrade request", async () => {
    const { env, fetchFn } = chatStub();
    await handleFetch(
      new Request("http://engine/chat/sess-1", { headers: { Upgrade: "websocket", Connection: "Upgrade" } }),
      env,
    );
    const forwarded = fetchFn.mock.calls[0][0] as Request;
    expect(forwarded.headers.get("Upgrade")).toBe("websocket");
    expect(forwarded.url).toContain("?session=sess-1");
  });

  it("returns 501 when CHAT_SESSION is not configured", async () => {
    const { env } = makeEnv({ CHAT_SESSION: undefined });
    const res = await handleFetch(new Request("http://engine/chat/sess-1", { method: "POST", body: "{}" }), env);
    expect(res.status).toBe(501);
  });
});

describe("queue() consumer", () => {
  it("resumes the target instance with the inbound resume payload", async () => {
    const { env, resumes } = makeEnv();
    const message = { session_id: "inst-1", sender: "User", text: "hi", channel: "web-chat" };
    await queueMessages(
      {
        messages: [
          {
            body: { event_id: "ev-1", instance_id: "inst-1", type: "message", channel: "web-chat", message, timestamp: "t" },
          },
        ],
      } as unknown as Parameters<typeof queueMessages>[0],
      env,
    );
    expect(resumes).toHaveLength(1);
    expect(resumes[0].instanceId).toBe("inst-1");
    expect(resumes[0].resume).toEqual({
      type: INBOUND_EVENT_TYPE,
      payload: { event_id: "ev-1", channel: "web-chat", message, payload: undefined, timestamp: "t" },
    });
  });

  it("skips a re-delivered event (dedup by instance_id + event_id)", async () => {
    const { env, resumes } = makeEnv();
    const body = { event_id: "dup", instance_id: "inst-2", type: "cron", payload: { at: 1 } };
    const batch = {
      messages: [
        { body },
        { body },
        { body: { ...body, event_id: "other" } },
      ],
    } as unknown as Parameters<typeof queueMessages>[0];
    await queueMessages(batch, env);
    expect(resumes).toHaveLength(2);
  });

  it("retries a message that is not a valid InboundEvent", async () => {
    const { env, resumes } = makeEnv();
    const retry = vi.fn();
    await queueMessages(
      { messages: [{ body: { nope: true }, retry }] } as unknown as Parameters<typeof queueMessages>[0],
      env,
    );
    expect(retry).toHaveBeenCalled();
    expect(resumes).toHaveLength(0);
  });
});