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
import {
  TelegramClient,
  telegramCallbackToInbound,
  telegramInboundRelevance,
  telegramPendingMediaOf,
  telegramPollAnswerToInbound,
  telegramSessionId,
  telegramUpdateToInbound,
  type TelegramCallbackQuery,
  type TelegramMessage,
} from "@flenq/connectors";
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
    const isCallback = rel.kind === "callback_query";
    const isPollAnswer = rel.kind === "poll_answer";
    // Poll votes carry no message object — the session resolves from the voter
    // (private chat id === user id; anonymous group votes use voter_chat).
    const pollChatId = isPollAnswer ? (rel.pollAnswer?.voter_chat?.id ?? rel.pollAnswer?.user?.id) : undefined;
    if (isPollAnswer && pollChatId === undefined) {
      log.warn("tg.in.poll.no-voter", "poll_answer has no voter identity — dropping", { connectionId, updateId: update.update_id });
      continue;
    }
    const source: TelegramMessage | undefined = isCallback
      ? (rel.callback as TelegramCallbackQuery).message
      : isPollAnswer
        ? undefined
        : rel.message;

    // Per-chat isolation (1b): route this chat to ITS OWN workflow instance so
    // conversations never interleave on a shared flow instance. The API
    // provisions/resumes `flow-<agentId>-tg:<chatId>` on first contact; the
    // connection-level instance remains the no-session fallback (e.g. test).
    const sessionId = isPollAnswer ? telegramSessionId({ id: pollChatId! }) : telegramSessionId((source as TelegramMessage).chat);
    const conn = await resolver.resolve(connectionId, sessionId);
    if (!conn || !conn.instanceId) {
      log.warn("tg.in.unwired", "no wired instance for connection — dropping", { connectionId, sessionId });
      continue;
    }

    // Button taps auto-ack (v1: empty ok) so Telegram closes the loading
    // spinner promptly — independent of the flow's own reaction. Poll votes
    // need no ack.
    if (isCallback && conn.botToken) {
      const client = new TelegramClient({ token: conn.botToken, apiBase: env.TELEGRAM_API_BASE });
      await client.answerCallbackQuery((rel.callback as TelegramCallbackQuery).id).catch((err) => {
        log.warn("tg.in.callback.answer.failed", "answerCallbackQuery failed", {
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }

    // Best-effort media: download only when the connection exposes a bot token.
    let media: MediaAttachment[] | undefined;
    const pending = isCallback || isPollAnswer || !source ? [] : telegramPendingMediaOf(source);
    if (pending.length > 0 && conn.botToken) {
      const client = new TelegramClient({ token: conn.botToken, apiBase: env.TELEGRAM_API_BASE });
      media = await resolveInboundMedia(env, conn, pending, client);
    }

    const ctx = {
      connectionId,
      instanceId: conn.instanceId,
      media,
      timestamp: deps.now ? deps.now() : new Date().toISOString(),
    };
    const event = isCallback
      ? telegramCallbackToInbound(update, ctx)
      : isPollAnswer
        ? telegramPollAnswerToInbound(update, ctx)
        : telegramUpdateToInbound(update, ctx);

    await env.CHAT_QUEUE.send(event);
    log.info("tg.in.published", undefined, {
      connectionId,
      instanceId: conn.instanceId,
      sessionId: event.message?.session_id,
      eventId: event.event_id,
      kind: event.type,
      hasMedia: (media?.length ?? 0) > 0,
      receivedAt,
    });
  }
}