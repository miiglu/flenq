/**
 * Telegram connector Worker bindings (docs/connector-telegram-v1.md §6). Each
 * entry maps to `apps/connectors/telegram/wrangler.jsonc`:
 *
 *   TG_IN          — connector's own webhook fan-in queue (producer + consumer).
 *                    The fetch route enqueues raw Updates; the consumer resolves
 *                    the connection and publishes a normalized InboundEvent.
 *   TG_OUT         — connector's own egress queue. The engine's chatAdapter
 *                    calls this Worker's `/send`; the consumer rate-limits then
 *                    calls the Bot API.
 *   CHAT_QUEUE     — engine inbound fan-out (`flenq-inbound-chat`): where the
 *                    TG_IN consumer publishes InboundEvents for the engine to
 *                    resume the waiting agent instance (engine-side dedupe on
 *                    `event_id` + `instance_id`).
 *   ROOT_STORAGE   — shared R2 bucket with the engine; inbound Telegram media is
 *                    downloaded here under `telegram/<connectionId>/<file_unique_id>`
 *                    and served by the engine's `/media/{key}` proxy, so
 *                    attachment URLs stay relative and engine-consistent.
 *                    Also hosts outbound message receipts under `outbox/<correlationId>`
 *                    (see receipts.ts) — the engine's edit/delete correlation bridge.
 *   API            — service binding to the API Worker for connection + secret
 *                    resolution (`x-flenq-internal-token`-gated internal route).
 */
import type { Fetcher, Queue } from "@cloudflare/workers-types";
import type { InboundEvent } from "@flenq/shared";
import type { SendEnvelope, WebhookEnqueue } from "./schemas";

export interface Env {
  /** development | staging | production — drives queue/media naming. */
  FLENQ_ENV: string;
  /** Must match the API's `INTERNAL_TOKEN` (sent as `x-flenq-internal-token`). */
  INTERNAL_TOKEN: string;
  /** Bot API host (overridable in local dev). */
  TELEGRAM_API_BASE: string;
  /** Upper bound for inbound media downloads (default 20 MiB = Bot API max). */
  MEDIA_MAX_BYTES: string;
  /** Public origin that serves webhooks in this env (`https://webhook-origin/webhooks/<connectionId>`). */
  WEBHOOK_ORIGIN: string;
  /** Telegram → Worker webhook fan-in (producer + consumer). */
  TG_IN: Queue<WebhookEnqueue>;
  /** Worker → Telegram egress (producer + consumer). */
  TG_OUT: Queue<SendEnvelope>;
  /** Engine inbound fan-out — normalized InboundEvents are published here. */
  CHAT_QUEUE: Queue<InboundEvent>;
  /** Shared media bucket with the engine (R2). */
  ROOT_STORAGE: R2Bucket;
  /** API connection/secret resolver bridge. */
  API: Fetcher;
  /** Platform failure alerting (operator-owned: `wrangler secret put`, no UI).
   *  Same contract as the engine — see docs/observability-v1.md. */
  ALERT_WEBHOOK_URL?: string;
  ALERT_TELEGRAM_BOT_TOKEN?: string;
  ALERT_TELEGRAM_CHAT_ID?: string;
  /** Platform alert delivery queue (at-least-once) — see docs/observability-v1.md. */
  ALERT_QUEUE?: Queue<unknown>;
}

/** Per-env suffix for account-level queue names (dev has none). */
export function queueSuffixFor(env: string): string {
  if (env === "staging") return "-staging";
  if (env === "production") return "-prod";
  return "";
}

/** Full queue names the `queue` handler dispatches on (see handleQueue). */
export function queueNamesFor(env: string): { tgIn: string; tgOut: string; alerts: string } {
  const suffix = queueSuffixFor(env);
  return {
    tgIn: `flenq-connector-telegram-in${suffix}`,
    tgOut: `flenq-connector-telegram-out${suffix}`,
    alerts: `flenq-connector-telegram-alerts${suffix}`,
  };
}

export function mediaMaxBytes(env: Env): number {
  const n = Number(env.MEDIA_MAX_BYTES);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 20 * 1024 * 1024;
}