/**
 * flenq-connector-telegram — Telegram channel connector Worker
 * (docs/connector-telegram-v1.md, P2). SEPARATE Worker per channel: owns its
 * TG_IN/TG_OUT queues, rate limiting, and secret resolution; publishes
 * normalized InboundEvents to the engine's CHAT_QUEUE.
 *
 * `queue` receives batches from BOTH TG_IN and TG_OUT — dispatched by queue
 * name in handleQueue. `fetch` stays thin: webhook ack + egress inlets.
 */
import { handleFetch, handleQueue } from "./handlers";
import type { Env } from "./env";

export default {
  fetch: handleFetch,
  queue: handleQueue,
} satisfies ExportedHandler<Env>;

export * from "./env";
export type { Env };