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
  TelegramUpdate,
  TelegramWebhookInfo,
  TelegramUser,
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