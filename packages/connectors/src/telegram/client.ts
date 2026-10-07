/**
 * Telegram Bot API client (`connector-telegram-v1.md` §2, §6). Pure + injectable:
 * `fetchFn` and `apiBase` are parameters so unit tests run against a fake fetch in
 * Node without polluting the Worker path. The connector worker is the only place
 * that ever calls Telegram; nothing else holds a bot token.
 */
import {
  TelegramFile,
  TelegramMessage,
  TelegramParseMode,
  TelegramPoll,
  TelegramUpdate,
  TelegramWebhookInfo,
  TelegramUser,
  type TelegramKeyboard,
  type TelegramUploadInput,
} from "./schemas";

export type FetchFunction = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface TelegramClientOptions {
  /** BotFather token — kept in the connector worker's runtime only. */
  token: string;
  /** Base API host. Overridable in tests. */
  apiBase?: string;
  fetchFn?: FetchFunction;
  /** Abort after this many ms (0/undefined = no timeout). */
  timeoutMs?: number;
}

export interface TelegramErrorBag {
  errorCode?: number;
  retryAfterSeconds?: number;
  migrateToChatId?: number;
  parameters?: unknown;
  description?: string;
}

export class TelegramHttpError extends Error {
  readonly errorCode?: number;
  readonly retryAfterSeconds?: number;
  readonly migrateToChatId?: number;
  readonly parameters?: unknown;

  constructor(message: string, bag: TelegramErrorBag = {}) {
    super(message);
    this.name = "TelegramHttpError";
    this.errorCode = bag.errorCode;
    this.retryAfterSeconds = bag.retryAfterSeconds;
    this.migrateToChatId = bag.migrateToChatId;
    this.parameters = bag.parameters;
  }

  /** 429 flood control → wait `retryAfterSeconds` (never busy-loop). */
  get isRateLimited(): boolean {
    return this.errorCode === 429;
  }
}

/** Extract a typed error bag from a non-`ok` Bot API envelope. */
export function telegramErrorFrom(json: unknown): TelegramHttpError {
  const o = (json ?? {}) as Record<string, unknown>;
  const params = (o.parameters ?? {}) as Record<string, unknown>;
  const retryAfter = typeof params.retry_after === "number" ? params.retry_after : undefined;
  const migrateTo = typeof params.migrate_to_chat_id === "number" ? params.migrate_to_chat_id : undefined;
  const code = typeof o.error_code === "number" ? o.error_code : undefined;
  const description = typeof o.description === "string" ? o.description : undefined;
  return new TelegramHttpError(
    `${description ?? "Telegram API error"}${code !== undefined ? ` (${code})` : ""}`,
    { errorCode: code, retryAfterSeconds: retryAfter, migrateToChatId: migrateTo, parameters: o.parameters },
  );
}

export interface SendMessageOptions {
  parseMode?: TelegramParseMode;
  disableNotification?: boolean;
  protectContent?: boolean;
  replyParameters?: Record<string, unknown>;
  replyMarkup?: unknown;
}

export interface SendMediaOptions extends SendMessageOptions {
  caption?: string;
}

/** `sendChatAction` values (Tier 1 uses `typing`; the others are forward-proofed). */
export type TelegramChatAction =
  | "typing"
  | "upload_photo"
  | "record_video"
  | "upload_video"
  | "record_voice"
  | "upload_voice"
  | "upload_document"
  | "choose_sticker"
  | "find_location"
  | "record_video_note"
  | "upload_video_note";

export interface EditMessageOptions {
  parseMode?: TelegramParseMode;
  replyMarkup?: unknown;
}

export interface EditMediaOptions extends EditMessageOptions {
  caption?: string;
}

/**
 * Serialize a `TelegramKeyboard` (the block-config shape) to the provider's
 * `reply_markup`. Inline keyboards always produce `inline_keyboard`; reply
 * keyboards control the on-screen keys (`keyboard`), force a reply (`force_reply`),
 * or dismiss them (`remove_keyboard`) per `TelegramReplyKeyboard.mode`.
 */
export function keyboardToReplyMarkup(keyboard: TelegramKeyboard): Record<string, unknown> {
  const rows = keyboard.rows.map((row) => row.map((b) => ({ ...b })));
  if (keyboard.inline) return { inline_keyboard: rows };
  const o = keyboard.options;
  if (keyboard.mode === "force") return { force_reply: true, ...(o?.selective ? { selective: true } : {}) };
  if (keyboard.mode === "remove") return { remove_keyboard: true, ...(o?.selective ? { selective: true } : {}) };
  return {
    keyboard: rows,
    ...(o?.resize ? { resize_keyboard: true } : {}),
    ...(o?.one_time ? { one_time_keyboard: true } : {}),
    ...(o?.selective ? { selective: true } : {}),
  };
}

export interface SetWebhookOptions {
  secretToken?: string;
  allowedUpdates?: string[];
  maxConnections?: number;
  dropPendingUpdates?: boolean;
}

export class TelegramClient {
  private readonly apiBase: string;
  private readonly token: string;
  private readonly fetchFn: FetchFunction;
  private readonly timeoutMs: number;

  constructor(options: TelegramClientOptions) {
    this.apiBase = (options.apiBase ?? "https://api.telegram.org").replace(/\/$/, "");
    this.token = options.token;
    // Late-bound so calls are a bare `fetch(...)` — workerd's platform `fetch`
    // throws `Illegal invocation` when invoked as a method (wrong `this`). Tests
    // inject a fake fetchFn; real runtime gets the global.
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 0;
  }

  private signal(): AbortSignal | undefined {
    if (!this.timeoutMs) return undefined;
    const controller = new AbortController();
    setTimeout(() => controller.abort(), this.timeoutMs);
    return controller.signal;
  }

  private async request<T>(method: string, params: Record<string, unknown> = {}, opts: { form?: FormData } = {}): Promise<T> {
    const url = `${this.apiBase}/bot${this.token}/${method}`;
    const init: RequestInit = { method: "POST", signal: this.signal() };
    if (opts.form) {
      init.body = opts.form; // multipart: content-type + boundary set by the runtime
    } else {
      init.headers = { "content-type": "application/json" };
      init.body = JSON.stringify(params);
    }
    const { fetchFn } = this;
    const res = await fetchFn(url, init);
    const text = await res.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new TelegramHttpError(`Non-JSON response from ${method} (HTTP ${res.status})`, { errorCode: res.status });
    }
    const envelope = (json ?? {}) as Record<string, unknown>;
    if (envelope.ok !== true) {
      throw telegramErrorFrom(json);
    }
    return envelope.result as T;
  }

  private toBlob(upload: Exclude<TelegramUploadInput, string>): Blob {
    if (upload.data instanceof Blob) return upload.data;
    return new Blob([upload.data], { type: upload.contentType });
  }

  /** Validate the token; returns the bot's User (Connection UI "Test"). */
  async getMe(): Promise<TelegramUser> {
    return TelegramUser.parse(await this.request("getMe"));
  }

  async setWebhook(url: string, opts: SetWebhookOptions = {}): Promise<boolean> {
    const params: Record<string, unknown> = { url };
    if (opts.secretToken) params.secret_token = opts.secretToken;
    if (opts.allowedUpdates) params.allowed_updates = opts.allowedUpdates;
    if (opts.maxConnections !== undefined) params.max_connections = opts.maxConnections;
    if (opts.dropPendingUpdates) params.drop_pending_updates = true;
    const result = await this.request("setWebhook", params);
    return result === true;
  }

  async deleteWebhook(opts: { dropPendingUpdates?: boolean } = {}): Promise<boolean> {
    const result = await this.request("deleteWebhook", opts.dropPendingUpdates ? { drop_pending_updates: true } : {});
    return result === true;
  }

  async getWebhookInfo(): Promise<TelegramWebhookInfo> {
    return TelegramWebhookInfo.parse(await this.request("getWebhookInfo"));
  }

  /** Resolve a file_id → download path (valid for ≥ 1 h after this call). */
  async getFile(fileId: string): Promise<TelegramFile> {
    return TelegramFile.parse(await this.request("getFile", { file_id: fileId }));
  }

  /** Download a file body from the `file/bot<token>/<path>` endpoint. */
  async downloadFile(filePath: string): Promise<{ data: ArrayBuffer; contentType: string }> {
    const url = `${this.apiBase}/file/bot${this.token}/${filePath}`;
    const res = await this.fetchFn(url, { method: "GET", signal: this.signal() });
    if (!res.ok) {
      throw new TelegramHttpError(`File download failed (HTTP ${res.status})`, { errorCode: res.status });
    }
    return {
      data: await res.arrayBuffer(),
      contentType: res.headers.get("content-type") ?? "application/octet-stream",
    };
  }

  /** Send a text message. `text` is required and 1–4096 chars after parsing. */
  async sendMessage(chatId: string | number, text: string, opts: SendMessageOptions = {}): Promise<TelegramMessage> {
    const params: Record<string, unknown> = { chat_id: chatId, text };
    if (opts.parseMode) params.parse_mode = opts.parseMode;
    if (opts.disableNotification) params.disable_notification = true;
    if (opts.protectContent) params.protect_content = true;
    if (opts.replyParameters) params.reply_parameters = opts.replyParameters;
    if (opts.replyMarkup) params.reply_markup = opts.replyMarkup;
    return TelegramMessage.parse(await this.request("sendMessage", params));
  }

  private async sendMedia<T>(method: string, partName: string, chatId: string | number, media: TelegramUploadInput, opts: SendMediaOptions): Promise<T> {
    if (typeof media === "string") {
      const params: Record<string, unknown> = { chat_id: chatId, [partName]: media };
      if (opts.caption) params.caption = opts.caption;
      if (opts.parseMode) params.parse_mode = opts.parseMode;
      if (opts.disableNotification) params.disable_notification = true;
      if (opts.protectContent) params.protect_content = true;
      if (opts.replyParameters) params.reply_parameters = opts.replyParameters;
      return this.request<T>(method, params);
    }
    const form = new FormData();
    form.set("chat_id", String(chatId));
    if (opts.caption) form.set("caption", opts.caption);
    if (opts.parseMode) form.set("parse_mode", opts.parseMode);
    form.set(partName, this.toBlob(media), media.filename);
    return this.request<T>(method, {}, { form });
  }

  async sendPhoto(chatId: string | number, photo: TelegramUploadInput, opts: SendMediaOptions = {}): Promise<TelegramMessage> {
    return this.sendMedia<TelegramMessage>("sendPhoto", "photo", chatId, photo, opts);
  }

  async sendVoice(chatId: string | number, voice: TelegramUploadInput, opts: SendMediaOptions = {}): Promise<TelegramMessage> {
    return this.sendMedia<TelegramMessage>("sendVoice", "voice", chatId, voice, opts);
  }

  async sendDocument(chatId: string | number, document: TelegramUploadInput, opts: SendMediaOptions = {}): Promise<TelegramMessage> {
    return this.sendMedia<TelegramMessage>("sendDocument", "document", chatId, document, opts);
  }

  /** Native media sends (Tier 1, `connector-telegram-v1.md` §11.2). */
  async sendAudio(chatId: string | number, audio: TelegramUploadInput, opts: SendMediaOptions = {}): Promise<TelegramMessage> {
    return this.sendMedia<TelegramMessage>("sendAudio", "audio", chatId, audio, opts);
  }

  async sendVideo(chatId: string | number, video: TelegramUploadInput, opts: SendMediaOptions = {}): Promise<TelegramMessage> {
    return this.sendMedia<TelegramMessage>("sendVideo", "video", chatId, video, opts);
  }

  async sendAnimation(chatId: string | number, animation: TelegramUploadInput, opts: SendMediaOptions = {}): Promise<TelegramMessage> {
    return this.sendMedia<TelegramMessage>("sendAnimation", "animation", chatId, animation, opts);
  }

  async sendVideoNote(chatId: string | number, videoNote: TelegramUploadInput, opts: SendMediaOptions = {}): Promise<TelegramMessage> {
    return this.sendMedia<TelegramMessage>("sendVideoNote", "video_note", chatId, videoNote, opts);
  }

  async sendSticker(chatId: string | number, sticker: TelegramUploadInput, opts: SendMediaOptions = {}): Promise<TelegramMessage> {
    return this.sendMedia<TelegramMessage>("sendSticker", "sticker", chatId, sticker, opts);
  }

  /** Show a typing indicator while the engine thinks (Tier 1). */
  async sendChatAction(chatId: string | number, action: TelegramChatAction): Promise<boolean> {
    const result = await this.request("sendChatAction", { chat_id: chatId, action });
    return result === true;
  }

  /** Acknowledge a callback query (button tap) — empty `ok` for v1. */
  async answerCallbackQuery(callbackQueryId: string, opts: { text?: string; showAlert?: boolean } = {}): Promise<boolean> {
    const params: Record<string, unknown> = { callback_query_id: callbackQueryId };
    if (opts.text) params.text = opts.text;
    if (opts.showAlert !== undefined) params.show_alert = opts.showAlert;
    const result = await this.request("answerCallbackQuery", params);
    return result === true;
  }

  /** Edit an already-sent text message (Tier 1 lifecycle, e.g. "Confirming… → Confirmed ✓"). */
  async editMessageText(chatId: string | number, messageId: number, text: string, opts: EditMessageOptions = {}): Promise<TelegramMessage> {
    const params: Record<string, unknown> = { chat_id: chatId, message_id: messageId, text };
    if (opts.parseMode) params.parse_mode = opts.parseMode;
    if (opts.replyMarkup) params.reply_markup = opts.replyMarkup;
    return TelegramMessage.parse(await this.request("editMessageText", params));
  }

  /** Swap the media of an existing message (`type` is the Bot API media type). */
  async editMessageMedia(
    chatId: string | number,
    messageId: number,
    type: string,
    media: TelegramUploadInput,
    opts: EditMediaOptions = {},
  ): Promise<TelegramMessage> {
    if (typeof media === "string") {
      const params: Record<string, unknown> = {
        chat_id: chatId,
        message_id: messageId,
        media: {
          type,
          media,
          ...(opts.caption ? { caption: opts.caption } : {}),
          ...(opts.parseMode ? { parse_mode: opts.parseMode } : {}),
        },
      };
      if (opts.replyMarkup) params.reply_markup = opts.replyMarkup;
      return TelegramMessage.parse(await this.request("editMessageMedia", params));
    }
    const form = new FormData();
    form.set("chat_id", String(chatId));
    form.set("message_id", String(messageId));
    form.set(
      "media",
      JSON.stringify({
        type,
        media: `attach://${media.filename}`,
        ...(opts.caption ? { caption: opts.caption } : {}),
        ...(opts.parseMode ? { parse_mode: opts.parseMode } : {}),
      }),
    );
    if (opts.replyMarkup) form.set("reply_markup", JSON.stringify(opts.replyMarkup));
    form.set(media.filename, this.toBlob(media), media.filename);
    return TelegramMessage.parse(await this.request("editMessageMedia", {}, { form }));
  }

  /** Delete an already-sent message (Tier 1 lifecycle). */
  async deleteMessage(chatId: string | number, messageId: number): Promise<boolean> {
    const result = await this.request("deleteMessage", { chat_id: chatId, message_id: messageId });
    return result === true;
  }

  // ── Tier 2 (§11.3): polls, albums, structured sends, forward/pin ──────────

  /** Send a poll (`sendPoll`). `options` is 2–10 labels. */
  async sendPoll(
    chatId: string | number,
    question: string,
    options: string[],
    opts: {
      isQuiz?: boolean;
      correctOptionId?: number;
      allowsMultipleAnswers?: boolean;
      openPeriod?: number;
      isAnonymous?: boolean;
      disableNotification?: boolean;
      protectContent?: boolean;
      replyParameters?: Record<string, unknown>;
      replyMarkup?: unknown;
    } = {},
  ): Promise<TelegramMessage> {
    const params: Record<string, unknown> = { chat_id: chatId, question, options };
    if (opts.isQuiz) params.type = "quiz";
    if (opts.correctOptionId !== undefined) params.correct_option_ids = [opts.correctOptionId];
    if (opts.allowsMultipleAnswers) params.allows_multiple_answers = true;
    if (opts.openPeriod !== undefined) params.open_period = opts.openPeriod;
    if (opts.isAnonymous !== undefined) params.is_anonymous = opts.isAnonymous;
    if (opts.disableNotification) params.disable_notification = true;
    if (opts.protectContent) params.protect_content = true;
    if (opts.replyParameters) params.reply_parameters = opts.replyParameters;
    if (opts.replyMarkup) params.reply_markup = opts.replyMarkup;
    return TelegramMessage.parse(await this.request("sendPoll", params));
  }

  /** Stop a running poll and return its final state (`stopPoll`). */
  async stopPoll(chatId: string | number, messageId: number, opts: { replyMarkup?: unknown } = {}): Promise<TelegramPoll> {
    const params: Record<string, unknown> = { chat_id: chatId, message_id: messageId };
    if (opts.replyMarkup) params.reply_markup = opts.replyMarkup;
    return TelegramPoll.parse(await this.request("stopPoll", params));
  }

  /**
   * Send 2–10 media items as ONE album (`sendMediaGroup`). Items are provider
   * `InputMedia.type`s (`photo`/`video`/`document`/`audio`) with either a
   * string reference (file_id / https URL, JSON body) or an upload (multipart
   * with `attach://f<i>` parts).
   */
  async sendMediaGroup(
    chatId: string | number,
    media: Array<{
      type?: "photo" | "video" | "document" | "audio";
      media: TelegramUploadInput;
      caption?: string;
      parseMode?: TelegramParseMode;
    }>,
    opts: {
      disableNotification?: boolean;
      protectContent?: boolean;
      replyParameters?: Record<string, unknown>;
    } = {},
  ): Promise<TelegramMessage[]> {
    const usesUploads = media.some((m) => typeof m.media !== "string");
    if (!usesUploads) {
      const params: Record<string, unknown> = {
        chat_id: chatId,
        media: media.map((m) => ({
          type: m.type ?? "photo",
          media: m.media as string,
          ...(m.caption ? { caption: m.caption } : {}),
          ...(m.parseMode ? { parse_mode: m.parseMode } : {}),
        })),
      };
      if (opts.disableNotification) params.disable_notification = true;
      if (opts.protectContent) params.protect_content = true;
      if (opts.replyParameters) params.reply_parameters = opts.replyParameters;
      return this.request<TelegramMessage[]>("sendMediaGroup", params);
    }
    const form = new FormData();
    form.set("chat_id", String(chatId));
    if (opts.disableNotification) form.set("disable_notification", "true");
    if (opts.protectContent) form.set("protect_content", "true");
    if (opts.replyParameters) form.set("reply_parameters", JSON.stringify(opts.replyParameters));
    form.set(
      "media",
      JSON.stringify(
        media.map((m, i) => ({
          type: m.type ?? "photo",
          media: typeof m.media === "string" ? m.media : `attach://f${i}`,
          ...(m.caption ? { caption: m.caption } : {}),
          ...(m.parseMode ? { parse_mode: m.parseMode } : {}),
        })),
      ),
    );
    media.forEach((m, i) => {
      if (typeof m.media !== "string") form.set(`f${i}`, this.toBlob(m.media), m.media.filename);
    });
    return this.request<TelegramMessage[]>("sendMediaGroup", {}, { form });
  }

  /** Share a contact card (`sendContact`). */
  async sendContact(
    chatId: string | number,
    phoneNumber: string,
    firstName: string,
    opts: {
      lastName?: string;
      vcard?: string;
      disableNotification?: boolean;
      protectContent?: boolean;
      replyParameters?: Record<string, unknown>;
      replyMarkup?: unknown;
    } = {},
  ): Promise<TelegramMessage> {
    const params: Record<string, unknown> = { chat_id: chatId, phone_number: phoneNumber, first_name: firstName };
    if (opts.lastName) params.last_name = opts.lastName;
    if (opts.vcard) params.vcard = opts.vcard;
    if (opts.disableNotification) params.disable_notification = true;
    if (opts.protectContent) params.protect_content = true;
    if (opts.replyParameters) params.reply_parameters = opts.replyParameters;
    if (opts.replyMarkup) params.reply_markup = opts.replyMarkup;
    return TelegramMessage.parse(await this.request("sendContact", params));
  }

  /** Drop a geo point (`sendLocation`). */
  async sendLocation(
    chatId: string | number,
    latitude: number,
    longitude: number,
    opts: {
      horizontalAccuracy?: number;
      livePeriod?: number;
      heading?: number;
      disableNotification?: boolean;
      protectContent?: boolean;
      replyParameters?: Record<string, unknown>;
      replyMarkup?: unknown;
    } = {},
  ): Promise<TelegramMessage> {
    const params: Record<string, unknown> = { chat_id: chatId, latitude, longitude };
    if (opts.horizontalAccuracy !== undefined) params.horizontal_accuracy = opts.horizontalAccuracy;
    if (opts.livePeriod !== undefined) params.live_period = opts.livePeriod;
    if (opts.heading !== undefined) params.heading = opts.heading;
    if (opts.disableNotification) params.disable_notification = true;
    if (opts.protectContent) params.protect_content = true;
    if (opts.replyParameters) params.reply_parameters = opts.replyParameters;
    if (opts.replyMarkup) params.reply_markup = opts.replyMarkup;
    return TelegramMessage.parse(await this.request("sendLocation", params));
  }

  /** Share a place (`sendVenue`). */
  async sendVenue(
    chatId: string | number,
    latitude: number,
    longitude: number,
    title: string,
    address: string,
    opts: {
      foursquareId?: string;
      googlePlaceId?: string;
      disableNotification?: boolean;
      protectContent?: boolean;
      replyParameters?: Record<string, unknown>;
      replyMarkup?: unknown;
    } = {},
  ): Promise<TelegramMessage> {
    const params: Record<string, unknown> = { chat_id: chatId, latitude, longitude, title, address };
    if (opts.foursquareId) params.foursquare_id = opts.foursquareId;
    if (opts.googlePlaceId) params.google_place_id = opts.googlePlaceId;
    if (opts.disableNotification) params.disable_notification = true;
    if (opts.protectContent) params.protect_content = true;
    if (opts.replyParameters) params.reply_parameters = opts.replyParameters;
    if (opts.replyMarkup) params.reply_markup = opts.replyMarkup;
    return TelegramMessage.parse(await this.request("sendVenue", params));
  }

  /** Forward a message onward (`forwardMessage`) — handoff/notify paths (§11.6). */
  async forwardMessage(
    chatId: string | number,
    fromChatId: string | number,
    messageId: number,
    opts: { disableNotification?: boolean; protectContent?: boolean } = {},
  ): Promise<TelegramMessage> {
    const params: Record<string, unknown> = { chat_id: chatId, from_chat_id: fromChatId, message_id: messageId };
    if (opts.disableNotification) params.disable_notification = true;
    if (opts.protectContent) params.protect_content = true;
    return TelegramMessage.parse(await this.request("forwardMessage", params));
  }

  /** Copy (not forward) a message onward (`copyMessage`) — no "Forwarded" label. */
  async copyMessage(
    chatId: string | number,
    fromChatId: string | number,
    messageId: number,
    opts: { disableNotification?: boolean; protectContent?: boolean; replyParameters?: Record<string, unknown> } = {},
  ): Promise<{ message_id: number }> {
    const params: Record<string, unknown> = { chat_id: chatId, from_chat_id: fromChatId, message_id: messageId };
    if (opts.disableNotification) params.disable_notification = true;
    if (opts.protectContent) params.protect_content = true;
    if (opts.replyParameters) params.reply_parameters = opts.replyParameters;
    // copyMessage returns a bare MessageId number (not a Message object).
    const result = await this.request<unknown>("copyMessage", params);
    const id =
      typeof result === "object" && result !== null
        ? Number((result as Record<string, unknown>).message_id)
        : Number(result);
    return { message_id: id };
  }

  /** Pin a message in the chat (`pinChatMessage`). */
  async pinChatMessage(chatId: string | number, messageId: number, opts: { disableNotification?: boolean } = {}): Promise<boolean> {
    const params: Record<string, unknown> = { chat_id: chatId, message_id: messageId };
    if (opts.disableNotification) params.disable_notification = true;
    const result = await this.request("pinChatMessage", params);
    return result === true;
  }

  /** Unpin a message (or with no id, the last pinned one) — `unpinChatMessage`. */
  async unpinChatMessage(chatId: string | number, opts: { messageId?: number } = {}): Promise<boolean> {
    const params: Record<string, unknown> = { chat_id: chatId };
    if (opts.messageId !== undefined) params.message_id = opts.messageId;
    const result = await this.request("unpinChatMessage", params);
    return result === true;
  }

  /**
   * Receive/store helpers are typed here for the connector worker even though they
   * are consumed by the webhook route elsewhere — `TelegramUpdate.parse` reuses
   * the same schema as the webhook body check.
   */
  parseUpdate(body: string): TelegramUpdate | null {
    try {
      return TelegramUpdate.parse(JSON.parse(body));
    } catch {
      return null;
    }
  }
}