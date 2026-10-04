/**
 * Connector-worker-local queue envelopes (`connector-telegram-v1.md` §5.2/§6).
 * These are the shapes the worker's own TG_IN/TG_OUT queues carry — as opposed
 * to the provider-shaped `TelegramUpdate` and the engine `InboundEvent` which
 * travels over the shared `CHAT_QUEUE`.
 */
import { z } from "zod";
import { TelegramSendRequest, TelegramUpdate } from "@flenq/connectors";

/**
 * What the `/webhooks/:connectionId` route enqueues. Holding the raw `Tel
 * Update` means the fetch path stays fast (ack within the required window) and
 * the consumer does all I/O (connection resolve, media download, publish).
 * The secret echo is re-verified after the initial header check when resolved
 * secrets arrive (belt-and-braces at the consumer).
 *
 * Explicit interface + `as` annotation: Tier 2 widened `TelegramUpdate` past
 * the declaration serializer's size limit (TS7056), so the shape is stated.
 */
export interface WebhookEnqueue {
  connectionId: string;
  update: TelegramUpdate;
  receivedAt: string;
}
export const WebhookEnqueue = z.object({
  connectionId: z.string(),
  update: TelegramUpdate,
  receivedAt: z.string(),
}) as z.ZodType<WebhookEnqueue>;

/** `/test` helper body — sends a probe message through the normal egress path. */
export const TestRequest = z.object({
  connectionId: z.string(),
  chat: z.object({
    sessionId: z.string(),
  }),
  text: z.string().optional(),
});
export type TestRequest = z.infer<typeof TestRequest>;

/** `/install-webhook` helper body (until P4 automates setup from the UI). */
export const InstallWebhookRequest = z.object({
  connectionId: z.string(),
  secretToken: z.string().optional(),
  dropPendingUpdates: z.boolean().optional(),
});
export type InstallWebhookRequest = z.infer<typeof InstallWebhookRequest>;

/** `/webhook-status` helper body — probe the provider's webhook registration. */
export const WebhookStatusRequest = z.object({
  connectionId: z.string(),
});
export type WebhookStatusRequest = z.infer<typeof WebhookStatusRequest>;

/**
 * What the TG_OUT queue carries. `attempt` lets the consumer (and ops) observe
 * how many redeliveries a send has survived before it exhausts `max_retries`
 * and lands on the queue's dead-letter target.
 */
export const SendEnvelope = z.object({
  request: TelegramSendRequest,
  attempt: z.number().default(0),
  enqueuedAt: z.string(),
});
export type SendEnvelope = z.infer<typeof SendEnvelope>;

/** Re-export the engine-facing egress contract so handlers stay on one shape. */
export type { TelegramSendRequest } from "@flenq/connectors";