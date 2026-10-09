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
 *                  Deployed flows park forever (see AgentWorkflow), so the
 *                  instance is always waiting and every inbound is a plain resume.
 */
import { InboundEvent, MediaKind, createLogger, errorFields, kindFor } from "@flenq/shared";
import { fireAlert } from "@flenq/observability";
import { and, asc, desc, eq, gt, gte, sql } from "drizzle-orm";
import { INBOUND_ALERT_MIN_ATTEMPTS, alertQueueName, consumeAlerts } from "./alerts";
import { createEngineDb } from "./db/client";
import { dbEvents, journals, runs } from "./db/schema";
import { recordDbEvent } from "./dbEvents";
import { INBOUND_EVENT_TYPE, routeInboundEvent } from "./inbound";
import type { AgentParams } from "./params";
import type { PollConfig } from "./poll/poll-core";
import { provisionTriggers } from "./triggers";
import type { Env } from "./env";
import { ALLOWED_CONTENT_TYPES_SET, maxBytesForContentType, storageAdapter } from "./adapters/storage";
import { generateChatTitle, titleExcerpt } from "./chat-title";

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

/** KV key prefix for the deploy-params snapshot (instance id → graph/agent/owner). */
const INSTANCE_PARAMS_PREFIX = "instanceParams:";

/** Persist the deploy snapshot (instance id → graph/agent/owner/park). Parked deployed
 *  flows keep this as their provisioning blueprint — the rotation escape valve
 *  (terminate + fresh id) consumes it to re-create a run with a new instance id.
 *  Editor test runs (`instanceMode: "test"`) are one-shot and skip the cache. */
async function cacheInstanceParams(env: Env, instanceId: string, params: { agentId: string; graph: Record<string, unknown>; ownerId?: string; parkTimeout?: string }): Promise<void> {
  await env.SESSION_STATE.put(`${INSTANCE_PARAMS_PREFIX}${instanceId}`, JSON.stringify(params));
}

/**
 * Rotation escape valve for a burnt (terminal) deploy instance. Cloudflare never
 * lets us re-use a terminal workflow id, so instead of failing we rotate onto a
 * FRESH id derived from the canonical one, re-provision triggers from the params
 * snapshot, and re-point the chat at it via a persistent `instanceAlias:<id>`
 * KV mapping (with an `instanceRot:<id>` counter so rotations always move to a
 * never-used id). Both the queue consumer and the POST /instances deploy path
 * use this, so a redeploy collision self-heals instead of going dark.
 */
async function reviveTerminalInstance(env: Env, targetId: string, cached: { agentId: string; graph: Record<string, unknown>; ownerId?: string; parkTimeout?: string }): Promise<string> {
  const rot = Number((await env.SESSION_STATE.get(`instanceRot:${targetId}`)) ?? "0");
  const suffix = `-r${rot}`;
  const base = targetId.length + suffix.length > 64 ? targetId.slice(0, 64 - suffix.length) : targetId;
  const newId = `${base}${suffix}`;
  const params: AgentParams = {
    agentId: cached.agentId,
    instanceId: newId,
    graph: cached.graph,
    ownerId: cached.ownerId,
    instanceMode: "deploy",
    ...(cached.parkTimeout ? { parkTimeout: cached.parkTimeout } : {}),
  };
  await env.AGENT_WORKFLOW.create({ id: newId, params });
  if (cached.ownerId) {
    await provisionTriggers(
      cached.graph,
      env,
      { instanceId: newId, agentId: cached.agentId, ownerId: cached.ownerId },
      { instanceMode: "deploy" },
    );
  }
  await cacheInstanceParams(env, newId, cached);
  await env.SESSION_STATE.put(`instanceAlias:${targetId}`, newId);
  await env.SESSION_STATE.put(`instanceRot:${targetId}`, String(rot + 1));
  return newId;
}

/** True when Workflows reports the instance already reached a finite state
 *  (`in_finite_state` on send, `cannot send events` on paused/terminal). */
function isTerminalError(msg: string): boolean {
  return msg.includes("in_finite_state") || msg.includes("cannot send events");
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

  // Voice flow-builder agent (docs/voice-builder-v1.md). Reached by the web
  // client's useVoiceAgent at `/agents/flenq-builder/{userId}:{flowId}`; the
  // agents SDK resolves the named BuilderVoiceSession DO and starts the WS
  // upgrade. Deferred-imported so the base handler bundle stays lean.
  if (url.pathname.startsWith("/agents/flenq-builder")) {
    const { routeAgentRequest } = await import("agents");
    return (await routeAgentRequest(request, env as never)) ?? new Response("Not found", { status: 404 });
  }

  if (request.method === "GET" && url.pathname === "/") {
    return new Response(JSON.stringify({ ok: true, service: "flenq-engine", env: env.FLENQ_ENV }), {
      headers: { "content-type": "application/json" },
    });
  }

  if (request.method === "POST" && url.pathname === "/instances") {
    const body = (await request.json()) as Partial<AgentParams> & {
      mode?: "create" | "resume_or_create";
      sessionId?: string;
      instanceMode?: "test" | "deploy";
    };
    if (!body.agentId || !body.graph || !body.instanceId) {
      return new Response(JSON.stringify({ error: "agentId, graph, instanceId required" }), { status: 400 });
    }
    // Resume-or-create (deploy semantics): if the instance already exists and is
    // alive (waiting/running/paused), reuse it — re-provision triggers idempotently
    // and deliver the initial input as an event instead of spawning a duplicate.
    // Editor Run passes `mode: "create"` for a fresh testing instance.
    const mode = body.mode ?? "create";
    // Test vs deploy: the API passes the authoritative instanceMode (it knows the
    // editor Run mode). Fall back to deriving from `mode` when absent — editor Run
    // ("create") is a canvas test; everything else is a deploy.
    const instanceMode: "test" | "deploy" = body.instanceMode ?? (mode === "create" ? "test" : "deploy");
    let resumed = false;
    let liveInstanceId = body.instanceId;
    if (mode === "resume_or_create") {
      // The chat may already be aliased to a rotated (revived) instance — route
      // the status check at the live id, never the stale canonical one.
      const alias = await env.SESSION_STATE.get(`instanceAlias:${body.instanceId}`);
      const targetId = (alias as string | null) ?? body.instanceId;
      let existing: Awaited<ReturnType<Env["AGENT_WORKFLOW"]["get"]>> | null = null;
      try {
        existing = await env.AGENT_WORKFLOW.get(targetId);
      } catch {
        existing = null;
      }
      let status: { status: string } | null = null;
      if (existing) {
        try {
          status = await existing.status();
        } catch {
          status = null;
        }
      }
      const terminal = !existing || !status || ["complete", "terminated", "errored"].includes(status.status);
      if (!terminal) {
        resumed = true;
        liveInstanceId = targetId;
        if (body.ownerId) {
          await provisionTriggers(body.graph, env, {
            instanceId: targetId,
            agentId: body.agentId,
            ownerId: body.ownerId,
          }, { instanceMode });
        }
        // Deliver the initial input as an inbound event so a resumed instance
        // wakes and runs the new input through the graph.
        if (body.initialInput && status!.status === "waiting") {
          await existing!.sendEvent({
            type: INBOUND_EVENT_TYPE,
            // Owner/flow stamp — resumed turns keep tenant scoping on the runs
            // spine (same contract as the queue consumer's payload).
            payload: {
              event_id: crypto.randomUUID(),
              channel: "resume",
              payload: body.initialInput,
              timestamp: new Date().toISOString(),
              ...(body.ownerId ? { ownerId: body.ownerId } : {}),
              ...(body.agentId ? { agentId: body.agentId } : {}),
            },
          });
        }
      } else if (body.instanceId === targetId) {
        // Terminal/missing and un-aliased: try the rotation from the deploy
        // snapshot. First-ever deploys have no snapshot and legitimately fall
        // through to the fresh `create` below; redeploy collisions rotate.
        const cached = JSON.parse(
          (await env.SESSION_STATE.get(`${INSTANCE_PARAMS_PREFIX}${body.instanceId}`)) ?? "null",
        ) as { agentId: string; graph: Record<string, unknown>; ownerId?: string } | null;
        if (cached) {
          liveInstanceId = await reviveTerminalInstance(env, body.instanceId, cached);
          resumed = true;
          log.warn("instance.revived", "instance terminal — revived on a fresh instance id", {
            instanceId: body.instanceId,
            rotatedId: liveInstanceId,
          });
          if (body.initialInput && Object.keys(body.initialInput).length > 0) {
            const fresh = await env.AGENT_WORKFLOW.get(liveInstanceId);
            const st = await fresh.status();
            if (st.status === "waiting") {
              await fresh.sendEvent({
                type: INBOUND_EVENT_TYPE,
                // Owner/flow stamp (see the resume path above).
                payload: {
                  event_id: crypto.randomUUID(),
                  channel: "resume",
                  payload: body.initialInput,
                  timestamp: new Date().toISOString(),
                  ...(body.ownerId ? { ownerId: body.ownerId } : {}),
                  ...(body.agentId ? { agentId: body.agentId } : {}),
                },
              });
            }
          }
        }
      }
    }
    if (!resumed) {
      try {
        await env.AGENT_WORKFLOW.create({
          id: body.instanceId,
          params: {
            agentId: body.agentId,
            instanceId: body.instanceId,
            graph: body.graph,
            ownerId: body.ownerId,
            initialInput: body.initialInput,
            instanceMode,
            ...(body.parkTimeout ? { parkTimeout: body.parkTimeout } : {}),
          },
        });
      } catch (err) {
        // Concurrent create raced us — the instance exists now; treat as resumed.
        if (err instanceof Error && err.message.includes("already_exists")) {
          resumed = true;
        } else {
          throw err;
        }
      }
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
        }, { instanceMode });
      }
    }
    // Deploy-params cache for the inbound re-provision fallback: the queue
    // consumer re-creates terminal/missing instances from this snapshot when it
    // cannot sendEvent, so a completed flow still answers the next inbound.
    // Editor test runs (`instanceMode: "test"`) are one-shot and skip the cache.
    if (instanceMode !== "test") {
      await cacheInstanceParams(env, body.instanceId, {
        agentId: body.agentId,
        graph: body.graph,
        ownerId: body.ownerId,
        ...(body.parkTimeout ? { parkTimeout: body.parkTimeout } : {}),
      });
    }
    log.info(resumed ? "instance.resumed" : "instance.created", undefined, {
      trace: body.instanceId,
      instanceId: liveInstanceId,
      agentId: body.agentId,
      ownerId: body.ownerId,
      sessionId: body.sessionId,
      resumed,
    });
    return new Response(JSON.stringify({ ok: true, instanceId: liveInstanceId, resumed }), { status: resumed ? 200 : 201 });
  }

  // Instance control (workflow lifecycle API): pause / resume / terminate a live
  // instance. Called by the API control plane over the ENGINE service binding.
  // Maps 1:1 to the Workflow binding methods.
  const instanceMatch = url.pathname.match(/^\/instances\/([^/]+)$/);
  if (request.method === "PATCH" && instanceMatch) {
    const instanceId = decodeURIComponent(instanceMatch[1]);
    const body = (await request.json()) as { action?: "pause" | "resume" | "terminate" | "restart" };
    const action = body.action;
    if (!action || !["pause", "resume", "terminate", "restart"].includes(action)) {
      return new Response(JSON.stringify({ error: "action must be pause|resume|terminate|restart" }), { status: 400 });
    }
    let handle: Awaited<ReturnType<Env["AGENT_WORKFLOW"]["get"]>> | null = null;
    try {
      handle = await env.AGENT_WORKFLOW.get(instanceId);
    } catch {
      handle = null;
    }
    if (!handle) {
      return new Response(JSON.stringify({ error: "Instance not found" }), { status: 404 });
    }
    try {
      if (action === "pause") await handle.pause();
      else if (action === "resume") await handle.resume();
      else if (action === "terminate") await handle.terminate();
      else await handle.restart();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      log.warn("instance.control.failed", undefined, { instanceId, action, error: msg });
      return new Response(JSON.stringify({ error: `Instance ${action} failed: ${msg}` }), { status: 409 });
    }
    const status = await handle.status().catch(() => null);
    log.info("instance.control", undefined, { instanceId, action, status: status?.status });
    return new Response(JSON.stringify({ ok: true, instanceId, action, status: status?.status }), { status: 200 });
  }

  // Instance teardown (DELETE services): removes the deploy snapshot + rotation
  // pointers so a deleted flow can never be revived by the queue consumer.
  // Idempotent — safe to call after the Workflow is already gone.
  if (request.method === "DELETE" && instanceMatch) {
    const instanceId = decodeURIComponent(instanceMatch[1]);
    await env.SESSION_STATE.delete(`${INSTANCE_PARAMS_PREFIX}${instanceId}`);
    await env.SESSION_STATE.delete(`instanceAlias:${instanceId}`);
    await env.SESSION_STATE.delete(`instanceRot:${instanceId}`);
    log.info("instance.cache.cleared", undefined, { instanceId });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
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
    await routeInboundEvent(env, event);
    return new Response(JSON.stringify({ ok: true, event_id: event.event_id }), { status: 202 });
  }

  // Web-chat inlet/outlet — proxies into the per-session ChatSession DO.
  // GET + websocket upgrade → live socket (history + inbound messages);
  // POST → HTTP send path for REST clients. The DO reads `?session=` to learn
  // the instance id it must enqueue events for.
  const chatMatch = url.pathname.match(/^\/chat\/([^/]+)$/);
  const chatHistMatch = url.pathname.match(/^\/chat\/([^/]+)\/history$/);
  const isChatSocket = chatMatch && request.headers.get("Upgrade") === "websocket";
  const isChatPost = chatMatch && !chatHistMatch && request.method === "POST";
  const isChatHist = chatHistMatch && request.method === "GET";
  if (isChatSocket || isChatPost || isChatHist) {
    if (!env.CHAT_SESSION) {
      return new Response(JSON.stringify({ error: "CHAT_SESSION binding not configured" }), { status: 501 });
    }
    const session = decodeURIComponent((chatMatch ?? chatHistMatch)![1]);
    const stub = env.CHAT_SESSION.get(env.CHAT_SESSION.idFromName(session));
    const sub = isChatSocket ? "/" : isChatHist ? "/history" : "/message";
    const base = new URL(`https://chat-session${sub}`).toString();
    const fwdUrl = new URL(base);
    fwdUrl.searchParams.set("session", session);
    const forwarded = new Request(fwdUrl, request);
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

  // Scheduler-trigger control (`trigger_scheduler` cron/fireAt). Pauses, starts
  // (re-arms), or disposes the per-trigger SchedulerTrigger Durable Object — the
  // engine half of instance pause/resume/terminate, addressed by triggerKey.
  // Mirrors the /poll-triggers control route above.
  if (url.pathname === "/scheduler-triggers") {
    const id = url.searchParams.get("id");
    const action = request.method === "PATCH" ? url.searchParams.get("action") : undefined;
    if (!id || !env.SCHEDULER_TRIGGER) {
      return new Response(JSON.stringify({ error: "id query param + SCHEDULER_TRIGGER binding required" }), { status: 400 });
    }
    const stub = env.SCHEDULER_TRIGGER.get(env.SCHEDULER_TRIGGER.idFromName(id));
    if (request.method === "DELETE" || action === "dispose") {
      await stub.dispose();
      return new Response(JSON.stringify({ ok: true, id }), { status: 200 });
    }
    if (request.method === "PATCH" && action === "pause") {
      await stub.pause();
      return new Response(JSON.stringify({ ok: true, id, action: "pause" }), { status: 200 });
    }
    if (request.method === "PATCH" && action === "start") {
      const r = await stub.start();
      return new Response(JSON.stringify({ ok: true, id, action: "start", nextFireAt: r.nextFireAt }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: "unsupported action; use DELETE or PATCH ?action=pause|start|dispose" }), { status: 400 });
  }

  // Proxied media read: serves R2 objects written by the Media adapter
  // (browser screenshots, bot-chat attachments) and connector-inbound media
  // (telegram uploads). Returned as a relative `/media/{key}` URL on node
  // output so end-user chat UIs can fetch without control-plane auth. Serves
  // any path-safe key — media/..., telegram/..., etc.
  if (request.method === "GET" && url.pathname.startsWith("/media/")) {
    const key = decodeURIComponent(url.pathname.slice("/media/".length));
    const segments = key.split("/");
    const safe = segments.every((s) => s && s !== "." && s !== "..");
    if (!safe) {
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

  // User media upload: accepts a multipart `file` (browser FormData) or a raw
  // body with the content-type header. Validates against the storage allowlist
  // + per-kind size caps (§2), namespaces under the session/instance, and
  // returns a MediaAttachment so the client can attach it to the next message.
  if (request.method === "POST" && url.pathname === "/media/upload") {
    if (!env.ROOT_STORAGE) {
      return new Response(JSON.stringify({ error: "ROOT_STORAGE not configured" }), { status: 501, headers: { "content-type": "application/json" } });
    }
    let session = url.searchParams.get("session") ?? "";
    let contentType = (request.headers.get("content-type") ?? "").split(";")[0].trim();
    let name = url.searchParams.get("name") ?? "upload";
    let kindHint = url.searchParams.get("kind") ?? "";
    let bytes: ArrayBuffer;
    try {
      if (contentType.startsWith("multipart/form-data")) {
        const form = await request.formData();
        const file = form.get("file");
        if (!file || typeof (file as { arrayBuffer?: unknown }).arrayBuffer !== "function") {
          return new Response(JSON.stringify({ error: "multipart 'file' field required" }), { status: 400, headers: { "content-type": "application/json" } });
        }
        bytes = await (file as File).arrayBuffer();
        contentType = (file as File).type || "application/octet-stream";
        if ((file as File).name) name = (file as File).name;
        const s = form.get("session");
        if (typeof s === "string" && s) session = s;
        const k = form.get("kind");
        if (typeof k === "string" && k) kindHint = k;
      } else {
        bytes = await request.arrayBuffer();
        const xSession = request.headers.get("x-session");
        if (xSession) session = xSession;
      }
    } catch {
      return new Response(JSON.stringify({ error: "invalid upload body" }), { status: 400, headers: { "content-type": "application/json" } });
    }

    if (!bytes.byteLength) {
      return new Response(JSON.stringify({ error: "empty upload" }), { status: 400, headers: { "content-type": "application/json" } });
    }
    if (!ALLOWED_CONTENT_TYPES_SET.has(contentType)) {
      return new Response(JSON.stringify({ error: `Unsupported content type "${contentType}"` }), { status: 400, headers: { "content-type": "application/json" } });
    }
    const cap = maxBytesForContentType(contentType);
    if (bytes.byteLength > cap) {
      return new Response(JSON.stringify({ error: `Upload exceeds the ${cap} byte cap for ${contentType}` }), { status: 413, headers: { "content-type": "application/json" } });
    }

    const instanceId = url.searchParams.get("instance") ?? (session || undefined);
    try {
      const out = await storageAdapter(env.ROOT_STORAGE).put({
        key: crypto.randomUUID(),
        data: bytes,
        contentType,
        instanceId,
        sessionId: session || undefined,
        maxObjectBytes: cap,
      });
      const parsedKind = kindHint ? MediaKind.safeParse(kindHint) : { success: false as const, data: undefined };
      const kind = parsedKind.success ? parsedKind.data : kindFor(contentType, name);
      return new Response(JSON.stringify({ url: out.url, key: out.key, contentType: out.contentType, size: out.size, name, kind }), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    } catch (e) {
      log.warn("media.upload.failed", "media upload rejected", errorFields(e));
      const msg = e instanceof Error ? e.message : String(e);
      return new Response(JSON.stringify({ error: msg }), { status: 500, headers: { "content-type": "application/json" } });
    }
  }

  // AI chat-thread title (spec §4.3): the API calls this after a thread's first
  // exchange and the engine labels it with a fast Workers AI model. Token-gated
  // (same as the other /internal routes) so the inference can't be triggered
  // publicly. Best-effort — empty/invalid input or a model failure yields
  // `{ title: null }` and the API falls back to a deterministic title.
  if (request.method === "POST" && url.pathname === "/internal/chat-title") {
    const token = request.headers.get("x-flenq-internal-token");
    const expected = env.INTERNAL_TOKEN;
    if (!expected || token !== expected) {
      log.warn("internal.token.invalid", "x-flenq-internal-token missing or mismatched on chat-title", {});
      return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: { "content-type": "application/json" } });
    }
    const body = (await request.json().catch(() => null)) as { history?: Array<{ role?: string; text?: string }> } | null;
    const excerpt = titleExcerpt(body?.history ?? []);
    const title = await generateChatTitle(env, excerpt);
    return new Response(JSON.stringify({ title }), { status: 200, headers: { "content-type": "application/json" } });
  }

  // Internal journal read — the API proxies `GET /journals` here because the
  // engine owns the `journals` table (its D1) and the API's D1 is a different
  // database. Token-gated by INTERNAL_TOKEN, same as the API's /internal routes.
  if (request.method === "GET" && url.pathname === "/internal/tables") {
    const token = request.headers.get("x-flenq-internal-token");
    const expected = env.INTERNAL_TOKEN;
    if (!expected || token !== expected) {
      log.warn("internal.token.invalid", "x-flenq-internal-token missing or mismatched", {});
      return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: { "content-type": "application/json" } });
    }
    const ownerId = url.searchParams.get("owner_id");
    const connection = url.searchParams.get("connection");
    if (!ownerId) return new Response(JSON.stringify({ error: "owner_id required" }), { status: 400, headers: { "content-type": "application/json" } });
    if (!env.DATA_STORE) return new Response(JSON.stringify({ tables: [] }), { status: 200, headers: { "content-type": "application/json" } });
    const scopeKey = connection && connection !== "platform" ? `${ownerId}:${connection}` : ownerId;
    const stub = env.DATA_STORE.get(env.DATA_STORE.idFromName(scopeKey));
    const out = await (stub as unknown as { listTables: (req: { ownerId: string }) => Promise<{ tables: string[] }> }).listTables({ ownerId });
    return new Response(JSON.stringify(out), { status: 200, headers: { "content-type": "application/json" } });
  }

  // Database section (schema browser + table management). Same token gate as
  // /internal/tables, but richer: table definitions (typed columns), row pages,
  // create/drop table + insert/delete rows. Backs the API's /database module.
  if (url.pathname.startsWith("/internal/database/")) {
    const token = request.headers.get("x-flenq-internal-token");
    const expected = env.INTERNAL_TOKEN;
    if (!expected || token !== expected) {
      log.warn("internal.token.invalid", "x-flenq-internal-token missing or mismatched", {});
      return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: { "content-type": "application/json" } });
    }
    const ownerId = url.searchParams.get("owner_id");
    if (!ownerId) return new Response(JSON.stringify({ error: "owner_id required" }), { status: 400, headers: { "content-type": "application/json" } });
    if (!env.DATA_STORE) return new Response(JSON.stringify({ error: "DATA_STORE not configured" }), { status: 501, headers: { "content-type": "application/json" } });
    const connection = url.searchParams.get("connection");
    const scopeKey = connection && connection !== "platform" ? `${ownerId}:${connection}` : ownerId;
    const stub = env.DATA_STORE.get(env.DATA_STORE.idFromName(scopeKey));
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
    // Database trail: one fire-and-forget row per console op or mutation
    // (browse GETs stay out to keep the signal high). Never blocks the op.
    const db = createEngineDb(env.DB);
    const trail = (action: string, tableName: string | null | undefined, ok: boolean, error?: string | null) =>
      recordDbEvent(db, { ownerId, connection: connection ?? "platform", action, tableName, ok, error });

    // Quota + totals snapshot for one database (rail Database card).
    if (url.pathname === "/internal/database/usage" && request.method === "GET") {
      try {
        return json(await stub.usage({ ownerId }));
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        log.warn("internal.database.usage.failed", "platform database usage failed", { ownerId, error: msg });
        return json({ error: msg }, 500);
      }
    }

    // Database trail — recent actions for the rail Database card, force-filtered
    // to the caller's owner like /internal/runs (owner_id is required above).
    if (url.pathname === "/internal/database/events" && request.method === "GET") {
      const since = url.searchParams.get("since") ?? new Date(Date.now() - 7 * 86400000).toISOString();
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 100, 1), 500);
      const rows = await db
        .select()
        .from(dbEvents)
        .where(and(eq(dbEvents.ownerId, ownerId), gte(dbEvents.at, since)))
        .orderBy(desc(dbEvents.id))
        .limit(limit);
      const out = rows.map((r) => ({
        id: r.id,
        connection: r.connection,
        action: r.action,
        tableName: r.tableName,
        ok: r.ok,
        error: r.error,
        at: r.at,
        createdAt: r.createdAt,
      }));
      return json(out);
    }

    // Query console — scoped SELECT over JSON records (no raw SQL). Safe: owner_id + table_name
    // are always bound, `where` goes through buildPlatformWhere allow-list, `columns` is split allow-list.
    if (url.pathname === "/internal/database/query" && request.method === "POST") {
      try {
        const body = (await request.json().catch(() => ({}))) as { table?: unknown; tableName?: unknown; where?: unknown; columns?: unknown; limit?: unknown };
        const tableName = String(body.tableName ?? body.table ?? "").trim();
        if (!tableName) return json({ error: "table is required" }, 400);
        const where = body.where !== undefined && body.where !== null && String(body.where).trim() !== "" ? String(typeof body.where === "string" ? body.where : JSON.stringify(body.where)) : undefined;
        const columns = body.columns !== undefined && body.columns !== null && String(body.columns).trim() !== "" ? String(body.columns) : undefined;
        const limit = body.limit !== undefined ? Math.min(Math.max(Number(body.limit) || 50, 1), 1000) : 50;
        const res = await stub.query({ ownerId, tableName, where, columns, limit });
        trail("query", tableName, true);
        return json(res);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        log.warn("internal.database.query.failed", "platform database query failed", { ownerId, error: msg });
        trail("query", null, false, msg);
        return json({ error: msg }, 400);
      }
    }

    // Proper SQL console — CREATE / DROP / SELECT / INSERT / UPDATE / DELETE scoped per owner
    if (url.pathname === "/internal/database/sql" && request.method === "POST") {
      try {
        const body = (await request.json().catch(() => ({}))) as { sql?: unknown };
        const sqlText = String(body.sql ?? "").trim();
        if (!sqlText) return json({ error: "sql is required" }, 400);
        const res = await (stub as unknown as { sqlConsole: (req: { ownerId: string; sql: string }) => Promise<unknown> }).sqlConsole({ ownerId, sql: sqlText });
        trail("sql", null, true);
        return json(res);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        log.warn("internal.database.sql.failed", "platform database sql failed", { ownerId, error: msg });
        trail("sql", null, false, msg);
        return json({ error: msg }, 400);
      }
    }

    const m = url.pathname.match(/^\/internal\/database\/tables(?:\/([^/]+))?(?:\/rows(?:\/([^/]+))?)?$/);
    if (!m) {
      return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: { "content-type": "application/json" } });
    }

    const table = m[1] ? decodeURIComponent(m[1]) : undefined;
    const rowId = m[2] ? decodeURIComponent(m[2]) : undefined;
    const isRowsList = url.pathname.endsWith("/rows");

    try {
      if (request.method === "GET" && !table) {
        return json(await stub.listTableInfos({ ownerId }));
      }
      if (request.method === "POST" && !table) {
        const body = (await request.json().catch(() => ({}))) as { name?: unknown; columns?: unknown };
        const created = String(body.name ?? "");
        const res = await stub.createTable({ ownerId, tableName: created, columns: body.columns });
        trail("create_table", created, true);
        return json(res, 201);
      }
      if (request.method === "GET" && table && !isRowsList) {
        const info = await stub.getTableInfo({ ownerId, tableName: table });
        if (!info) return json({ error: "Table not found" }, 404);
        return json(info);
      }
      if (request.method === "DELETE" && table && !isRowsList && !rowId) {
        const res = await stub.dropTable({ ownerId, tableName: table });
        trail("drop_table", table, true);
        return json(res);
      }
      if (request.method === "GET" && table && isRowsList) {
        const limit = Number(url.searchParams.get("limit")) || 20;
        const offset = Number(url.searchParams.get("offset")) || 0;
        return json(await stub.listRows({ ownerId, tableName: table, limit, offset }));
      }
      if (request.method === "POST" && table && isRowsList) {
        const body = (await request.json().catch(() => ({}))) as { values?: unknown };
        const res = await stub.store({ ownerId, tableName: table, operation: "insert", values: body.values ?? {} });
        trail("insert_row", table, true);
        return json(res, 201);
      }
      if (request.method === "DELETE" && table && rowId) {
        const res = await stub.deleteRow({ ownerId, tableName: table, rowId });
        trail("delete_row", table, true);
        return json(res);
      }
      return json({ error: "Not found" }, 404);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      log.warn("internal.database.failed", "platform database op failed", { ownerId, table, error: msg });
      // Failed mutations join the trail (browse GETs stay out).
      if (request.method === "POST" || request.method === "DELETE") {
        const action = rowId ? "delete_row" : isRowsList ? "insert_row" : request.method === "DELETE" ? "drop_table" : "create_table";
        trail(action, table, false, msg);
      }
      return json({ error: msg }, 400);
    }
  }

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
      status: r.status,
      startedAt: r.startedAt,
      fromEdge: r.fromEdge,
      turn: r.turn,
      createdAt: r.createdAt,
    }));
    return new Response(JSON.stringify(out), { status: 200, headers: { "content-type": "application/json" } });
  }

  // Run spine reads (docs/observability-v1.md Phase 2). The API proxies this
  // over the ENGINE binding and decides the owner filter — `owner_id` here is
  // force-applied WHERE-side so one tenant can never read another's runs.
  if (request.method === "GET" && url.pathname === "/internal/runs") {
    const token = request.headers.get("x-flenq-internal-token");
    const expected = env.INTERNAL_TOKEN;
    if (!expected || token !== expected) {
      log.warn("internal.token.invalid", "x-flenq-internal-token missing or mismatched", {});
      return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: { "content-type": "application/json" } });
    }
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 200);
    const offset = Math.max(Number(url.searchParams.get("offset")) || 0, 0);
    const agentId = url.searchParams.get("agent_id");
    const instanceId = url.searchParams.get("instance_id");
    const ownerId = url.searchParams.get("owner_id");
    const status = url.searchParams.get("status");
    // Instance allowlist (optional, from the API): runs written before the
    // queue consumer stamped ownerId/agentId on resumed turns carry NULL in
    // those columns — the caller's instance ids prove tenancy just as well, so
    // either proof passes. Admin sends neither param and stays unfiltered.
    const allow = (url.searchParams.get("instance_ids") ?? "").split(",").filter(Boolean).slice(0, 2000);
    const inAllow = () => sql`runs.instance_id IN (SELECT value FROM json_each(${JSON.stringify(allow)}))`;
    const conds = [];
    if (agentId) conds.push(allow.length > 0 ? sql`(runs.agent_id = ${agentId} OR (runs.agent_id IS NULL AND ${inAllow()}))` : eq(runs.agentId, agentId));
    if (instanceId) conds.push(eq(runs.instanceId, instanceId));
    if (ownerId) conds.push(allow.length > 0 ? sql`(runs.owner_id = ${ownerId} OR (runs.owner_id IS NULL AND ${inAllow()}))` : eq(runs.ownerId, ownerId));
    if (status === "error" || status === "success") conds.push(eq(runs.status, status));
    const rows = await createEngineDb(env.DB)
      .select()
      .from(runs)
      .where(conds.length > 0 ? and(...conds) : undefined)
      .orderBy(desc(runs.createdAt), desc(runs.id))
      .limit(limit)
      .offset(offset);
    // D1 defaults stamp UTC "YYYY-MM-DD HH:MM:SS" — hand clients real ISO-8601
    // (with the Z the naive `new Date()` parse would otherwise miss).
    const iso = (v: string) => (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v) ? `${v.replace(" ", "T")}Z` : v);
    return new Response(JSON.stringify(rows.map((r) => ({ ...r, createdAt: iso(r.createdAt) }))), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  // Live workflow status for a batch of instances (Instances page tags).
  // `status()` is a cheap DO read; batched so one list page resolves in a
  // single round trip. Token-gated like the other internal reads.
  if (request.method === "GET" && url.pathname === "/internal/instances/status") {
    const token = request.headers.get("x-flenq-internal-token");
    const expected = env.INTERNAL_TOKEN;
    if (!expected || token !== expected) {
      log.warn("internal.token.invalid", "x-flenq-internal-token missing or mismatched", {});
      return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: { "content-type": "application/json" } });
    }
    const ids = (url.searchParams.get("ids") ?? "").split(",").filter(Boolean).slice(0, 200);
    const out = await Promise.all(
      ids.map(async (id) => {
        try {
          const handle = await env.AGENT_WORKFLOW.get(id);
          const s = await handle.status();
          return { id, status: s?.status ?? null };
        } catch {
          return { id, status: null };
        }
      }),
    );
    return new Response(JSON.stringify(out), { status: 200, headers: { "content-type": "application/json" } });
  }

  // Mass decommission (flow delete): terminate a batch of instances and clear
  // their deploy-snapshot/rotation caches in one call. Chunked parallel inside
  // so thousands of instances finish in seconds instead of 2N sequential HTTP
  // round trips at the API. Idempotent — already-finished instances count as
  // ok. Orphan SchedulerTriggers self-dispose on their next alarm once the
  // workflow is gone.
  if (request.method === "POST" && url.pathname === "/internal/instances/terminate-batch") {
    const token = request.headers.get("x-flenq-internal-token");
    const expected = env.INTERNAL_TOKEN;
    if (!expected || token !== expected) {
      log.warn("internal.token.invalid", "x-flenq-internal-token missing or mismatched", {});
      return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: { "content-type": "application/json" } });
    }
    const body = (await request.json().catch(() => ({}))) as { ids?: unknown };
    const ids = (Array.isArray(body.ids) ? body.ids : []).filter((v): v is string => typeof v === "string").slice(0, 2000);
    const results: Array<{ id: string; ok: boolean }> = [];
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      const out = await Promise.all(
        chunk.map(async (id) => {
          try {
            const handle = await env.AGENT_WORKFLOW.get(id);
            await handle.terminate();
          } catch (err) {
            // Already complete/terminated/missing is a success (idempotent).
            const msg = err instanceof Error ? err.message : String(err);
            if (!/complete|terminat|not found|404|410/i.test(msg)) {
              log.warn("instance.batch.terminate.failed", undefined, { instanceId: id, error: msg });
              return { id, ok: false };
            }
          }
          try {
            await env.SESSION_STATE.delete(`${INSTANCE_PARAMS_PREFIX}${id}`);
            await env.SESSION_STATE.delete(`instanceAlias:${id}`);
            await env.SESSION_STATE.delete(`instanceRot:${id}`);
          } catch {
            // Cache teardown is best-effort — the row delete below is the fence.
          }
          return { id, ok: true };
        }),
      );
      results.push(...out);
    }
    return new Response(
      JSON.stringify({ total: ids.length, ok: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).map((r) => r.id) }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }

  // In-flight runs (started, no run.finished yet) for the Runs realtime
  // surface. `journals` has no owner column, so tenant scoping is an explicit
  // instance allowlist from the API (`instance_ids`; omit = admin, all
  // tenants). The 30-minute window drops orphans from crashed/evicted runs —
  // parked flows always write run.finished before waitForEvent, so they never
  // look "running" here.
  if (request.method === "GET" && url.pathname === "/internal/journals/running") {
    const token = request.headers.get("x-flenq-internal-token");
    const expected = env.INTERNAL_TOKEN;
    if (!expected || token !== expected) {
      log.warn("internal.token.invalid", "x-flenq-internal-token missing or mismatched", {});
      return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: { "content-type": "application/json" } });
    }
    const allow = new Set((url.searchParams.get("instance_ids") ?? "").split(",").filter(Boolean).slice(0, 2000));
    const db = createEngineDb(env.DB);
    const inFlight = await db
      .select({
        runId: journals.id,
        instanceId: journals.instanceId,
        turn: journals.turn,
        createdAt: journals.createdAt,
      })
      .from(journals)
      .where(
        and(
          eq(journals.nodeId, "run.started"),
          eq(journals.status, "running"),
          sql`${journals.createdAt} >= datetime('now', '-30 minutes')`,
          sql`NOT EXISTS (
            SELECT 1 FROM journals f
            WHERE f.instance_id = ${journals.instanceId}
              AND f.node_id = 'run.finished'
              AND f.turn = ${journals.turn}
              AND f.id > ${journals.id}
          )`,
        ),
      )
      .orderBy(desc(journals.id))
      .limit(100);
    const allowed = allow.size > 0 ? inFlight.filter((r) => allow.has(r.instanceId)) : inFlight;
    // Latest journal row per instance = current state (node, status, output).
    const current = new Map<string, { nodeId: string; status: string; outputJson: string }>();
    await Promise.all(
      allowed.map(async (r) => {
        const rows = await db
          .select({ nodeId: journals.nodeId, status: journals.status, outputJson: journals.outputJson })
          .from(journals)
          .where(eq(journals.instanceId, r.instanceId))
          .orderBy(desc(journals.id))
          .limit(1);
        if (rows[0]) current.set(r.instanceId, rows[0]);
      }),
    );
    const iso = (v: string) => (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v) ? `${v.replace(" ", "T")}Z` : v);
    const payload = allowed.map((r) => {
      const cur = current.get(r.instanceId);
      return {
        runId: r.runId,
        instanceId: r.instanceId,
        turn: r.turn,
        startedAt: iso(r.createdAt),
        currentNode: cur?.nodeId ?? null,
        currentStatus: cur?.status ?? null,
        currentOutput: cur?.outputJson ?? null,
      };
    });
    return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
  }

  // Single-node test — executes one block in isolation for the binding picker.
  // Used by the editor's per-node "Test" button to populate real output shapes.
  // For `custom` blocks this must provide `callFlow` (apiFlowResolver) so the
  // sub-flow (saved `subFlow` id or inline `flow`) can be resolved and run;
  // otherwise `customExecutor` throws "callFlow unavailable".
  if (request.method === "POST" && url.pathname === "/test-node") {
    const body = (await request.json().catch(() => ({}))) as { type?: string; config?: Record<string, unknown>; nodeId?: string; ownerId?: string };
    if (!body.type) return new Response(JSON.stringify({ error: "type required" }), { status: 400 });
    const ownerId = (body.ownerId as string | undefined) ?? request.headers.get("x-owner-id") ?? undefined;
    const { buildRegistry, callFlowImpl } = await import("@flenq/engine");
    const { dataAdapter, apiSecretsResolver } = await import("./adapters/data");
    const { apiFlowResolver } = await import("./adapters/flow");
    const { workersAiAdapter, r2MediaResolver } = await import("./adapters/ai");
    const { memoryStore } = await import("./adapters/memory");
    const { codeRunnerAdapter } = await import("./adapters/codeRunner");
    const { apiScriptResolver } = await import("./adapters/script");
    const { searchAdapter } = await import("./adapters/search");
    const registry = buildRegistry({
      ai: env.AI ? workersAiAdapter(env.AI, env.FLENQ_AI_GATEWAY, { mediaResolver: env.ROOT_STORAGE ? r2MediaResolver(env.ROOT_STORAGE) : undefined }) : undefined,
      media: env.ROOT_STORAGE ? storageAdapter(env.ROOT_STORAGE) : undefined,
      data: dataAdapter({ db: env.DB, dataStore: env.DATA_STORE, secretsResolver: apiSecretsResolver(env, env.DB, ownerId) }),
      memory: memoryStore(env, ownerId),
      search: searchAdapter(env),
      codeRunner: codeRunnerAdapter(env.CODE_RUNNER),
      resolveScript: apiScriptResolver(env, ownerId),
    } as never);
    const resolveFlow = apiFlowResolver(env, ownerId);
    const inlineStep: unknown = async (_id: string, fn: () => Promise<unknown>) => fn();
    const callFlow = (req: import("@flenq/engine").CallFlowRequest) =>
      callFlowImpl({ registry, step: inlineStep as never, signal: request.signal, log: () => {}, resolveFlow }, req, [], 8);
    const exec = (registry as Record<string, unknown>)[body.type] as ((i: unknown) => Promise<unknown>) | undefined;
    if (!exec) return new Response(JSON.stringify({ error: `No executor for ${body.type}` }), { status: 404 });
    try {
      const output = await exec({
        nodeId: body.nodeId ?? "test",
        nodeType: body.type,
        config: body.config ?? {},
        outputs: {},
        step: inlineStep as never,
        callFlow,
        globals: ownerId ? { ownerId } : {},
        log: () => {},
        signal: request.signal,
      } as never);
      return new Response(JSON.stringify({ ok: true, output }), { status: 200, headers: { "content-type": "application/json" } });
    } catch (err) {
      return new Response(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }), { status: 200, headers: { "content-type": "application/json" } });
    }
  }

  // Live execution stream — SSE tail over the journals table. The API proxies
  // this over the ENGINE binding (token-gated) to the browser. Emits:
  //   event: journal  → one row per node start/completion + run lifecycle rows
  //   event: end      → the stream is closing (instance idle / no new activity)
  if (request.method === "GET" && url.pathname === "/internal/journals/stream") {
    const token = request.headers.get("x-flenq-internal-token");
    const expected = env.INTERNAL_TOKEN;
    if (!expected || token !== expected) {
      log.warn("internal.token.invalid", "x-flenq-internal-token missing or mismatched", {});
      return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: { "content-type": "application/json" } });
    }
    const instanceId = url.searchParams.get("instance_id");
    if (!instanceId) return new Response(JSON.stringify({ error: "instance_id required" }), { status: 400, headers: { "content-type": "application/json" } });
    const db = createEngineDb(env.DB);

    // Own the tail inside a DO-free context: a long-running Worker subrequest
    // can poll D1. Streaming Response body is the SSE channel.
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: string, data: unknown) => {
          try {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          } catch {
            /* client gone */
          }
        };
        // Initial burst: rows after `after_id` (0 = all recent).
        const afterId = Math.max(0, Number(url.searchParams.get("after_id")) || 0);
        let lastId = afterId;
        let idle = 0;
        const IDLE_LIMIT = 20; // ~16s of no new rows → end the stream
        try {
          while (idle < IDLE_LIMIT) {
            const rows = await db
              .select()
              .from(journals)
              .where(and(eq(journals.instanceId, instanceId), gt(journals.id, lastId)))
              .orderBy(asc(journals.id))
              .limit(100);
            if (rows.length > 0) {
              for (const r of rows) {
                send("journal", {
                  id: r.id,
                  instanceId: r.instanceId,
                  nodeId: r.nodeId,
                  success: r.success,
                  error: r.error,
                  outputJson: r.outputJson,
                  status: r.status,
                  startedAt: r.startedAt,
                  fromEdge: r.fromEdge,
                  turn: r.turn,
                  createdAt: r.createdAt,
                });
              }
              lastId = rows[rows.length - 1].id;
              idle = 0;
            } else {
              idle += 1;
            }
            await new Promise((r) => setTimeout(r, 800));
          }
        } catch {
          /* client disconnected / DB error — close */
        }
        try {
          send("end", { reason: "idle" });
        } catch {}
        try {
          controller.close();
        } catch {}
      },
      cancel() {
        // Client disconnected — stop the poll loop.
      },
    });
    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      },
    });
  }

  return new Response("Not Found", { status: 404 });
}

export async function queueMessages(batch: MessageBatch<unknown>, env: Env): Promise<void> {
  // Platform alert delivery (docs/observability-v1.md): its own queue so an
  // inbound-event parse can never touch alert messages and vice versa.
  if (batch.queue === alertQueueName(env)) return consumeAlerts(batch, env);
  for (const msg of batch.messages) {
    const parsed = InboundEvent.safeParse(msg.body);
    if (!parsed.success) {
      log.warn("inbound.invalid", "retrying malformed inbound event", errorFields(parsed.error));
      // Poison message: retrying it again and again will never succeed —
      // alert once we are on the final deliveries (docs/observability-v1.md).
      if (msg.attempts >= INBOUND_ALERT_MIN_ATTEMPTS) {
        fireAlert(env, {
          kind: "queue",
          source: "engine",
          error: "inbound queue poison: unparseable message",
          extra: { queue: batch.queue, attempts: msg.attempts, reason: parsed.error.message },
        });
      }
      msg.retry();
      continue;
    }
    const ev = parsed.data;
    const elog = log
      .withTrace(ev.event_id)
      .child({ instanceId: ev.instance_id, type: ev.type, channel: ev.channel });

    // Dedup: at-least-once means the same event id may arrive more than once.
    const dedupKey = `dedup:${ev.instance_id}:${ev.event_id}`;
    try {
      const seen = await env.SESSION_STATE.get(dedupKey);
      if (seen) {
        elog.debug("inbound.dedup", "already processed");
        continue;
      }
      await env.SESSION_STATE.put(dedupKey, "1", { expirationTtl: 60 * 60 * 24 });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      if (msg.attempts >= INBOUND_ALERT_MIN_ATTEMPTS) {
        fireAlert(env, {
          kind: "queue",
          source: "engine",
          error: `inbound dedup state failed: ${errMsg}`,
          instanceId: ev.instance_id,
          extra: { queue: batch.queue, attempts: msg.attempts },
        });
      }
      throw err;
    }

    const targetId = ev.instance_id;

    // B — rotation escape valve (restart/reconnect). Deployed flows park
    // forever, so a plain sendEvent resumes a live instance. When the instance
    // is terminal (errored/terminated/completed — e.g. a Cloudflare redeploy
    // desynced the step structure and the parked run was rolled back) or
    // missing, we do NOT drop the message: we revive it on a FRESH id
    // (terminal instance ids cannot be reused) from the deploy-params snapshot
    // and re-route the chat there via a persistent alias, so the bot keeps
    // answering instead of going dark.
    let resumed = false;
    try {
      const cached = JSON.parse(
        (await env.SESSION_STATE.get(`${INSTANCE_PARAMS_PREFIX}${targetId}`)) ?? "null",
      ) as { agentId: string; graph: Record<string, unknown>; ownerId?: string; parkTimeout?: string } | null;
      const payload = {
        event_id: ev.event_id,
        type: ev.type,
        channel: ev.channel,
        message: ev.message,
        payload: ev.payload,
        ...(ev.connectionId ? { connectionId: ev.connectionId } : {}),
        timestamp: ev.timestamp,
        // Owner/flow stamp from the deploy-params snapshot: resumed turns must
        // carry the same ownerId/agentId the create event had — the runs spine
        // tenant filter, the live graph refresh and BYOD scoping all read these
        // off the payload (editor test runs skip the cache and never resume).
        ...(cached?.ownerId ? { ownerId: cached.ownerId } : {}),
        ...(cached?.agentId ? { agentId: cached.agentId } : {}),
      };
      const alias = await env.SESSION_STATE.get(`instanceAlias:${targetId}`);
      const liveId = alias ?? targetId;

      let terminal = false;
      let handle: Awaited<ReturnType<Env["AGENT_WORKFLOW"]["get"]>> | undefined;
      try {
        handle = await env.AGENT_WORKFLOW.get(liveId);
        const status = await handle.status();
        terminal = ["complete", "terminated", "errored"].includes(status.status);
      } catch (err) {
        // Missing (never created / already rolled back) or transient failure.
        // A DEPLOY instance is revivable — we hold its blueprint and the chat
        // must keep answering. A one-shot (test/terminal singleton) without a
        // blueprint has nothing to revive: preserve the old rethrow so genuine
        // transient errors still retry on the queue.
        if (!cached) throw err;
        terminal = true;
      }

      if (terminal && cached) {
        const newId = await reviveTerminalInstance(env, targetId, cached);
        elog.warn("inbound.revived", "instance terminal — revived on a fresh instance id", {
          instanceId: targetId,
          rotatedId: newId,
        });
        handle = await env.AGENT_WORKFLOW.get(newId);
      } else if (terminal) {
        // Terminal, but no deploy blueprint (editor one-shot / test run) —
        // nothing to resume or revive. Drop safely (a one-shot completing is not
        // an error and must not retry-spin on the queue).
        elog.warn("inbound.instance.finite", "instance terminal — inbound event dropped", {
          instanceId: targetId,
        });
        continue;
      }

      await handle!.sendEvent({ type: INBOUND_EVENT_TYPE, payload });
      resumed = true;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      // Instance reached a finite state between the status check and the send
      // (e.g. a one-shot that completed mid-flight) — drop safely.
      if (isTerminalError(errMsg)) {
        elog.warn("inbound.instance.finite", "instance terminal — inbound event dropped", {
          instanceId: targetId,
          error: errMsg,
        });
        continue;
      }
      // Final deliveries: this message is about to be given up on — alert
      // before the runtime drops it (docs/observability-v1.md).
      if (msg.attempts >= INBOUND_ALERT_MIN_ATTEMPTS) {
        fireAlert(env, {
          kind: "queue",
          source: "engine",
          error: `inbound processing failed: ${errMsg}`,
          instanceId: ev.instance_id,
          extra: { queue: batch.queue, attempts: msg.attempts },
        });
      }
      throw err;
    }
    elog.info(resumed ? "inbound.resumed" : "inbound.dropped", undefined, { eventId: ev.event_id, timestamp: ev.timestamp });
  }
}