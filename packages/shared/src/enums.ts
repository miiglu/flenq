/** Channel kinds (spec §9.9). Web chat is the default in-house channel. */
export const Channel = {
  WebChat: "web-chat",
  WhatsApp: "whatsapp",
  Gmail: "gmail",
  Email: "email",
  Telegram: "telegram",
  Sms: "sms",
} as const;
export type Channel = (typeof Channel)[keyof typeof Channel];

/** Connector/BYOK key names used across connectors. */
export const ConnectionKey = {
  WebChat: "flenq.chat", // Flenq-owned, no external key
  WhatsApp: "meta.cloudapi",
  Gmail: "google.oauth2",
  EmailSmtp: "smtp",
  EmailApi: "email.api",
  Browser: "cloudflare.browser_run",
  AiWorkers: "cloudflare.workers_ai",
} as const;
export type ConnectionKey = (typeof ConnectionKey)[keyof typeof ConnectionKey];

/**
 * AI provider ids (spec §9.8 / §5.6). Provider + model is a schema-driven option
 * per block/instance, NOT hardcoded to one vendor.
 */
export const AiProvider = {
  WorkersAi: "workers-ai",
  Claude: "claude",
  OpenAi: "openai",
  Gemini: "gemini",
  Replicate: "replicate",
} as const;
export type AiProvider = (typeof AiProvider)[keyof typeof AiProvider];

/** Default target is Workers AI (Flenq's own runtime, no external key). */
export const DEFAULT_AI_PROVIDER: AiProvider = AiProvider.WorkersAi;

export const CATALOG_GROUP = {
  Triggers: "triggers",
  Logic: "logic",
  Ai: "ai",
  Data: "data",
  Chat: "chat",
  Channel: "channel",
  Browser: "browser",
  Integrations: "integrations",
} as const;
export type CatalogGroup = (typeof CATALOG_GROUP)[keyof typeof CATALOG_GROUP];
