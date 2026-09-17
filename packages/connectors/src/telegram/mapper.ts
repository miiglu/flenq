/**
 * Telegram update → normalized `InboundEvent` mapping (`connector-telegram-v1.md`
 * §5). Pure and unit-tested against the official example payloads. The consumer
 * downloads media (`PendingTelegramMedia` → getFile → R2) and passes the
 * resolved `MediaAttachment[]` back in via the context.
 */
import { kindFor, type InboundEvent, type MediaAttachment, type MediaKind } from "@flenq/shared";
import {
  TelegramMessage,
  TelegramUpdate,
  type TelegramCallbackQuery,
  type TelegramChat,
} from "./schemas";

export const TELEGRAM_CHANNEL = "telegram" as const;

export type TelegramUpdateKind = "message" | "edited_message" | "callback_query" | "other";

export interface PendingTelegramMedia {
  kind: MediaKind;
  fileId: string;
  fileUniqueId?: string;
  name?: string;
  mimeType?: string;
  width?: number;
  height?: number;
}

export interface TelegramMessageContext {
  connectionId: string;
  instanceId: string;
  /** Media already resolved to R2 by the consumer (attached to the event). */
  media?: MediaAttachment[];
  timestamp?: string;
}

export function telegramUpdateKind(update: TelegramUpdate): TelegramUpdateKind {
  if (update.callback_query) return "callback_query";
  if (update.message) return "message";
  if (update.edited_message) return "edited_message";
  return "other";
}

export function telegramMessageOf(update: TelegramUpdate): TelegramMessage | undefined {
  return (update.message ?? update.edited_message) as TelegramMessage | undefined;
}

export function telegramCallbackOf(update: TelegramUpdate): TelegramCallbackQuery | undefined {
  return update.callback_query;
}

export function isBotSender(message?: TelegramMessage): boolean {
  return message?.from?.is_bot === true;
}

export function telegramTextOf(message?: TelegramMessage): string {
  return message?.text ?? message?.caption ?? "";
}

/** Stable, channel-scoped session id — the memory scope for the flow. */
export function telegramSessionId(chat: Pick<TelegramChat, "id">): string {
  return `tg:${String(chat.id)}`; // > 32 bits possible → always a string
}

export function telegramSenderName(message?: TelegramMessage): string | undefined {
  const from = message?.from;
  if (!from) return undefined;
  return from.last_name ? `${from.first_name} ${from.last_name}` : from.first_name;
}

function largestPhoto(photos: NonNullable<TelegramMessage["photo"]>): { fileId: string; fileUniqueId?: string; width?: number; height?: number } {
  let pick: { fileId: string; fileUniqueId?: string; width?: number; height?: number } | undefined;
  let bestSize = 0;
  for (const p of photos) {
    const size = p.file_size ?? 0;
    if (size >= bestSize) {
      bestSize = size;
      pick = { fileId: p.file_id, fileUniqueId: p.file_unique_id, width: p.width, height: p.height };
    }
  }
  return pick ?? { fileId: photos[0]?.file_id ?? "", fileUniqueId: photos[0]?.file_unique_id };
}

/** Media the connector must download for an inbound message (best-effort). */
export function telegramPendingMediaOf(message: TelegramMessage): PendingTelegramMedia[] {
  const out: PendingTelegramMedia[] = [];
  if (message.photo && message.photo.length > 0) {
    const pick = largestPhoto(message.photo);
    out.push({ kind: "image", fileId: pick.fileId, fileUniqueId: pick.fileUniqueId, name: "photo.jpg", mimeType: "image/jpeg", width: pick.width, height: pick.height });
  }
  if (message.voice) {
    out.push({
      kind: "voice",
      fileId: message.voice.file_id,
      fileUniqueId: message.voice.file_unique_id,
      name: "voice.ogg",
      mimeType: message.voice.mime_type ?? "audio/ogg",
    });
  }
  if (message.document) {
    out.push({
      kind: kindFor(message.document.mime_type, message.document.file_name),
      fileId: message.document.file_id,
      fileUniqueId: message.document.file_unique_id,
      name: message.document.file_name ?? "file",
      mimeType: message.document.mime_type,
    });
  }
  return out;
}

/**
 * Relevancy gate for the webhook handler / consumer (skip bots & empty). Callback
 * queries pass when they carry `data` and a source chat (a tapped inline button
 * has no text/media, so the usual message checks don't apply).
 */
export function telegramInboundRelevance(
  update: TelegramUpdate,
):
  | { relevant: true; kind: Exclude<TelegramUpdateKind, "other">; message?: TelegramMessage; callback?: TelegramCallbackQuery }
  | { relevant: false; reason: string } {
  const kind = telegramUpdateKind(update);
  if (kind === "other") return { relevant: false, reason: "no message payload" };
  if (kind === "callback_query") {
    const callback = update.callback_query;
    if (!callback) return { relevant: false, reason: "callback_query missing payload" };
    if (!callback.message?.chat) return { relevant: false, reason: "callback_query has no source chat (message removed)" };
    return { relevant: true, kind, callback };
  }
  const message = telegramMessageOf(update) as TelegramMessage;
  if (isBotSender(message)) return { relevant: false, reason: "bot-sent message" };
  if (!telegramTextOf(message) && telegramPendingMediaOf(message).length === 0) {
    return { relevant: false, reason: "no text or media" };
  }
  return { relevant: true, kind, message };
}

/**
 * Normalized inbound event for the engine's `CHAT_QUEUE`. The engine already
 * dedupes on `event_id` + `instance_id`, so `tg:<update_id>` is the idempotency
 * key (a week-long silence makes ids reset randomly — that's inherent to the
 * provider and handled by the engine's KV dedupe).
 */
/**
 * Normalized `callback_query` inbound (Tier 1, `connector-telegram-v1.md` §11.2).
 * The connector auto-acks via `answerCallbackQuery`; the flow gates on this
 * event (`Wait`/`Listen` with kind `callback_query`). `message` carries the
 * tapped button's `data` as text so existing text-processing blocks still work;
 * the structured values live in `payload`.
 */
export function telegramCallbackToInbound(update: TelegramUpdate, context: TelegramMessageContext): InboundEvent {
  const callback = telegramCallbackOf(update);
  if (!callback?.message?.chat) throw new Error("telegramCallbackToInbound: update has no callback_query source chat");
  const now = context.timestamp ?? new Date().toISOString();
  const chat = callback.message.chat;
  const inbound: InboundEvent = {
    event_id: `tg:cb:${update.update_id}`,
    instance_id: context.instanceId,
    type: "callback_query",
    channel: TELEGRAM_CHANNEL,
    connectionId: context.connectionId,
    timestamp: now,
    message: {
      session_id: telegramSessionId(chat),
      sender: "User",
      sender_name: telegramSenderName(callback.message),
      text: callback.data ?? "",
      channel: TELEGRAM_CHANNEL,
      timestamp: now,
    },
    payload: {
      callbackQueryId: callback.id,
      data: callback.data,
      messageRef: { chatId: chat.id, messageId: callback.message.message_id },
      userId: callback.from.id,
    },
  };
  return inbound;
}

export function telegramUpdateToInbound(update: TelegramUpdate, context: TelegramMessageContext): InboundEvent {
  const message = telegramMessageOf(update);
  if (!message) throw new Error("telegramUpdateToInbound: update has no message payload");
  const now = context.timestamp ?? new Date().toISOString();
  const media = context.media && context.media.length > 0 ? context.media : undefined;
  const inbound: InboundEvent = {
    event_id: `tg:${update.update_id}`,
    instance_id: context.instanceId,
    type: "message",
    channel: TELEGRAM_CHANNEL,
    connectionId: context.connectionId,
    timestamp: now,
    message: {
      session_id: telegramSessionId(message.chat),
      sender: "User",
      sender_name: telegramSenderName(message),
      text: telegramTextOf(message),
      channel: TELEGRAM_CHANNEL,
      timestamp: now,
      ...(media ? { media } : {}),
    },
  };
  return inbound;
}