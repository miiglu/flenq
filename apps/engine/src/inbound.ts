import type { Env } from "./env";
import type { InboundEvent } from "@flenq/shared";

/** Event type that resumes an installed agent instance (see workflow.ts). */
export const INBOUND_EVENT_TYPE = "flenq_inbound";

/**
 * Fan-out by event class so noisy workloads can't starve interactive chat:
 *   chat / interactive   → CHAT_QUEUE    (low latency, isolated consumers)
 *   cron + data_change   → TRIGGER_QUEUE (the noisy class — poll/scheduler/DS)
 *   webhook + approval   → WEBHOOK_QUEUE (inbound webhook traffic)
 * Each class is its own Cloudflare Queues queue, so a trigger flood only
 * saturates its own lane and consumer, never the chat path. `callback_query`
 * resumes the parked agent like a message (interactive), so it rides CHAT_QUEUE.
 */
export function routeInboundEvent(env: Env, event: InboundEvent) {
  const queue =
    event.type === "message" || event.type === "callback_query" || event.type === "poll_answer"
      ? env.CHAT_QUEUE
      : event.type === "webhook" || event.type === "approval"
        ? env.WEBHOOK_QUEUE
        : env.TRIGGER_QUEUE;
  return queue.send(event);
}