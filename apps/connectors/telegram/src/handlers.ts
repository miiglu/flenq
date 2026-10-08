/**
 * Telegram connector HTTP + queue entrypoints (mirrors the engine's thin
 * `index.ts` re-export shape). `handleFetch` keeps the webhook route hot (fast
 * 200 ack, all I/O deferred to TG_IN); `/send` is the engine-facing egress
 * inlet (token-gated, enqueues TG_OUT); `/install-webhook` + `/test` are
 * operator helpers until P4 wires them from the UI.
 */
import { consumeAlertBatch } from "@flenq/observability";
import { createLogger } from "@flenq/shared";
import {
  TelegramClient,
  TelegramSendRequest,
  TelegramUpdate,
  isValidSecretToken,
  verifyTelegramSecret,
} from "@flenq/connectors";
import type { Env } from "./env";
import { queueNamesFor } from "./env";
import { InstallWebhookRequest, TestRequest, WebhookEnqueue, WebhookStatusRequest, type SendEnvelope } from "./schemas";
import { resolveConnection } from "./connection";
import { handleTelegramIn } from "./inbound";
import { handleTelegramOut } from "./outbound";
import { resolveSendReceipt } from "./receipts";

const log = createLogger({ service: "connector-telegram" });

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function authorizeInternal(request: Request, env: Env): boolean {
  const token = request.headers.get("x-flenq-internal-token");
  if (!env.INTERNAL_TOKEN || token !== env.INTERNAL_TOKEN) {
    log.warn("internal.token.invalid", "x-flenq-internal-token missing or mismatched", {});
    return false;
  }
  return true;
}

/** Parses a Telegram webhook body without crashing on non-JSON input. */
function parseWebhookUpdate(body: string): { update: import("@flenq/connectors").TelegramUpdate | null; raw: unknown } {
  try {
    const raw = JSON.parse(body) as unknown;
    return { update: TelegramUpdate.safeParse(raw).success ? TelegramUpdate.parse(raw) : null, raw };
  } catch {
    return { update: null, raw: null };
  }
}

export async function handleFetch(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);

  if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
    return json({ ok: true, service: "flenq-connector-telegram", env: env.FLENQ_ENV });
  }

  // Telegram bot webhook fan-in (custom HTTPS domain routed by the provider).
  // Auth is the `X-Telegram-Bot-Api-Secret-Token` echo compared constant-time
  // against the stored webhook secret — matching immediately stops provider
  // payloads from ever reaching the mapper. Ack fast; the work happens in TG_IN.
  const webhookMatch = url.pathname.match(/^\/webhooks\/([^/]+)$/);
  if (request.method === "POST" && webhookMatch) {
    const connectionId = decodeURIComponent(webhookMatch[1]);
    const conn = await resolveConnection(env, connectionId);
    if (!conn?.webhookSecret) {
      log.warn("webhook.no-secret", "no webhook secret for connection — rejecting", { connectionId });
      return json({ ok: false, error: "connection not provisioned" }, 403);
    }
    const echoed = request.headers.get("x-telegram-bot-api-secret-token");
    if (!verifyTelegramSecret(conn.webhookSecret, echoed)) {
      log.warn("webhook.unauthorized", "secret echo mismatch — rejecting", { connectionId });
      return json({ ok: false, error: "unauthorized" }, 401);
    }
    const { update } = parseWebhookUpdate(await request.text());
    if (!update) {
      log.warn("webhook.invalid", "unparseable Telegram update — rejecting", { connectionId });
      return json({ ok: false, error: "invalid update payload" }, 400);
    }
    await env.TG_IN.send({
      connectionId,
      update,
      receivedAt: new Date().toISOString(),
    } satisfies WebhookEnqueue);
    log.info("webhook.ack", undefined, { connectionId, updateId: update.update_id });
    return json({ ok: true }, 200);
  }

  // Engine-facing correlation resolver: maps the engine's `correlationId` (the
  // id it sent on /send) back to the Telegram `message_id` of the delivered
  // message, so the engine can edit/delete its own sends without a user tap.
  // Token-gated; 404 when no (non-expired) receipt exists.
  const messageMatch = url.pathname.match(/^\/messages\/([^/]+)$/);
  if (request.method === "GET" && messageMatch) {
    if (!authorizeInternal(request, env)) return json({ error: "Forbidden" }, 403);
    const correlationId = decodeURIComponent(messageMatch[1]);
    const receipt = await resolveSendReceipt(env, correlationId);
    if (!receipt) return json({ ok: false, error: "message receipt not found" }, 404);
    return json({ ok: true, receipt });
  }

  // Internal egress inlet — the engine's chatAdapter calls this over its
  // TELEGRAM_CONNECTOR service binding. Token-gated (service bindings are
  // account-scoped, but the route is public reachable if a custom route is
  // defined, so the token stays on).
  if (request.method === "POST" && url.pathname === "/send") {
    if (!authorizeInternal(request, env)) return json({ error: "Forbidden" }, 403);
    const body = await request.json().catch(() => null);
    const parsed = TelegramSendRequest.safeParse(body);
    if (!parsed.success) {
      return json({ error: `invalid send request: ${JSON.stringify(parsed.error.issues)}` }, 400);
    }
    const envelope: SendEnvelope = { request: parsed.data, attempt: 0, enqueuedAt: new Date().toISOString() };
    await env.TG_OUT.send(envelope);
    return json({ ok: true, sessionId: parsed.data.chat.sessionId }, 202);
  }

  // Operator helper: probe a connection by pushing a test message through the
  // normal egress path (so rate-limiting + delivery are actually exercised).
  if (request.method === "POST" && url.pathname === "/test") {
    if (!authorizeInternal(request, env)) return json({ error: "Forbidden" }, 403);
    const body = await request.json().catch(() => null);
    const parsed = TestRequest.safeParse(body);
    if (!parsed.success) return json({ error: "connectionId + chat.sessionId required" }, 400);
    const envelope: SendEnvelope = {
      request: {
        chat: { connectionId: parsed.data.connectionId, sessionId: parsed.data.chat.sessionId },
        message: { text: parsed.data.text ?? "Flenq connector test \u2713" },
      },
      attempt: 0,
      enqueuedAt: new Date().toISOString(),
    };
    await env.TG_OUT.send(envelope);
    return json({ ok: true, sessionId: parsed.data.chat.sessionId }, 202);
  }

  // Operator helper: installs the provider webhook for a connection. Uses the
  // stored (or newly supplied) secret token and the env's webhook origin.
  if (request.method === "POST" && url.pathname === "/install-webhook") {
    if (!authorizeInternal(request, env)) return json({ error: "Forbidden" }, 403);
    const body = await request.json().catch(() => null);
    const parsed = InstallWebhookRequest.safeParse(body);
    if (!parsed.success) return json({ error: "connectionId required" }, 400);
    const conn = await resolveConnection(env, parsed.data.connectionId);
    if (!conn?.botToken) return json({ error: "connection not provisioned (no bot token)" }, 404);
    const secretToken = parsed.data.secretToken ?? conn.webhookSecret;
    if (secretToken && !isValidSecretToken(secretToken)) {
      return json({ error: "secret_token must match ^[A-Za-z0-9_-]{1,256}$" }, 400);
    }
    const url = `${env.WEBHOOK_ORIGIN.replace(/\/$/, "")}/webhooks/${parsed.data.connectionId}`;
    const client = new TelegramClient({ token: conn.botToken, apiBase: env.TELEGRAM_API_BASE });
    try {
      await client.setWebhook(url, {
        secretToken,
        dropPendingUpdates: parsed.data.dropPendingUpdates,
        // Grows per tier (union, never `*`) — §11.1: tier increments append
        // the update types their features consume. Tier 2 adds poll state
        // refreshes (`poll`, kept as noise) and votes (`poll_answer`).
        allowedUpdates: ["message", "edited_message", "callback_query", "poll", "poll_answer"],
      });
      const info = await client.getWebhookInfo();
      log.info("webhook.installed", undefined, { connectionId: parsed.data.connectionId, url });
      return json({ ok: true, url, webhookInfo: info });
    } catch (err) {
      log.error("webhook.install.failed", "setWebhook failed", {
        connectionId: parsed.data.connectionId,
        error: err instanceof Error ? err.message : String(err),
      });
      return json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  }

  // Operator helper: reports the provider's current webhook registration for a
  // connection (getWebhookInfo) so the UI can badge "installed" accurately.
  if (request.method === "POST" && url.pathname === "/webhook-status") {
    if (!authorizeInternal(request, env)) return json({ error: "Forbidden" }, 403);
    const body = await request.json().catch(() => null);
    const parsed = WebhookStatusRequest.safeParse(body);
    if (!parsed.success) return json({ error: "connectionId required" }, 400);
    const conn = await resolveConnection(env, parsed.data.connectionId);
    if (!conn?.botToken) return json({ error: "connection not provisioned (no bot token)" }, 404);
    const client = new TelegramClient({ token: conn.botToken, apiBase: env.TELEGRAM_API_BASE });
    try {
      const info = await client.getWebhookInfo();
      return json({ ok: true, info });
    } catch (err) {
      log.error("webhook.status.failed", "getWebhookInfo failed", {
        connectionId: parsed.data.connectionId,
        error: err instanceof Error ? err.message : String(err),
      });
      return json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  }

  return json({ error: "Not Found" }, 404);
}

/**
 * Queue entrypoint — dispatches on the queue NAME because a Worker's `queue`
 * export receives batches from every queue it consumes. The names differ per
 * env (`-staging`/`-prod` suffixes), so derive them from FLENQ_ENV.
 */
export async function handleQueue(batch: MessageBatch<unknown>, env: Env): Promise<void> {
  const { tgIn, tgOut, alerts } = queueNamesFor(env.FLENQ_ENV);
  if (batch.queue === alerts) return consumeAlertBatch(batch, env);
  if (batch.queue === tgIn) return handleTelegramIn(batch, env);
  if (batch.queue === tgOut) return handleTelegramOut(batch, env);
  log.warn("queue.unknown", "batch from an unconsumed queue — dropping", { queue: batch.queue });
}