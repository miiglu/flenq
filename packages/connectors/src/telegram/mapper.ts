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

export type TelegramUpdateKind = "message" | "edited_message" | "callback_query" | "poll_answer" | "poll" | "other";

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
  if (update.poll_answer) return "poll_answer";
  if (update.poll) return "poll";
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
  // Tier 2 rich inbound (§11.3): the native media types beyond photo/voice/doc.
  if (message.audio) {
    out.push({
      kind: "audio",
      fileId: message.audio.file_id,
      fileUniqueId: message.audio.file_unique_id,
      name: message.audio.file_name ?? "audio",
      mimeType: message.audio.mime_type ?? "audio/mpeg",
    });
  }
  if (message.video) {
    out.push({
      kind: "video",
      fileId: message.video.file_id,
      fileUniqueId: message.video.file_unique_id,
      name: message.video.file_name ?? "video",
      mimeType: message.video.mime_type ?? "video/mp4",
    });
  }
  if (message.video_note) {
    out.push({
      kind: "videoNote",
      fileId: message.video_note.file_id,
      fileUniqueId: message.video_note.file_unique_id,
      name: "video-note.mp4",
      mimeType: message.video_note.mime_type ?? "video/mp4",
    });
  }
  if (message.animation) {
    out.push({
      kind: "animation",
      fileId: message.animation.file_id,
      fileUniqueId: message.animation.file_unique_id,
      name: message.animation.file_name ?? "animation",
      mimeType: message.animation.mime_type ?? "video/mp4",
    });
  }
  if (message.sticker) {
    out.push({
      kind: "sticker",
      fileId: message.sticker.file_id,
      fileUniqueId: message.sticker.file_unique_id,
      name: "sticker",
      mimeType: message.sticker.is_video ? "video/mp4" : "image/webp",
    });
  }
  return out;
}

/** Normalized structured payload for contact/location/venue messages (Tier 2). */
export function telegramStructuredPayload(
  message?: TelegramMessage,
): Record<string, unknown> | undefined {
  if (message?.contact) {
    const c = message.contact;
    return {
      contact: {
        phoneNumber: c.phone_number,
        firstName: c.first_name,
        ...(c.last_name ? { lastName: c.last_name } : {}),
        ...(c.user_id !== undefined ? { userId: c.user_id } : {}),
        ...(c.vcard ? { vcard: c.vcard } : {}),
      },
    };
  }
  if (message?.venue) {
    const v = message.venue;
    return {
      venue: {
        latitude: v.location.latitude,
        longitude: v.location.longitude,
        title: v.title,
        address: v.address,
        ...(v.foursquare_id ? { foursquareId: v.foursquare_id } : {}),
        ...(v.google_place_id ? { googlePlaceId: v.google_place_id } : {}),
      },
    };
  }
  if (message?.location) {
    const l = message.location;
    return {
      location: {
        latitude: l.latitude,
        longitude: l.longitude,
        ...(l.horizontal_accuracy !== undefined ? { horizontalAccuracy: l.horizontal_accuracy } : {}),
        ...(l.live_period !== undefined ? { livePeriod: l.live_period } : {}),
        ...(l.heading !== undefined ? { heading: l.heading } : {}),
      },
    };
  }
  return undefined;
}

/**
 * Relevancy gate for the webhook handler / consumer (skip bots & empty). Callback
 * queries pass when they carry `data` and a source chat (a tapped inline button
 * has no text/media, so the usual message checks don't apply). Poll votes
 * (`poll_answer`) pass with a voter identity; bare `poll` state refreshes are
 * provider noise and never wake a flow.
 */
export function telegramInboundRelevance(
  update: TelegramUpdate,
):
  | {
      relevant: true;
      kind: Exclude<TelegramUpdateKind, "other" | "poll">;
      message?: TelegramMessage;
      callback?: TelegramCallbackQuery;
      pollAnswer?: TelegramUpdate["poll_answer"];
    }
  | { relevant: false; reason: string } {
  const kind = telegramUpdateKind(update);
  if (kind === "other") return { relevant: false, reason: "no message payload" };
  if (kind === "poll") return { relevant: false, reason: "poll state refresh" };
  if (kind === "poll_answer") {
    const answer = update.poll_answer;
    if (!answer) return { relevant: false, reason: "poll_answer missing payload" };
    if (!answer.user && !answer.voter_chat) return { relevant: false, reason: "poll_answer has no voter identity" };
    return { relevant: true, kind, pollAnswer: answer };
  }
  if (kind === "callback_query") {
    const callback = update.callback_query;
    if (!callback) return { relevant: false, reason: "callback_query missing payload" };
    if (!callback.message?.chat) return { relevant: false, reason: "callback_query has no source chat (message removed)" };
    return { relevant: true, kind, callback };
  }
  const message = telegramMessageOf(update) as TelegramMessage;
  if (isBotSender(message)) return { relevant: false, reason: "bot-sent message" };
  if (!telegramTextOf(message) && telegramPendingMediaOf(message).length === 0 && !telegramStructuredPayload(message)) {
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

/**
 * Normalized `poll_answer` inbound (Tier 2, `connector-telegram-v1.md` §11.3).
 * The vote has no chat object: the session is `voter_chat.id ?? user.id`
 * (correct for private chats and anonymous group votes; a non-anonymous group
 * vote resolves to the voter's private session — v1 limitation).
 * `message.text` carries the chosen option ids so plain text branches work;
 * the structure lives in `payload`.
 */
export function telegramPollAnswerToInbound(update: TelegramUpdate, context: TelegramMessageContext): InboundEvent {
  const answer = update.poll_answer;
  if (!answer) throw new Error("telegramPollAnswerToInbound: update has no poll_answer payload");
  const chatId = answer.voter_chat?.id ?? answer.user?.id;
  if (chatId === undefined) throw new Error("telegramPollAnswerToInbound: poll_answer has no voter identity");
  const now = context.timestamp ?? new Date().toISOString();
  const user = answer.user;
  const senderName = answer.voter_chat?.title ?? (user ? (user.last_name ? `${user.first_name} ${user.last_name}` : user.first_name) : undefined);
  const inbound: InboundEvent = {
    event_id: `tg:pa:${update.update_id}`,
    instance_id: context.instanceId,
    type: "poll_answer",
    channel: TELEGRAM_CHANNEL,
    connectionId: context.connectionId,
    timestamp: now,
    message: {
      session_id: telegramSessionId({ id: chatId }),
      sender: "User",
      sender_name: senderName,
      text: answer.option_ids.map(String).join(","),
      channel: TELEGRAM_CHANNEL,
      timestamp: now,
    },
    payload: {
      pollId: answer.poll_id,
      optionIds: answer.option_ids,
      ...(user ? { userId: user.id } : {}),
      ...(answer.voter_chat ? { voterChatId: answer.voter_chat.id } : {}),
    },
  };
  return inbound;
}

export function telegramUpdateToInbound(update: TelegramUpdate, context: TelegramMessageContext): InboundEvent {
  const message = telegramMessageOf(update);
  if (!message) throw new Error("telegramUpdateToInbound: update has no message payload");
  const now = context.timestamp ?? new Date().toISOString();
  const media = context.media && context.media.length > 0 ? context.media : undefined;
  const structured = telegramStructuredPayload(message);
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
    ...(structured ? { payload: structured } : {}),
  };
  return inbound;
}