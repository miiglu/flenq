/**
 * Flenq engine Worker entrypoint (spec §5.3 / §5.4).
 *
 *  fetch()  — health check + a minimal "create agent instance" control route
 *             (the real instance provisioning lives in apps/api).
 *  queue()  — the inbound consumer: Connectors publish InboundEvents to the
 *             Queue, this handler parses them and resumes the matching agent's
 *             Workflow instance via sendEvent (at-least-once, dedup hashed).
 */
import { InboundEvent } from "@flenq/shared";
import { AgentWorkflow, INBOUND_EVENT_TYPE } from "./workflow";
import type { AgentParams } from "./params";
import type { Env } from "./env";

export { AgentWorkflow };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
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
        params: { agentId: body.agentId, instanceId: body.instanceId, graph: body.graph, initialInput: body.initialInput },
      });
      return new Response(JSON.stringify({ ok: true, instanceId: body.instanceId }), { status: 201 });
    }

    return new Response("Not Found", { status: 404 });
  },

  async queue(batch: MessageBatch<unknown>, env: Env): Promise<void> {
    for (const msg of batch.messages) {
      const parsed = InboundEvent.safeParse(msg.body);
      if (!parsed.success) {
        msg.retry();
        continue;
      }
      const ev = parsed.data;

      // Dedup: at-least-once means the same event id may arrive more than once.
      const dedupKey = `dedup:${ev.instance_id}:${ev.event_id}`;
      const seen = await env.SESSION_STATE.get(dedupKey);
      if (seen) continue;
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
    }
  },
} satisfies ExportedHandler<Env>;
