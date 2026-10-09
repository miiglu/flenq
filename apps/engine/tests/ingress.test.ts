import { describe, it, expect, vi } from "vitest";
import { InboundEvent } from "@flenq/shared";
import { chatMessageToEvent } from "../src/durable/chat-inbound";
import { handleFetch, queueMessages } from "../src/handlers";
import { INBOUND_EVENT_TYPE, routeInboundEvent } from "../src/inbound";
import type { PollConfig } from "../src/poll/poll-core";
import type { SchedulerTriggerConfig } from "../src/schedule/schedule-core";
import type { DataWatch } from "../src/adapters/platform-store";
import type { Env } from "../src/env";

/** Minimal Map-backed KV stand-in for session state. */
class MapKv {
  private m = new Map<string, string>();
  async get(key: string, type?: "json"): Promise<string | object | null> {
    const v = this.m.get(key) ?? null;
    if (v === null) return null;
    return type === "json" ? JSON.parse(v) : v;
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
    CHAT_QUEUE: {
      send: vi.fn(async (msg: unknown) => {
        sends.push(msg);
      }),
    },
    TRIGGER_QUEUE: {
      send: vi.fn(async (msg: unknown) => {
        sends.push(msg);
      }),
    },
    WEBHOOK_QUEUE: {
      send: vi.fn(async (msg: unknown) => {
        sends.push(msg);
      }),
    },
    SESSION_STATE: new MapKv(),
    AGENT_WORKFLOW: {
      create: vi.fn(async () => undefined),
      get: (instanceId: string) => ({
        status: vi.fn(async () => ({ status: "waiting" })),
        sendEvent: vi.fn(async (resume: unknown) => {
          resumes.push({ instanceId: String(instanceId), resume });
        }),
      }),
    },
    ...overrides,
  };
  return { env: env as unknown as Env, sends, resumes };
}

describe("routeInboundEvent (queue class fan-out)", () => {
  const eventOf = (type: string) => ({ event_id: `e-${type}`, type, instance_id: "inst-1", message: { text: "x", session_id: "s" } }) as never as InboundEvent;

  it("routes interactive callback_query onto CHAT_QUEUE (like message)", () => {
    const { env } = makeEnv();
    routeInboundEvent(env, eventOf("callback_query"));
    expect(env.CHAT_QUEUE.send).toHaveBeenCalledOnce();
    expect(env.TRIGGER_QUEUE.send).not.toHaveBeenCalled();
    expect(env.WEBHOOK_QUEUE.send).not.toHaveBeenCalled();
  });

  it("routes poll_answer votes onto CHAT_QUEUE (interactive, Tier 2)", () => {
    const { env } = makeEnv();
    routeInboundEvent(env, eventOf("poll_answer"));
    expect(env.CHAT_QUEUE.send).toHaveBeenCalledOnce();
    expect(env.TRIGGER_QUEUE.send).not.toHaveBeenCalled();
    expect(env.WEBHOOK_QUEUE.send).not.toHaveBeenCalled();
  });

  it("keeps message / webhook / trigger classes on their own queues", () => {
    const { env } = makeEnv();
    routeInboundEvent(env, eventOf("message"));
    expect(env.CHAT_QUEUE.send).toHaveBeenCalledOnce();

    const webhookEnv = makeEnv();
    routeInboundEvent(webhookEnv.env, eventOf("webhook"));
    expect(webhookEnv.env.WEBHOOK_QUEUE.send).toHaveBeenCalledOnce();
    expect(webhookEnv.env.CHAT_QUEUE.send).not.toHaveBeenCalled();

    const triggerEnv = makeEnv();
    routeInboundEvent(triggerEnv.env, eventOf("data_change"));
    expect(triggerEnv.env.TRIGGER_QUEUE.send).toHaveBeenCalledOnce();
    expect(triggerEnv.env.CHAT_QUEUE.send).not.toHaveBeenCalled();
  });
});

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

describe("POST /instances (trigger → instance wiring)", () => {
  /** Fresh provisioning spies for the poll + platform bindings. */
  function triggerEnv() {
    const provisions: PollConfig[] = [];
    const watches: DataWatch[] = [];
    const schedules: SchedulerTriggerConfig[] = [];
    const createFn = vi.fn(async () => undefined);
    const env = makeEnv({
      AGENT_WORKFLOW: {
        create: createFn,
        get: () => ({ sendEvent: vi.fn(async () => undefined) }),
      },
      POLL_TRIGGER: {
        idFromName: (name: string) => ({ tag: `poll:${name}` }),
        get: () => ({
          provision: vi.fn(async (cfg: PollConfig) => void provisions.push(cfg)),
        }),
      },
      SCHEDULER_TRIGGER: {
        idFromName: (name: string) => ({ tag: `sched:${name}` }),
        get: () => ({
          provision: vi.fn(async (cfg: SchedulerTriggerConfig) => void schedules.push(cfg)),
        }),
      },
      DATA_STORE: {
        idFromName: (name: string) => ({ tag: `ds:${name}` }),
        get: () => ({
          addWatch: vi.fn(async (w: DataWatch) => void watches.push(w)),
        }),
      },
    });
    return { env: env.env, provisions, watches, schedules, createFn };
  }

  const body = {
    agentId: "agent-1",
    instanceId: "inst-1",
    ownerId: "owner-1",
  };

  it("provisions a PollTrigger DO for data_change poll mode", async () => {
    const { env, provisions, watches } = triggerEnv();
    const res = await handleFetch(
      new Request("http://engine/instances", {
        method: "POST",
        body: JSON.stringify({
          ...body,
          graph: {
            nodes: [
              { id: "w", type: "trigger_data_change", position: { x: 0, y: 0 }, config: { connection: "pg", table: "users", watchMode: "poll", pollInterval: 30, changeType: "insert" } },
              { id: "run", type: "passthrough", position: { x: 0, y: 0 }, config: {} },
            ],
            edges: [],
          },
        }),
      }),
      env,
    );
    expect(res.status).toBe(201);
    expect(provisions).toHaveLength(1);
    expect(provisions[0]).toMatchObject({
      id: "inst-1:w",
      ownerId: "owner-1",
      connection: "pg",
      table: "users",
      intervalSeconds: 30,
      changeType: "insert",
      instanceId: "inst-1",
    });
    expect(watches).toHaveLength(0);
  });

  it("registers platform watches for data_change platform mode (aggregates per owner)", async () => {
    const { env, provisions, watches } = triggerEnv();
    const res = await handleFetch(
      new Request("http://engine/instances", {
        method: "POST",
        body: JSON.stringify({
          ...body,
          graph: {
            nodes: [
              { id: "a", type: "trigger_data_change", position: { x: 0, y: 0 }, config: { table: "leads" } },
              { id: "b", type: "trigger_data_change", position: { x: 0, y: 0 }, config: { connection: "platform", table: "orders", watchMode: "platform", changeType: "insert" } },
            ],
            edges: [],
          },
        }),
      }),
      env,
    );
    expect(res.status).toBe(201);
    expect(watches).toHaveLength(2);
    expect(watches[0]).toMatchObject({ tableName: "leads", instanceId: "inst-1", changeType: "any" });
    expect(watches[1]).toMatchObject({ tableName: "orders", changeType: "insert" });
    expect(provisions).toHaveLength(0);
  });

  it("creates the instance without provisioning for webhook/plain flows (API owns webhooks)", async () => {
    const { env, provisions, watches, createFn } = triggerEnv();
    const res = await handleFetch(
      new Request("http://engine/instances", {
        method: "POST",
        body: JSON.stringify({
          ...body,
          graph: {
            nodes: [{ id: "h", type: "trigger_http_webhook", position: { x: 0, y: 0 }, config: { path: "/hook" } }],
            edges: [],
          },
        }),
      }),
      env,
    );
    expect(res.status).toBe(201);
    expect(createFn).toHaveBeenCalledTimes(1);
    expect(provisions).toHaveLength(0);
    expect(watches).toHaveLength(0);
  });

  it("provisions a SchedulerTrigger DO for trigger_scheduler (cron + fireAt)", async () => {
    const { env, provisions, watches, schedules } = triggerEnv();
    const res = await handleFetch(
      new Request("http://engine/instances", {
        method: "POST",
        body: JSON.stringify({
          ...body,
          graph: {
            nodes: [
              { id: "s1", type: "trigger_scheduler", position: { x: 0, y: 0 }, config: { mode: "cron", cron: "0 9 * * *" } },
              { id: "s2", type: "trigger_scheduler", position: { x: 0, y: 0 }, config: { mode: "fireAt", fireAt: 1778_000_000_000, timezone: "America/New_York" } },
            ],
            edges: [],
          },
        }),
      }),
      env,
    );
    expect(res.status).toBe(201);
    expect(schedules).toHaveLength(2);
    expect(schedules[0]).toMatchObject({
      triggerKey: "inst-1:s1",
      instanceId: "inst-1",
      mode: "cron",
      cron: "0 9 * * *",
    });
    expect(schedules[1]).toMatchObject({ triggerKey: "inst-1:s2", mode: "fireAt", fireAt: 1778_000_000_000 });
    expect(provisions).toHaveLength(0);
    expect(watches).toHaveLength(0);
  });

  it("tolerates a malformed graph (no trigger wiring, instance still created)", async () => {
    const { env, provisions, watches, createFn } = triggerEnv();
    const res = await handleFetch(
      new Request("http://engine/instances", {
        method: "POST",
        body: JSON.stringify({ ...body, graph: { not: "a flow graph" } }),
      }),
      env,
    );
    expect(res.status).toBe(201);
    expect(createFn).toHaveBeenCalledTimes(1);
    expect(provisions).toHaveLength(0);
    expect(watches).toHaveLength(0);
  });

  it("rotates a terminal deploy instance onto a fresh id when deploy-params are cached", async () => {
    const provisions: PollConfig[] = [];
    const createFn = vi.fn(async () => undefined);
    const env = makeEnv({
      AGENT_WORKFLOW: {
        create: createFn,
        get: () => ({
          status: vi.fn(async () => ({ status: "errored" })),
          sendEvent: vi.fn(async () => undefined),
        }),
      },
      POLL_TRIGGER: {
        idFromName: (name: string) => ({ tag: `poll:${name}` }),
        get: () => ({
          provision: vi.fn(async (cfg: PollConfig) => void provisions.push(cfg)),
        }),
      },
      SCHEDULER_TRIGGER: {
        idFromName: () => ({ tag: "s" }),
        get: () => ({ provision: vi.fn(async () => {}) }),
      },
      DATA_STORE: {
        idFromName: () => ({ tag: "d" }),
        get: () => ({ addWatch: vi.fn(async () => {}) }),
      },
    }).env;
    // Seed the deploy-params snapshot so the rotation knows what to revive.
    await env.SESSION_STATE.put(
      "instanceParams:inst-terminal",
      JSON.stringify({ agentId: "a1", graph: { nodes: [] }, ownerId: "o1" }),
    );
    const res = await handleFetch(
      new Request("http://engine/instances", {
        method: "POST",
        body: JSON.stringify({
          agentId: "a1",
          instanceId: "inst-terminal",
          ownerId: "o1",
          mode: "resume_or_create",
          graph: { nodes: [] },
        }),
      }),
      env,
    );
    const json = (await res.json()) as { ok: boolean; instanceId: string; resumed: boolean };
    expect(res.status).toBe(200);
    expect(json.resumed).toBe(true);
    expect(json.instanceId).toBe("inst-terminal-r0");
    expect(createFn).toHaveBeenCalledTimes(1);
    expect(createFn.mock.calls[0][0].id).toBe("inst-terminal-r0");
    expect(await env.SESSION_STATE.get("instanceAlias:inst-terminal")).toBe("inst-terminal-r0");
    expect(await env.SESSION_STATE.get("instanceRot:inst-terminal")).toBe("1");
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
      payload: { event_id: "ev-1", type: "message", channel: "web-chat", message, payload: undefined, timestamp: "t" },
    });
  });

  it("stamps ownerId/agentId from the deploy-params snapshot on resumed payloads", async () => {
    const { env, resumes } = makeEnv();
    // Resumed turns must keep the owner/flow stamp — the runs spine tenant
    // filter reads it off the payload (rows with NULL owner are invisible).
    await env.SESSION_STATE.put(
      "instanceParams:inst-1",
      JSON.stringify({ agentId: "a1", graph: { nodes: [] }, ownerId: "o1" }),
    );
    await queueMessages(
      {
        messages: [
          { body: { event_id: "ev-own", instance_id: "inst-1", type: "message", channel: "web-chat", message: { session_id: "s", sender: "User", text: "hi" }, timestamp: "t" } },
        ],
      } as unknown as Parameters<typeof queueMessages>[0],
      env,
    );
    expect(resumes).toHaveLength(1);
    const resume = resumes[0].resume as { payload: Record<string, unknown> };
    expect(resume.payload).toMatchObject({ ownerId: "o1", agentId: "a1" });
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

  it("drops an inbound for a terminal (complete) instance — no create", async () => {
    const createFn = vi.fn(async () => undefined);
    const env = makeEnv({
      AGENT_WORKFLOW: {
        create: createFn,
        get: () => ({ status: vi.fn(async () => ({ status: "complete" })), sendEvent: vi.fn(async () => undefined) }),
      },
    }).env;
    await queueMessages(
      { messages: [{ body: { event_id: "ev-x", instance_id: "flow-agent-1", type: "message", timestamp: "t" } }] } as unknown as Parameters<typeof queueMessages>[0],
      env,
    );
    expect(createFn).not.toHaveBeenCalled();
  });

  it("resumes a running instance (first inbound during the initial run is buffered)", async () => {
    const sendEventFn = vi.fn(async () => undefined);
    const createFn = vi.fn(async () => undefined);
    const env = makeEnv({
      AGENT_WORKFLOW: {
        create: createFn,
        get: () => ({ status: vi.fn(async () => ({ status: "running" })), sendEvent: sendEventFn }),
      },
    }).env;
    await queueMessages(
      { messages: [{ body: { event_id: "ev-r", instance_id: "flow-agent-1", channel: "telegram", message: { session_id: "tg:1", text: "hi", sender: "User" }, type: "message", timestamp: "t" } }] } as unknown as Parameters<typeof queueMessages>[0],
      env,
    );
    expect(sendEventFn).toHaveBeenCalledTimes(1);
    expect(createFn).not.toHaveBeenCalled();
  });

  it("drops when sendEvent hits in_finite_state (instance completed mid-flight)", async () => {
    const createFn = vi.fn(async () => undefined);
    const env = makeEnv({
      AGENT_WORKFLOW: {
        create: createFn,
        get: () => ({
          status: vi.fn(async () => ({ status: "running" })),
          sendEvent: vi.fn(async () => {
            throw new Error("(instance.in_finite_state) Instance reached a finite state, cannot send events to it");
          }),
        }),
      },
    }).env;
    await queueMessages(
      { messages: [{ body: { event_id: "ev-t", instance_id: "flow-agent-1", channel: "telegram", message: { session_id: "tg:1", text: "hi", sender: "User" }, type: "message", timestamp: "t" } }] } as unknown as Parameters<typeof queueMessages>[0],
      env,
    );
    expect(createFn).not.toHaveBeenCalled();
  });

  it("revives a terminal deploy instance on a fresh id and aliases the chat to it", async () => {
    const createFn = vi.fn(async () => undefined);
    const env = makeEnv({
      AGENT_WORKFLOW: {
        create: createFn,
        get: (instanceId: string) => ({
          status: vi.fn(async () => ({ status: "errored" })),
          sendEvent: vi.fn(async () => undefined),
        }),
      },
    }).env;
    // Deploy-params snapshot exists (parked chat flow): revival is possible.
    await env.SESSION_STATE.put("instanceParams:flow-agent-1", JSON.stringify({ agentId: "a1", graph: { nodes: [] }, ownerId: "o1" }));
    await queueMessages(
      { messages: [{ body: { event_id: "ev-x", instance_id: "flow-agent-1", channel: "telegram", message: { session_id: "tg:1", text: "hi", sender: "User" }, type: "message", timestamp: "t" } }] } as unknown as Parameters<typeof queueMessages>[0],
      env,
    );
    // Fresh instance created under a rotated id (terminal ids can't be reused).
    expect(createFn).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "flow-agent-1-r0",
        params: expect.objectContaining({ agentId: "a1", instanceId: "flow-agent-1-r0", ownerId: "o1", instanceMode: "deploy" }),
      }),
    );
    // The chat is re-pointed at the revived instance and the rotation advances.
    expect(await env.SESSION_STATE.get("instanceAlias:flow-agent-1")).toBe("flow-agent-1-r0");
    expect(await env.SESSION_STATE.get("instanceRot:flow-agent-1")).toBe("1");
  });

  it("routes subsequent inbounds straight to the aliased (revived) instance", async () => {
    const createFn = vi.fn(async () => undefined);
    const seenIds: string[] = [];
    const sends: string[] = [];
    const env = makeEnv({
      AGENT_WORKFLOW: {
        create: createFn,
        get: (instanceId: string) => {
          seenIds.push(String(instanceId));
          return {
            status: vi.fn(async () => ({ status: "waiting" })),
            sendEvent: vi.fn(async () => {
              sends.push(String(instanceId));
            }),
          };
        },
      },
    }).env;
    await env.SESSION_STATE.put("instanceAlias:flow-agent-1", "flow-agent-1-r0");
    await env.SESSION_STATE.put("instanceParams:flow-agent-1", JSON.stringify({ agentId: "a1", graph: { nodes: [] }, ownerId: "o1" }));
    await queueMessages(
      { messages: [{ body: { event_id: "ev-a", instance_id: "flow-agent-1", channel: "telegram", message: { session_id: "tg:1", text: "hello", sender: "User" }, type: "message", timestamp: "t" } }] } as unknown as Parameters<typeof queueMessages>[0],
      env,
    );
    expect(seenIds).toEqual(["flow-agent-1-r0"]);
    expect(sends).toEqual(["flow-agent-1-r0"]);
    expect(createFn).not.toHaveBeenCalled();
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

describe("POST /instances resume-or-create + instance control", () => {
  const body = {
    agentId: "agent-1",
    instanceId: "flow:agent-1",
    ownerId: "owner-1",
    graph: { nodes: [], edges: [] },
  };

  it("resumes an existing waiting instance without creating a duplicate", async () => {
    const statusFn = vi.fn(async () => ({ status: "waiting" }));
    const sendEventFn = vi.fn(async () => undefined);
    const createFn = vi.fn(async () => undefined);
    const env = makeEnv({
      AGENT_WORKFLOW: {
        create: createFn,
        get: () => ({ status: statusFn, sendEvent: sendEventFn }),
      },
    });
    const res = await handleFetch(
      new Request("http://engine/instances", {
        method: "POST",
        body: JSON.stringify({ ...body, mode: "resume_or_create", initialInput: { hello: 1 } }),
      }),
      env.env,
    );
    expect(res.status).toBe(200);
    expect(createFn).not.toHaveBeenCalled();
    expect(statusFn).toHaveBeenCalled();
    expect(sendEventFn).toHaveBeenCalled();
  });

  it("creates when resume_or_create finds no existing instance", async () => {
    const createFn = vi.fn(async () => undefined);
    const env = makeEnv({
      AGENT_WORKFLOW: {
        create: createFn,
        get: () => ({ status: vi.fn(async () => { throw new Error("not found"); }) }),
      },
    });
    const res = await handleFetch(
      new Request("http://engine/instances", {
        method: "POST",
        body: JSON.stringify({ ...body, mode: "resume_or_create" }),
      }),
      env.env,
    );
    expect(res.status).toBe(201);
    expect(createFn).toHaveBeenCalled();
    expect(createFn).toHaveBeenCalledWith(expect.objectContaining({ params: expect.objectContaining({ instanceMode: "deploy" }) }));
  });

  it("create mode always creates (editor Run semantics)", async () => {
    const createFn = vi.fn(async () => undefined);
    const statusFn = vi.fn(async () => ({ status: "waiting" }));
    const env = makeEnv({
      AGENT_WORKFLOW: {
        create: createFn,
        get: () => ({ status: statusFn }),
      },
    });
    const res = await handleFetch(
      new Request("http://engine/instances", {
        method: "POST",
        body: JSON.stringify({ ...body, mode: "create" }),
      }),
      env.env,
    );
    expect(res.status).toBe(201);
    expect(createFn).toHaveBeenCalled();
    expect(createFn).toHaveBeenCalledWith(expect.objectContaining({ params: expect.objectContaining({ instanceMode: "test" }) }));
  });

  it("PATCH /instances/:id pause calls the workflow pause()", async () => {
    const pauseFn = vi.fn(async () => undefined);
    const statusFn = vi.fn(async () => ({ status: "paused" }));
    const env = makeEnv({
      AGENT_WORKFLOW: {
        get: () => ({ pause: pauseFn, status: statusFn }),
      },
    });
    const res = await handleFetch(
      new Request("http://engine/instances/flow:agent-1", {
        method: "PATCH",
        body: JSON.stringify({ action: "pause" }),
      }),
      env.env,
    );
    expect(res.status).toBe(200);
    expect(pauseFn).toHaveBeenCalled();
  });

  it("PATCH /instances/:id terminate calls the workflow terminate()", async () => {
    const terminateFn = vi.fn(async () => undefined);
    const statusFn = vi.fn(async () => ({ status: "terminated" }));
    const env = makeEnv({
      AGENT_WORKFLOW: {
        get: () => ({ terminate: terminateFn, status: statusFn }),
      },
    });
    const res = await handleFetch(
      new Request("http://engine/instances/flow:agent-1", {
        method: "PATCH",
        body: JSON.stringify({ action: "terminate" }),
      }),
      env.env,
    );
    expect(res.status).toBe(200);
    expect(terminateFn).toHaveBeenCalled();
  });

  it("PATCH rejects an unknown action", async () => {
    const env = makeEnv({});
    const res = await handleFetch(
      new Request("http://engine/instances/flow:agent-1", {
        method: "PATCH",
        body: JSON.stringify({ action: "explode" }),
      }),
      env.env,
    );
    expect(res.status).toBe(400);
  });

  it("PATCH returns 404 for a missing instance", async () => {
    const env = makeEnv({
      AGENT_WORKFLOW: {
        get: () => { throw new Error("not found"); },
      },
    });
    const res = await handleFetch(
      new Request("http://engine/instances/nope", {
        method: "PATCH",
        body: JSON.stringify({ action: "pause" }),
      }),
      env.env,
    );
    expect(res.status).toBe(404);
  });
});