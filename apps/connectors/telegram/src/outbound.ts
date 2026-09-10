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
  tryTelegramSend,
  type TelegramRateLimiter,
  type TelegramUpload,
} from "@flenq/connectors";
import type { Env } from "./env";
import { SendEnvelope } from "./schemas";
import { apiConnectionResolver, type ConnectionResolver } from "./connection";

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

type SendOutcome = "sent" | "empty";

async function executeSend(
  chatId: string,
  client: TelegramClient,
  request: import("@flenq/connectors").TelegramSendRequest,
  media: Array<{ kind?: string; upload: TelegramUpload }>,
): Promise<SendOutcome> {
  const text = request.message.text ?? "";
  const parseMode = request.message.parseMode;

  if (media.length === 0) {
    if (!text) return "empty";
    await client.sendMessage(chatId, text, { parseMode });
    return "sent";
  }

  for (let i = 0; i < media.length; i++) {
    const item = media[i];
    const opts: import("@flenq/connectors").SendMediaOptions = {
      parseMode,
      ...(i === 0 && text ? { caption: text } : {}),
    };
    switch (item.kind) {
      case "image":
        await client.sendPhoto(chatId, item.upload, opts);
        break;
      case "voice":
        await client.sendVoice(chatId, item.upload, opts);
        break;
      default:
        await client.sendDocument(chatId, item.upload, opts);
    }
  }
  return "sent";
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
    const media = await resolveMessages(env, request.message.media ?? []);

    // Token-bucket gate: wait inside the consumer for a short window, defer to
    // queue retry when the wait would be longer than MAX_RATE_WAIT_SECONDS.
    let ok = false;
    for (let gate = 0; gate < 2; gate++) {
      const decision = tryTelegramSend(rate, chatId, deps.nowMs?.());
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
      const outcome = await executeSend(chatId, client, request, media);
      log.info("tg.out.sent", undefined, {
        sessionId: request.chat.sessionId,
        connectionId: request.chat.connectionId,
        media: media.length,
        outcome,
        attempt,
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