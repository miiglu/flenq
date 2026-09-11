/**
 * TG_IN queue consumer (`connector-telegram-v1.md` §5). The `/webhooks/...`
 * route enqueues raw Updates; this handler owns all I/O: resolve the connection
 * (and thus the target instance), download any media to R2 best-effort, then
 * publish a normalized `InboundEvent` to the engine's `CHAT_QUEUE`. The engine
 * dedupes on `event_id` + `instance_id`, so re-delivered Updates are free.
 *
 * Dropped without retry (mboxed): malformed envelopes, unknown/unwired
 * connections, and provider-noise updates (bot echo, empty). Transient
 * `CHAT_QUEUE.send` failures propagate → the batch retries (max_batch_size=1).
 */
import { createLogger, type MediaAttachment } from "@flenq/shared";
import { TelegramClient, telegramInboundRelevance, telegramPendingMediaOf, telegramSessionId, telegramUpdateToInbound } from "@flenq/connectors";
import type { Env } from "./env";
import { WebhookEnqueue } from "./schemas";
import { apiConnectionResolver, type ConnectionResolver } from "./connection";
import { resolveInboundMedia } from "./media";

const log = createLogger({ service: "connector-telegram" });

export interface InboundDeps {
  resolver?: ConnectionResolver;
  now?: () => string;
}

export async function handleTelegramIn(batch: MessageBatch<unknown>, env: Env, deps: InboundDeps = {}): Promise<void> {
  const resolver = deps.resolver ?? apiConnectionResolver(env);
  for (const msg of batch.messages) {
    const parsed = WebhookEnqueue.safeParse(msg.body);
    if (!parsed.success) {
      log.warn("tg.in.malformed", "dropping malformed TG_IN envelope", { error: JSON.stringify(parsed.error.issues) });
      continue;
    }
    const { connectionId, update, receivedAt } = parsed.data;
    const rel = telegramInboundRelevance(update);
    if (!rel.relevant) {
      log.debug("tg.in.skipped", undefined, { connectionId, reason: rel.reason, updateId: update.update_id });
      continue;
    }

    // Per-chat isolation (1b): route this chat to ITS OWN workflow instance so
    // conversations never interleave on a shared flow instance. The API
    // provisions/resumes `flow-<agentId>-tg:<chatId>` on first contact; the
    // connection-level instance remains the no-session fallback (e.g. test).
    const sessionId = telegramSessionId(rel.message.chat);
    const conn = await resolver.resolve(connectionId, sessionId);
    if (!conn || !conn.instanceId) {
      log.warn("tg.in.unwired", "no wired instance for connection — dropping", { connectionId, sessionId });
      continue;
    }

    // Best-effort media: download only when the connection exposes a bot token.
    let media: MediaAttachment[] | undefined;
    const pending = telegramPendingMediaOf(rel.message);
    if (pending.length > 0 && conn.botToken) {
      const client = new TelegramClient({ token: conn.botToken, apiBase: env.TELEGRAM_API_BASE });
      media = await resolveInboundMedia(env, conn, pending, client);
    }

    const event = telegramUpdateToInbound(update, {
      connectionId,
      instanceId: conn.instanceId,
      media,
      timestamp: deps.now ? deps.now() : new Date().toISOString(),
    });

    await env.CHAT_QUEUE.send(event);
    log.info("tg.in.published", undefined, {
      connectionId,
      instanceId: conn.instanceId,
      sessionId: event.message?.session_id,
      eventId: event.event_id,
      hasMedia: (media?.length ?? 0) > 0,
      receivedAt,
    });
  }
}