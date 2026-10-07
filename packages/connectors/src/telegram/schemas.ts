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

/** Poll option (`connector-telegram-v1.md` §11.3, Tier 2). */
export const TelegramPollOption = z
  .object({
    text: z.string(),
    voter_count: z.number(),
  })
  .passthrough();
export type TelegramPollOption = z.infer<typeof TelegramPollOption>;

/** Poll state (`poll` update carries the refreshed results). */
export const TelegramPoll = z
  .object({
    id: z.string(),
    question: z.string(),
    options: z.array(TelegramPollOption),
    total_voter_count: z.number(),
    is_closed: z.boolean(),
    is_anonymous: z.boolean(),
    type: z.string(), // "regular" | "quiz"
    allows_multiple_answers: z.boolean(),
    correct_option_id: z.number().optional(),
  })
  .passthrough();
export type TelegramPoll = z.infer<typeof TelegramPoll>;

/**
 * A user's vote (`poll_answer` update) — the Tier 2 event flows branch on.
 * Carries no chat: the session falls back to `voter_chat.id ?? user.id`
 * (private chats have chat.id === user.id).
 */
export const TelegramPollAnswer = z
  .object({
    poll_id: z.string(),
    user: TelegramUser.optional(),
    voter_chat: TelegramChat.optional(),
    option_ids: z.array(z.number()),
  })
  .passthrough();
export type TelegramPollAnswer = z.infer<typeof TelegramPollAnswer>;

/** Shared contact card (inbound `contact` + outbound `sendContact`). */
export const TelegramContact = z
  .object({
    phone_number: z.string(),
    first_name: z.string(),
    last_name: z.string().optional(),
    user_id: z.number().optional(),
    vcard: z.string().optional(),
  })
  .passthrough();
export type TelegramContact = z.infer<typeof TelegramContact>;

/** Geo point (inbound `location`/`venue` + outbound sends). */
export const TelegramLocation = z
  .object({
    latitude: z.number(),
    longitude: z.number(),
    horizontal_accuracy: z.number().optional(),
    live_period: z.number().optional(),
    heading: z.number().optional(),
    proximity_alert_radius: z.number().optional(),
  })
  .passthrough();
export type TelegramLocation = z.infer<typeof TelegramLocation>;

/** Place attached to a location (inbound `venue` + outbound `sendVenue`). */
export const TelegramVenue = z
  .object({
    location: TelegramLocation,
    title: z.string(),
    address: z.string(),
    foursquare_id: z.string().optional(),
    foursquare_type: z.string().optional(),
    google_place_id: z.string().optional(),
    google_place_type: z.string().optional(),
  })
  .passthrough();
export type TelegramVenue = z.infer<typeof TelegramVenue>;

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
    audio: z
      .object({
        file_id: z.string(),
        file_unique_id: z.string(),
        duration: z.number(),
        performer: z.string().optional(),
        title: z.string().optional(),
        file_name: z.string().optional(),
        mime_type: z.string().optional(),
        file_size: z.number().optional(),
      })
      .passthrough()
      .optional(),
    video: z
      .object({
        file_id: z.string(),
        file_unique_id: z.string(),
        width: z.number(),
        height: z.number(),
        duration: z.number(),
        file_name: z.string().optional(),
        mime_type: z.string().optional(),
        file_size: z.number().optional(),
      })
      .passthrough()
      .optional(),
    video_note: z
      .object({
        file_id: z.string(),
        file_unique_id: z.string(),
        length: z.number(),
        duration: z.number(),
        mime_type: z.string().optional(),
        file_size: z.number().optional(),
      })
      .passthrough()
      .optional(),
    animation: z
      .object({
        file_id: z.string(),
        file_unique_id: z.string(),
        width: z.number(),
        height: z.number(),
        duration: z.number(),
        file_name: z.string().optional(),
        mime_type: z.string().optional(),
        file_size: z.number().optional(),
      })
      .passthrough()
      .optional(),
    sticker: z
      .object({
        file_id: z.string(),
        file_unique_id: z.string(),
        type: z.string().optional(),
        width: z.number().optional(),
        height: z.number().optional(),
        is_animated: z.boolean().optional(),
        is_video: z.boolean().optional(),
      })
      .passthrough()
      .optional(),
    /** Tier 2 rich inbound (§11.3): structured content carried alongside text/media. */
    contact: TelegramContact.optional(),
    location: TelegramLocation.optional(),
    venue: TelegramVenue.optional(),
    media_group_id: z.string().optional(),
  })
  .passthrough();
export type TelegramMessage = z.infer<typeof TelegramMessage>;

export const TelegramCallbackQuery = z
  .object({
    id: z.string(),
    from: TelegramUser,
    /** `data` is required for buttons with `callback_data`; absent for url/web_app. */
    data: z.string().optional(),
    message: TelegramMessage.optional(),
    chat_instance: z.string().optional(),
  })
  .passthrough();
export type TelegramCallbackQuery = z.infer<typeof TelegramCallbackQuery>;

export const TelegramUpdate = z
  .object({
    update_id: z.number(), // monotonic; resets to random after ~a week of silence
    message: TelegramMessage.optional(),
    edited_message: TelegramMessage.optional(),
    callback_query: TelegramCallbackQuery.optional(),
    /** Tier 2 (§11.3): poll state refresh (results) — informational, not an event. */
    poll: TelegramPoll.optional(),
    /** Tier 2 (§11.3): a user's vote — published as a `poll_answer` InboundEvent. */
    poll_answer: TelegramPollAnswer.optional(),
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
 * Inline / reply keyboard markup (Tier 1, `connector-telegram-v1.md` §11.2).
 * Built from the block config (rows of labelled buttons) and serialized to the
 * provider's `reply_markup` on the way out. `.passthrough()` so new button
 * kinds (e.g. `web_app`, `login_url`) keep working without schema churn.
 */
export const TelegramInlineButton = z
  .object({
    text: z.string(),
    url: z.string().optional(),
    callback_data: z.string().optional(),
    web_app: z.record(z.unknown()).optional(),
  })
  .passthrough();
export type TelegramInlineButton = z.infer<typeof TelegramInlineButton>;

export const TelegramReplyButton = z
  .object({
    text: z.string(),
    request_contact: z.boolean().optional(),
    request_location: z.boolean().optional(),
  })
  .passthrough();
export type TelegramReplyButton = z.infer<typeof TelegramReplyButton>;

export const TelegramInlineKeyboard = z.object({
  /** Distinguishes inline (buttons beneath the message) from reply keyboards. */
  inline: z.literal(true),
  /**
   * May be empty: on an edit, `inline_keyboard: []` strips the message's
   * buttons (the "consumed-once" pattern — a tapped Confirm can't be re-tapped).
   */
  rows: z.array(z.array(TelegramInlineButton)),
  /** Passed straight to `InlineKeyboardMarkup.*` — never the reply-keyboard fields. */
  options: z
    .object({
      resize: z.boolean().optional(),
      one_time: z.boolean().optional(),
      selective: z.boolean().optional(),
    })
    .optional(),
});
export type TelegramInlineKeyboard = z.infer<typeof TelegramInlineKeyboard>;

export const TelegramReplyKeyboard = z.object({
  inline: z.literal(false),
  rows: z.array(z.array(TelegramReplyButton)).min(1),
  /** Reply-keyboard controls: force a reply (ForceReply) or remove the keyboard. */
  mode: z.enum(["markup", "force", "remove"]).default("markup"),
  options: z
    .object({
      resize: z.boolean().optional(),
      one_time: z.boolean().optional(),
      selective: z.boolean().optional(),
    })
    .optional(),
});
export type TelegramReplyKeyboard = z.infer<typeof TelegramReplyKeyboard>;

/** UTF-8 byte length without Node's Buffer (Workers: TextEncoder is provided). */
function utf8Bytes(s: string): number {
  return new TextEncoder().encode(s).byteLength;
}

/**
 * Provider hard limits enforced up front so a bad keyboard 400s at `/send`
 * (where the builder sees it) instead of retrying into the DLQ:
 *   ≤ 100 buttons total, inline text 1–64 chars, `callback_data` ≤ 64 UTF-8
 *   bytes, reply text 1–128 chars. Inline keyboards may be empty (`rows: []`) —
 *   that's how an edit strips a consumed message's buttons.
 */
export const TelegramKeyboard = z
  .discriminatedUnion("inline", [TelegramInlineKeyboard, TelegramReplyKeyboard])
  .superRefine((kb, ctx) => {
    if (kb.inline) {
      const buttons = kb.rows.flat() as TelegramInlineButton[];
      if (buttons.length > 100) {
        ctx.addIssue({ code: "custom", path: ["rows"], message: `keyboard exceeds the 100-button limit (${buttons.length})` });
      }
      for (const b of buttons) {
        if (b.text.length < 1 || b.text.length > 64) {
          ctx.addIssue({ code: "custom", path: ["text"], message: `inline button text must be 1–64 chars (${b.text.length})` });
        }
        if (b.callback_data && utf8Bytes(b.callback_data) > 64) {
          ctx.addIssue({ code: "custom", path: ["callback_data"], message: "inline button callback_data exceeds 64 bytes" });
        }
      }
    } else {
      const buttons = kb.rows.flat() as TelegramReplyButton[];
      if (buttons.length > 100) {
        ctx.addIssue({ code: "custom", path: ["rows"], message: `keyboard exceeds the 100-button limit (${buttons.length})` });
      }
      for (const b of buttons) {
        if (b.text.length < 1 || b.text.length > 128) {
          ctx.addIssue({ code: "custom", path: ["text"], message: `reply button text must be 1–128 chars (${b.text.length})` });
        }
      }
    }
  });
export type TelegramKeyboard = z.infer<typeof TelegramKeyboard>;

/**
 * Internal `/send` body accepted by `apps/connectors/telegram` from the engine
 * (`connector-telegram-v1.md` §6). `chat.sessionId` is the serialized chat id.
 *
 * `message.edit` and `message.delete` are mutually exclusive lifecycle actions
 * (they target an already-sent message; `text`/`media` then act as the edit
 * payload). `message.action` sends `sendChatAction` before the message so the
 * client shows a typing indicator during long engine turns.
 */
export const TelegramSendRequest = z.object({
  chat: z.object({
    connectionId: z.string(),
    sessionId: z.string(),
  }),
  /**
   * Engine's stable reference for this send. The connector stores an outbox
   * receipt (`telegramMessageId`) under this id after delivery so the engine can
   * later edit/delete that exact message without the user tapping it (the
   * callback path already carries `messageRef.messageId`).
   */
  correlationId: z.string().optional(),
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
    keyboard: TelegramKeyboard.optional(),
    /** Typing indicator via `sendChatAction` (Tier 1). */
    action: z
      .object({
        type: z.literal("typing"),
      })
      .optional(),
    /** Edit an already-sent message: `messageId` + the new payload. */
    edit: z
      .object({
        messageId: z.number(),
        /** Swap the media of an existing media message (editMessageMedia). */
        replaceMedia: z
          .object({
            kind: z.string().optional(),
            url: z.string(),
            key: z.string().optional(),
            contentType: z.string().optional(),
            name: z.string().optional(),
          })
          .optional(),
      })
      .optional(),
    /** Delete an already-sent message (Tier 1). */
    delete: z.boolean().optional(),
    /**
     * Tier 2 structured kinds (§11.3) — presence dispatches the Bot API method
     * (`sendPoll`/`sendContact`/`sendLocation`/`sendVenue`) instead of the
     * text/media path. `text` stays the caption/fallback.
     */
    poll: z
      .object({
        question: z.string().min(1),
        /** 2–10 options, each 1–100 chars after trimming (provider limits). */
        options: z.array(z.string().min(1)).min(2).max(10),
        isQuiz: z.boolean().optional(),
        /** 0-based id of the right answer option. Required by Telegram when isQuiz is true. */
        correct_option_id: z.number().int().min(0).optional(),
        allowsMultipleAnswers: z.boolean().optional(),
        /** Auto-close after N seconds (provider: 5–86400). */
        openPeriod: z.number().int().min(5).max(86400).optional(),
        isAnonymous: z.boolean().optional(),
      })
      .optional(),
    contact: z
      .object({
        phoneNumber: z.string().min(1),
        firstName: z.string().min(1),
        lastName: z.string().optional(),
        vcard: z.string().optional(),
      })
      .optional(),
    location: z
      .object({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        horizontalAccuracy: z.number().optional(),
        livePeriod: z.number().int().min(60).max(86400).optional(),
        heading: z.number().int().min(1).max(360).optional(),
      })
      .optional(),
    venue: z
      .object({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        title: z.string().min(1),
        address: z.string().min(1),
        foursquareId: z.string().optional(),
        googlePlaceId: z.string().optional(),
      })
      .optional(),
    /** Pin the message this send delivers (pinChatMessage). */
    pin: z.boolean().optional(),
    /**
     * Forward the delivered message onward (forwardMessage): a raw chat id
     * (`-100…`) or a public `@username`.
     */
    forwardTo: z.string().optional(),
    /** Reply to a specific prior message (reply_parameters.message_id). */
    replyTo: z.number().optional(),
    /** Deliver `media[]` as one Telegram album (sendMediaGroup) — 2–10 items. */
    mediaGroup: z.boolean().optional(),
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