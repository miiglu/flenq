/**
 * TG_OUT queue consumer (`connector-telegram-v1.md` §6). The engine's
 * chatAdapter calls `/send` (enqueue here); this handler rate-limits per chat
 * (~1 msg/s, ~30/s global) *before* calling the Bot API and honors `retry_after`
 * when a 429 still slips through — the spec's "sleep, never busy-loop".
 *
 * Retry policy (queue `max_retries: 5` → dead-letter target after exhaustion):
 *   ack (no retry)   — malformed envelope, unwired connection, empty message
 *   msg.retry()      — rate-limit backoff beyond the in-consumer wait window,
 *                      429 flood control, and any Telegram HTTP error. Permanent
 *                      400/403 cycle through the queue's retries to the DLQ so
 *                      ops can inspect them instead of silently dropping.
 */
import { createLogger } from "@flenq/shared";
import {
  TelegramClient,
  TelegramHttpError,
  createTelegramRateLimiter,
  keyboardToReplyMarkup,
  tryTelegramSend,
  type SendMediaOptions,
  type TelegramMessage,
  type TelegramRateLimiter,
  type TelegramSendRequest,
  type TelegramUpload,
} from "@flenq/connectors";
import type { Env } from "./env";
import { SendEnvelope } from "./schemas";
import { apiConnectionResolver, type ConnectionResolver } from "./connection";
import { clearSendReceipt, storeSendReceipt } from "./receipts";

const log = createLogger({ service: "connector-telegram" });

/** Max seconds a consumer waits inside its window before deferring to retry. */
const MAX_RATE_WAIT_SECONDS = 3;
/** Per message, only fetch the first N attachments (abuse guard). */
const MAX_MEDIA_PER_MESSAGE = 5;

/** Parses the channel-scoped session id (`tg:<chat.id>`) back to a chat id. */
export function telegramChatIdOf(sessionId: string): string | null {
  const m = /^tg:(-?\d+)$/.exec(sessionId);
  return m ? m[1] as string : null;
}

export interface OutboundDeps {
  limiter?: TelegramRateLimiter;
  resolver?: ConnectionResolver;
  nowMs?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** Per-isolate egress limiter (one per Worker across chats). */
const limiter = createTelegramRateLimiter();

function mediaBlob(data: ArrayBuffer, contentType: string | undefined, name: string | undefined): TelegramUpload {
  return {
    data: new Blob([data], { type: contentType }),
    filename: name ?? "file",
    contentType,
  };
}

/**
 * Resolves `Message.media` entries back to uploads: R2-hosted (`key`, or the
 * engine's relative `/media/{key}` URL) read from the shared bucket, external
 * URLs fetched directly. Best-effort — unresolved items are skipped.
 */
async function resolveMessages(
  env: Env,
  items: NonNullable<import("@flenq/connectors").TelegramSendRequest["message"]["media"]>,
): Promise<Array<{ kind?: string; upload: TelegramUpload }>> {
  const out: Array<{ kind?: string; upload: TelegramUpload }> = [];
  const slice = items.slice(0, MAX_MEDIA_PER_MESSAGE);
  for (const item of slice) {
    try {
      const direct =
        item.key ?? (item.url.startsWith("/media/") ? item.url.slice("/media/".length) : undefined);
      if (direct && env.ROOT_STORAGE) {
        const obj = await env.ROOT_STORAGE.get(direct);
        if (!obj) continue;
        const data = await obj.arrayBuffer();
        out.push({ kind: item.kind, upload: mediaBlob(data, item.contentType, item.name) });
      } else if (item.url.startsWith("http://") || item.url.startsWith("https://")) {
        const res = await fetch(item.url);
        if (!res.ok) continue;
        const data = await res.arrayBuffer();
        out.push({
          kind: item.kind,
          upload: mediaBlob(data, res.headers.get("content-type") ?? item.contentType, item.name),
        });
      }
    } catch (err) {
      log.warn("tg.out.media.skip", "skipping unresolvable outbound media", {
        key: item.key,
        url: item.url,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return out;
}

type SendOutcome = "sent" | "empty" | "edited" | "deleted";

/**
 * Bot API call volume a message will issue, so the TG_OUT gate reserves the
 * right number of GLOBAL tokens (30/s budget meters raw API calls). Per-chat
 * stays at 1 (one envelope == one message). Cost is 0 only for a no-op send.
 */
export function outboundCallCost(message: TelegramSendRequest["message"], mediaCount: number): number {
  let cost = 0;
  if (message.action?.type === "typing") cost += 1;
  if (message.delete) cost += message.edit?.messageId ? 1 : 0;
  else if (message.edit) cost += 1; // editMessageText or editMessageMedia
  else cost += mediaCount > 0 ? mediaCount : message.text ? 1 : 0;
  return cost;
}

/**
 * Native send method per normalized media kind (Tier 1, §11.2). The generic
 * kinds map to their rounded provider methods instead of the `sendDocument`
 * default; the Telegram-native `animation`/`videoNote`/`sticker` kinds are
 * explicit selections from the block config.
 */
function clientSendMedia(
  client: TelegramClient,
  chatId: string,
  kind: string | undefined,
  upload: TelegramUpload,
  opts: SendMediaOptions,
): Promise<TelegramMessage> {
  switch (kind) {
    case "image":
      return client.sendPhoto(chatId, upload, opts);
    case "voice":
      return client.sendVoice(chatId, upload, opts);
    case "audio":
      return client.sendAudio(chatId, upload, opts);
    case "video":
      return client.sendVideo(chatId, upload, opts);
    case "animation":
      return client.sendAnimation(chatId, upload, opts);
    case "videoNote":
      return client.sendVideoNote(chatId, upload, opts);
    case "sticker":
      return client.sendSticker(chatId, upload, opts);
    default:
      return client.sendDocument(chatId, upload, opts);
  }
}

/** Map a media kind to the Bot API `InputMedia.type` for editMessageMedia. */
function providerMediaTypeOf(kind: string | undefined): string {
  switch (kind) {
    case "image":
      return "photo";
    case "audio":
      return "audio";
    case "video":
      return "video";
    case "animation":
      return "animation";
    case "videoNote":
      return "video_note";
    case "sticker":
      return "sticker";
    case "voice":
      return "voice";
    default:
      return "document";
  }
}

async function executeSend(
  chatId: string,
  client: TelegramClient,
  request: TelegramSendRequest,
  media: Array<{ kind?: string; upload: TelegramUpload }>,
): Promise<{ outcome: SendOutcome; telegramMessageId?: number }> {
  const message = request.message;
  const text = message.text ?? "";
  const parseMode = message.parseMode;
  const replyMarkup = message.keyboard ? keyboardToReplyMarkup(message.keyboard) : undefined;

  // Typing indicator first — the client shows "bot is typing" while we work.
  if (message.action?.type === "typing") {
    await client.sendChatAction(chatId, "typing").catch(() => undefined);
  }

  // Delete is its own lifecycle op (no send).
  if (message.delete) {
    if (message.edit?.messageId) {
      await client.deleteMessage(chatId, message.edit.messageId);
      return { outcome: "deleted" };
    }
    return { outcome: "empty" };
  }

  // Edit targets an existing messageId — "Confirming… → Confirmed ✓" UX.
  if (message.edit) {
    const { messageId, replaceMedia } = message.edit;
    if (replaceMedia) {
      const upload = media[0]?.upload;
      if (!upload) return { outcome: "empty" };
      await client.editMessageMedia(chatId, messageId, providerMediaTypeOf(replaceMedia.kind), upload, {
        caption: text || undefined,
        parseMode,
        replyMarkup,
      });
      return { outcome: "edited", telegramMessageId: messageId };
    }
    await client.editMessageText(chatId, messageId, text, { parseMode, replyMarkup });
    return { outcome: "edited", telegramMessageId: messageId };
  }

  if (media.length === 0) {
    if (!text) return { outcome: "empty" };
    const sent = await client.sendMessage(chatId, text, { parseMode, replyMarkup });
    return { outcome: "sent", telegramMessageId: sent.message_id };
  }

  // A media capsule fans out to one call per item; the FIRST delivered item is
  // the "primary" message id a later edit/delete should target (§11.2).
  let primary: number | undefined;
  for (let i = 0; i < media.length; i++) {
    const item = media[i];
    const opts: SendMediaOptions = {
      parseMode,
      ...(i === 0 && text ? { caption: text } : {}),
      ...(replyMarkup ? { replyMarkup } : {}),
    };
    const sent = await clientSendMedia(client, chatId, item.kind, item.upload, opts);
    if (primary === undefined) primary = sent.message_id;
  }
  return { outcome: "sent", telegramMessageId: primary };
}

export async function handleTelegramOut(batch: MessageBatch<unknown>, env: Env, deps: OutboundDeps = {}): Promise<void> {
  const resolver = deps.resolver ?? apiConnectionResolver(env);
  const rate = deps.limiter ?? limiter;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  for (const msg of batch.messages) {
    const parsed = SendEnvelope.safeParse(msg.body);
    if (!parsed.success) {
      log.warn("tg.out.malformed", "dropping malformed TG_OUT envelope", { error: JSON.stringify(parsed.error.issues) });
      continue;
    }
    const { request, attempt } = parsed.data;
    const chatId = telegramChatIdOf(request.chat.sessionId);
    if (!chatId) {
      log.warn("tg.out.bad-session", "dropping send with invalid session id", { sessionId: request.chat.sessionId });
      continue;
    }
    const conn = await resolver.resolve(request.chat.connectionId);
    if (!conn?.botToken) {
      log.warn("tg.out.no-token", "dropping send without a bot token", { connectionId: request.chat.connectionId });
      continue;
    }
    const client = new TelegramClient({ token: conn.botToken, apiBase: env.TELEGRAM_API_BASE });
    // Media to deliver: a `replaceMedia` edit targets one attachment; otherwise
    // the message's own media list.
    const mediaTarget = request.message.edit?.replaceMedia
      ? [request.message.edit.replaceMedia]
      : (request.message.media ?? []);
    const media = await resolveMessages(env, mediaTarget);

    // Token-bucket gate: wait inside the consumer for a short window, defer to
    // queue retry when the wait would be longer than MAX_RATE_WAIT_SECONDS. The
    // cost reserves GLOBAL tokens for the API calls this envelope fans out to
    // (typing indicator + one per media item), so bursts can't overshoot the
    // ~30/s budget into a 429 storm. Per-chat cadence stays 1/envelope.
    const cost = outboundCallCost(request.message, media.length);
    let ok = false;
    for (let gate = 0; gate < 2; gate++) {
      const decision = tryTelegramSend(rate, chatId, deps.nowMs?.(), cost);
      if (decision.ok) {
        ok = true;
        break;
      }
      if (decision.retryAfterSeconds > MAX_RATE_WAIT_SECONDS) {
        log.warn("tg.out.rate.slow", "rate window too long — deferring to queue retry", {
          sessionId: request.chat.sessionId,
          retryAfterSeconds: decision.retryAfterSeconds,
        });
        break;
      }
      await sleep(decision.retryAfterSeconds * 1000);
    }
    if (!ok) {
      msg.retry();
      continue;
    }

    try {
      const { outcome, telegramMessageId } = await executeSend(chatId, client, request, media);
      // Receipt the delivered message so a later engine edit/delete can target
      // it by the engine's own correlationId (best-effort — never fail the ack).
      if (request.correlationId) {
        if (outcome === "deleted") {
          await clearSendReceipt(env, request.correlationId);
        } else if (telegramMessageId !== undefined) {
          await storeSendReceipt(env, {
            correlationId: request.correlationId,
            telegramMessageId,
            chatId,
            connectionId: request.chat.connectionId,
            outcome,
            sentAt: new Date().toISOString(),
          });
        }
      }
      log.info("tg.out.sent", undefined, {
        sessionId: request.chat.sessionId,
        connectionId: request.chat.connectionId,
        media: media.length,
        outcome,
        attempt,
        telegramMessageId,
      });
    } catch (err) {
      if (err instanceof TelegramHttpError && err.isRateLimited) {
        log.warn("tg.out.429", "Telegram 429 flood control — deferring to queue retry", {
          sessionId: request.chat.sessionId,
          retryAfterSeconds: err.retryAfterSeconds,
        });
      } else {
        log.error("tg.out.failed", "Telegram send failed", {
          sessionId: request.chat.sessionId,
          connectionId: request.chat.connectionId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      msg.retry();
    }
  }
}

export type { TelegramSendRequest } from "@flenq/connectors";