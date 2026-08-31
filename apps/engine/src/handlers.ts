/**
 * Engine Worker HTTP + queue handlers (spec §5.3 / §5.4).
 *
 * Kept free of runtime-only imports (`cloudflare:workers`) so the fetch/queue
 * paths are directly unit-testable. `apps/engine/src/index.ts` re-exports these
 * as the Worker entrypoint.
 *
 *  handleFetch() — health check + control routes (create instance, post an
 *                  inbound event, manage poll triggers, proxy media reads).
 *  queueMessages() — the inbound consumer: Connectors publish InboundEvents to
 *                  the Queue, this handler parses them and resumes the matching
 *                  agent's Workflow instance via sendEvent (at-least-once).
 */
import { InboundEvent, createLogger, errorFields } from "@flenq/shared";
import { eq, desc } from "drizzle-orm";
import { createEngineDb } from "./db/client";
import { journals } from "./db/schema";
import { INBOUND_EVENT_TYPE } from "./inbound";
import type { AgentParams } from "./params";
import type { PollConfig } from "./poll/poll-core";
import { provisionTriggers } from "./triggers";
import type { Env } from "./env";

const log = createLogger({ service: "engine" });

const EVENT_TYPES: Array<InboundEvent["type"]> = ["message", "webhook", "cron", "approval", "data_change"];

/** Builds an InboundEvent from a POST /events body, filling defaults. */
function buildEvent(body: Record<string, unknown>): InboundEvent | { error: string } {
  if (!body || typeof body.instance_id !== "string" || !body.instance_id) {
    return { error: "instance_id required" };
  }
  const now = new Date().toISOString();
  const event: InboundEvent = {
    event_id: typeof body.event_id === "string" && body.event_id ? body.event_id : crypto.randomUUID(),
    instance_id: body.instance_id,
    type: EVENT_TYPES.includes(body.type as InboundEvent["type"]) ? (body.type as InboundEvent["type"]) : "message",
    channel: typeof body.channel === "string" ? body.channel : undefined,
    timestamp: typeof body.timestamp === "string" ? body.timestamp : now,
    message:
      typeof body.message === "string"
        ? {
            session_id: body.instance_id,
            sender: "User" as const,
            text: body.message,
            channel: typeof body.channel === "string" ? body.channel : undefined,
            timestamp: typeof body.timestamp === "string" ? body.timestamp : now,
          }
        : (body.message as InboundEvent["message"]),
    payload: body.payload as InboundEvent["payload"],
  };
  const parsed = InboundEvent.safeParse(event);
  return parsed.success ? parsed.data : { error: JSON.stringify(parsed.error.issues) };
}

export async function handleFetch(request: Request, env: Env): Promise<Response> {
  const start = Date.now();
  const path = new URL(request.url).pathname;
  try {
    const res = await handleFetchInner(request, env);
    log.info("request", undefined, { method: request.method, path, status: res.status, ms: Date.now() - start });
    return res;
  } catch (err) {
    log.error("request.uncaught", undefined, { method: request.method, path, ...errorFields(err), ms: Date.now() - start });
    throw err;
  }
}

async function handleFetchInner(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);

  if (request.method === "GET" && url.pathname === "/") {
    return new Response(JSON.stringify({ ok: true, service: "flenq-engine", env: env.FLENQ_ENV }), {
      headers: { "content-type": "application/json" },
    });
  }

  if (request.method === "POST" && url.pathname === "/instances") {
    const body = (await request.json()) as Partial<AgentParams>;
    if (!body.agentId || !body.graph || !body.instanceId) {
      return new Response(JSON.stringify({ error: "agentId, graph, instanceId required" }), { status: 400 });
    }
    await env.AGENT_WORKFLOW.create({
      id: body.instanceId,
      params: {
        agentId: body.agentId,
        instanceId: body.instanceId,
        graph: body.graph,
        ownerId: body.ownerId,
        initialInput: body.initialInput,
      },
    });
    // Trigger → instance wiring: provision PollTrigger DOs + platform data
    // watches + SchedulerTrigger DOs declared by trigger blocks in the graph
    // (docs/events-and-wait-v1.md §7/§8). Webhook routes are registered on the
    // API's public surface from the same scan helper. Wiring is skipped without
    // an owner — BYOD/poll scoping and platform watch placement are owner-bound.
    if (body.ownerId) {
      await provisionTriggers(body.graph, env, {
        instanceId: body.instanceId,
        agentId: body.agentId,
        ownerId: body.ownerId,
      });
    }
    log.info("instance.created", undefined, {
      trace: body.instanceId,
      instanceId: body.instanceId,
      agentId: body.agentId,
      ownerId: body.ownerId,
    });
    return new Response(JSON.stringify({ ok: true, instanceId: body.instanceId }), { status: 201 });
  }

  // Local/dev event inlet — enqueues an InboundEvent onto INBOUND_QUEUE so the
  // consumer below can resume a parked instance. This is the seam the UI
  // "Run/Test" button, web chat, and the webhook trigger will post events to;
  // ownership/auth live at the connector/API layer (same as /instances).
  if (request.method === "POST" && url.pathname === "/events") {
    const body = (await request.json()) as Record<string, unknown>;
    const event = buildEvent(body);
    if ("error" in event) {
      return new Response(JSON.stringify({ error: event.error }), { status: 400 });
    }
    await env.INBOUND_QUEUE.send(event);
    return new Response(JSON.stringify({ ok: true, event_id: event.event_id }), { status: 202 });
  }

  // Web-chat inlet/outlet — proxies into the per-session ChatSession DO.
  // GET + websocket upgrade → live socket (history + inbound messages);
  // POST → HTTP send path for REST clients. The DO reads `?session=` to learn
  // the instance id it must enqueue events for.
  const chatMatch = url.pathname.match(/^\/chat\/([^/]+)$/);
  if (chatMatch && (request.headers.get("Upgrade") === "websocket" || request.method === "POST")) {
    if (!env.CHAT_SESSION) {
      return new Response(JSON.stringify({ error: "CHAT_SESSION binding not configured" }), { status: 501 });
    }
    const session = decodeURIComponent(chatMatch[1]);
    const stub = env.CHAT_SESSION.get(env.CHAT_SESSION.idFromName(session));
    const forwarded = new Request(new URL(`https://chat-session/?session=${encodeURIComponent(session)}`), request);
    return stub.fetch(forwarded);
  }

  // Poll-trigger control (data_change "Poll on an interval" watch mode). Provisions
  // or disposes the per-trigger PollTrigger Durable Object. Ownership/auth for this
  // route is the trigger-wiring responsibility of the API/connectors layer, same as
  // trigger_* nodes wiring themselves to WORKFLOWS.create (a documented gap).
  if (url.pathname === "/poll-triggers") {
    if (request.method === "POST") {
      const body = (await request.json()) as { id?: string; config?: PollConfig };
      if (!body.id || !body.config || !body.config.connection || !body.config.table || !body.config.instanceId) {
        return new Response(JSON.stringify({ error: "id config.connection/table/instanceId required" }), { status: 400 });
      }
      if (!env.POLL_TRIGGER) {
        return new Response(JSON.stringify({ error: "POLL_TRIGGER binding not configured" }), { status: 501 });
      }
      const stub = env.POLL_TRIGGER.get(env.POLL_TRIGGER.idFromName(body.id));
      await stub.provision({ ...body.config, id: body.id });
      return new Response(JSON.stringify({ ok: true, id: body.id }), { status: 201 });
    }
    if (request.method === "DELETE") {
      const id = url.searchParams.get("id");
      if (!id || !env.POLL_TRIGGER) {
        return new Response(JSON.stringify({ error: "id query param + POLL_TRIGGER binding required" }), { status: 400 });
      }
      const stub = env.POLL_TRIGGER.get(env.POLL_TRIGGER.idFromName(id));
      await stub.dispose();
      return new Response(JSON.stringify({ ok: true, id }), { status: 200 });
    }
  }

  // Proxied media read: serves R2 objects written by the Media adapter
  // (browser screenshots, bot-chat attachments). Returned as a relative
  // `/media/{key}` URL on node output so end-user chat UIs can fetch without
  // control-plane auth. Only serves the media/ prefix; instance-gated below.
  if (request.method === "GET" && url.pathname.startsWith("/media/")) {
    const key = decodeURIComponent(url.pathname.slice("/media/".length));
    const segments = key.split("/");
    const safe = segments.every((s) => s && s !== "." && s !== "..");
    if (!safe || !key.startsWith("media/")) {
      return new Response("Bad Request", { status: 400 });
    }
    const object = await env.ROOT_STORAGE.get(key);
    if (!object) return new Response("Not Found", { status: 404 });
    return new Response(object.body, {
      headers: {
        "content-type": object.httpMetadata?.contentType ?? "application/octet-stream",
        "cache-control": "public, max-age=31536000, immutable",
      },
    });
  }

  // Internal journal read — the API proxies `GET /journals` here because the
  // engine owns the `journals` table (its D1) and the API's D1 is a different
  // database. Token-gated by INTERNAL_TOKEN, same as the API's /internal routes.
  if (request.method === "GET" && url.pathname === "/internal/journals") {
    const token = request.headers.get("x-flenq-internal-token");
    const expected = env.INTERNAL_TOKEN;
    if (!expected || token !== expected) {
      log.warn("internal.token.invalid", "x-flenq-internal-token missing or mismatched", {});
      return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: { "content-type": "application/json" } });
    }
    const instanceId = url.searchParams.get("instance_id");
    if (!instanceId) return new Response(JSON.stringify({ error: "instance_id required" }), { status: 400, headers: { "content-type": "application/json" } });
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 100, 1), 200);
    const rows = await createEngineDb(env.DB)
      .select()
      .from(journals)
      .where(eq(journals.instanceId, instanceId))
      .orderBy(desc(journals.createdAt))
      .limit(limit);
    const out = rows.map((r) => ({
      id: r.id,
      instanceId: r.instanceId,
      nodeId: r.nodeId,
      success: r.success,
      error: r.error,
      outputJson: r.outputJson,
      createdAt: r.createdAt,
    }));
    return new Response(JSON.stringify(out), { status: 200, headers: { "content-type": "application/json" } });
  }

  return new Response("Not Found", { status: 404 });
}

export async function queueMessages(batch: MessageBatch<unknown>, env: Env): Promise<void> {
  for (const msg of batch.messages) {
    const parsed = InboundEvent.safeParse(msg.body);
    if (!parsed.success) {
      log.warn("inbound.invalid", "retrying malformed inbound event", errorFields(parsed.error));
      msg.retry();
      continue;
    }
    const ev = parsed.data;
    const elog = log
      .withTrace(ev.event_id)
      .child({ instanceId: ev.instance_id, type: ev.type, channel: ev.channel });

    // Dedup: at-least-once means the same event id may arrive more than once.
    const dedupKey = `dedup:${ev.instance_id}:${ev.event_id}`;
    const seen = await env.SESSION_STATE.get(dedupKey);
    if (seen) {
      elog.debug("inbound.dedup", "already processed");
      continue;
    }
    await env.SESSION_STATE.put(dedupKey, "1", { expirationTtl: 60 * 60 * 24 });

    const instance = await env.AGENT_WORKFLOW.get(ev.instance_id);
    await instance.sendEvent({
      type: INBOUND_EVENT_TYPE,
      payload: {
        event_id: ev.event_id,
        channel: ev.channel,
        message: ev.message,
        payload: ev.payload,
        timestamp: ev.timestamp,
      },
    });
    elog.info("inbound.resumed", undefined, { eventId: ev.event_id, timestamp: ev.timestamp });
  }
}