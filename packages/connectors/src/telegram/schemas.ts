/**
 * Zod contracts for the Telegram Bot API (v1 span, `connector-telegram-v1.md` §5.3).
 *
 * Subsets are deliberately minimal (the fields a channel connector consumes) and
 * every object is `.passthrough()` so new Telegram API fields never break parsing
 * — extras are preserved at runtime and ignored by the types.
 */
import { z } from "zod";

/** `parse_mode` values accepted by send* methods. */
export const TelegramParseMode = z.enum(["HTML", "MarkdownV2", "Markdown"]);
export type TelegramParseMode = z.infer<typeof TelegramParseMode>;

export const TelegramUser = z
  .object({
    id: z.number(), // ≤ 52 significant bits — safe as a JS number
    is_bot: z.boolean(),
    first_name: z.string(),
    last_name: z.string().optional(),
    username: z.string().optional(),
    language_code: z.string().optional(),
  })
  .passthrough();
export type TelegramUser = z.infer<typeof TelegramUser>;

export const TelegramChat = z
  .object({
    id: z.number(), // > 32 bits possible — serialize as string where used as an id
    type: z.enum(["private", "group", "supergroup", "channel"]),
    title: z.string().optional(),
    username: z.string().optional(),
    first_name: z.string().optional(),
    last_name: z.string().optional(),
  })
  .passthrough();
export type TelegramChat = z.infer<typeof TelegramChat>;

export const TelegramPhotoSize = z
  .object({
    file_id: z.string(),
    file_unique_id: z.string(),
    width: z.number(),
    height: z.number(),
    file_size: z.number().optional(),
  })
  .passthrough();
export type TelegramPhotoSize = z.infer<typeof TelegramPhotoSize>;

export const TelegramVoice = z
  .object({
    file_id: z.string(),
    file_unique_id: z.string(),
    duration: z.number(),
    mime_type: z.string().optional(),
    file_size: z.number().optional(),
  })
  .passthrough();
export type TelegramVoice = z.infer<typeof TelegramVoice>;

export const TelegramDocument = z
  .object({
    file_id: z.string(),
    file_unique_id: z.string(),
    file_name: z.string().optional(),
    mime_type: z.string().optional(),
    file_size: z.number().optional(),
  })
  .passthrough();
export type TelegramDocument = z.infer<typeof TelegramDocument>;

export const TelegramMessage = z
  .object({
    message_id: z.number(),
    date: z.number(),
    chat: TelegramChat,
    from: TelegramUser.optional(),
    text: z.string().optional(),
    caption: z.string().optional(),
    photo: z.array(TelegramPhotoSize).optional(),
    voice: TelegramVoice.optional(),
    document: TelegramDocument.optional(),
    media_group_id: z.string().optional(),
  })
  .passthrough();
export type TelegramMessage = z.infer<typeof TelegramMessage>;

export const TelegramUpdate = z
  .object({
    update_id: z.number(), // monotonic; resets to random after ~a week of silence
    message: TelegramMessage.optional(),
    edited_message: TelegramMessage.optional(),
  })
  .passthrough();
export type TelegramUpdate = z.infer<typeof TelegramUpdate>;

export const TelegramFile = z
  .object({
    file_id: z.string(),
    file_unique_id: z.string(),
    file_size: z.number().optional(),
    file_path: z.string().optional(),
  })
  .passthrough();
export type TelegramFile = z.infer<typeof TelegramFile>;

export const TelegramWebhookInfo = z
  .object({
    url: z.string(),
    has_custom_certificate: z.boolean(),
    pending_update_count: z.number(),
    ip_address: z.string().optional(),
    last_error_date: z.number().optional(),
    last_error_message: z.string().optional(),
    max_connections: z.number().optional(),
    allowed_updates: z.array(z.string()).optional(),
  })
  .passthrough();
export type TelegramWebhookInfo = z.infer<typeof TelegramWebhookInfo>;

/**
 * Internal `/send` body accepted by `apps/connectors/telegram` from the engine
 * (`connector-telegram-v1.md` §6). `chat.sessionId` is the serialized chat id.
 */
export const TelegramSendRequest = z.object({
  chat: z.object({
    connectionId: z.string(),
    sessionId: z.string(),
  }),
  message: z.object({
    text: z.string().default(""),
    parseMode: TelegramParseMode.optional(),
    media: z
      .array(
        z.object({
          kind: z.string().optional(),
          url: z.string(),
          key: z.string().optional(),
          contentType: z.string().optional(),
          name: z.string().optional(),
        }),
      )
      .optional(),
  }),
});
export type TelegramSendRequest = z.infer<typeof TelegramSendRequest>;

/** `send*` accept a Telegram file_id string, an https URL, or an upload. */
export type TelegramUpload = {
  /** Raw bytes to upload (multipart). Workers-safe: Workerd + Node Blob work. */
  data: Blob | ArrayBuffer | Uint8Array;
  filename: string;
  contentType?: string;
};
export type TelegramUploadInput = string | TelegramUpload;