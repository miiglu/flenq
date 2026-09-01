import { AiProvider, Channel } from "@flenq/shared";

/**
 * Resolves `loadOptionsMethod`-driven option lists for the editor.
 * These are static/curated in the client; a server-backed resolver
 * (e.g. fetch live model lists) can be swapped in later.
 */
export type ResolvedOptions = Array<{ name: string; value: string }>;

const MODELS: Record<string, ResolvedOptions> = {
  [AiProvider.WorkersAi]: [
    { name: "@cf/meta/llama-3.2-3b-instruct", value: "@cf/meta/llama-3.2-3b-instruct" },
    { name: "@cf/meta/llama-3.2-1b-instruct", value: "@cf/meta/llama-3.2-1b-instruct" },
    { name: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", value: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" },
    { name: "@cf/google/gemma-4-26b-a4b-it", value: "@cf/google/gemma-4-26b-a4b-it" },
    { name: "@cf/mistral/mistral-small-3.1-24b-instruct", value: "@cf/mistral/mistral-small-3.1-24b-instruct" },
    { name: "@cf/qwen/qwen3-30b-a3b-fp8", value: "@cf/qwen/qwen3-30b-a3b-fp8" },
    { name: "@cf/deepseek/deepseek-r1-distill-qwen-32b", value: "@cf/deepseek/deepseek-r1-distill-qwen-32b" },
    { name: "@cf/openai/gpt-oss-20b", value: "@cf/openai/gpt-oss-20b" },
  ],
  [AiProvider.Claude]: [
    { name: "claude-sonnet-4-5", value: "claude-sonnet-4-5" },
    { name: "claude-opus-4-1", value: "claude-opus-4-1" },
    { name: "claude-haiku-4-5", value: "claude-haiku-4-5" },
  ],
  [AiProvider.OpenAi]: [
    { name: "gpt-4o", value: "gpt-4o" },
    { name: "gpt-4o-mini", value: "gpt-4o-mini" },
    { name: "gpt-4-turbo", value: "gpt-4-turbo" },
  ],
  [AiProvider.Gemini]: [
    { name: "gemini-2.0-flash", value: "gemini-2.0-flash" },
    { name: "gemini-2.0-pro", value: "gemini-2.0-pro" },
  ],
  [AiProvider.Replicate]: [
    { name: "meta/meta-llama-3-70b", value: "meta/meta-llama-3-70b" },
    { name: "stability-ai/sdxl", value: "stability-ai/sdxl" },
  ],
};

const PROVIDERS: ResolvedOptions = Object.values(AiProvider).map((v) => ({
  name: prettyProvider(v),
  value: v,
}));

function prettyProvider(v: string): string {
  const map: Record<string, string> = {
    [AiProvider.WorkersAi]: "Workers AI",
    [AiProvider.Claude]: "Anthropic Claude",
    [AiProvider.OpenAi]: "OpenAI",
    [AiProvider.Gemini]: "Google Gemini",
    [AiProvider.Replicate]: "Replicate",
  };
  return map[v] ?? v;
}

const CHANNELS: ResolvedOptions = Object.values(Channel).map((v) => ({
  name: prettyChannel(v),
  value: v,
}));

function prettyChannel(v: string): string {
  const map: Record<string, string> = {
    [Channel.WebChat]: "Web chat",
    [Channel.WhatsApp]: "WhatsApp",
    [Channel.Gmail]: "Gmail",
    [Channel.Email]: "Email",
    [Channel.Telegram]: "Telegram",
    [Channel.Sms]: "SMS",
  };
  return map[v] ?? v;
}

const TIMEZONES: ResolvedOptions = [
  { name: "UTC", value: "UTC" },
  { name: "Africa/Lagos (WAT)", value: "Africa/Lagos" },
  { name: "Africa/Cairo (EET)", value: "Africa/Cairo" },
  { name: "Africa/Johannesburg (SAST)", value: "Africa/Johannesburg" },
  { name: "Africa/Nairobi (EAT)", value: "Africa/Nairobi" },
  { name: "Africa/Casablanca (WEST)", value: "Africa/Casablanca" },
  { name: "America/New_York (Eastern)", value: "America/New_York" },
  { name: "America/Chicago (Central)", value: "America/Chicago" },
  { name: "America/Denver (Mountain)", value: "America/Denver" },
  { name: "America/Los_Angeles (Pacific)", value: "America/Los_Angeles" },
  { name: "Europe/London", value: "Europe/London" },
  { name: "Europe/Berlin", value: "Europe/Berlin" },
  { name: "Europe/Paris", value: "Europe/Paris" },
  { name: "Asia/Tokyo", value: "Asia/Tokyo" },
  { name: "Asia/Dubai", value: "Asia/Dubai" },
  { name: "Asia/Shanghai", value: "Asia/Shanghai" },
  { name: "Australia/Sydney", value: "Australia/Sydney" },
  { name: "Pacific/Auckland", value: "Pacific/Auckland" },
];

export function resolveOptions(method: string | undefined, config: Record<string, unknown> | undefined): ResolvedOptions {
  switch (method) {
    case "aiProviders":
      return PROVIDERS;
    case "channels":
      return CHANNELS;
    case "connections":
      return CONNECTIONS;
    case "timezones":
      return TIMEZONES;
    case "aiModels": {
      const provider = (config?.provider as string) ?? AiProvider.WorkersAi;
      return MODELS[provider] ?? [];
    }
    default:
      return [];
  }
}

/**
 * BYOD database connections. Real connections are user-defined (resolved from
 * the account at runtime); these are curated defaults so the editor is usable
 * before the connection API is wired.
 */
export const CONNECTIONS: ResolvedOptions = [
  { name: "Platform (managed store)", value: "platform" },
  { name: "Postgres (BYOD)", value: "postgres" },
  { name: "MySQL (BYOD)", value: "mysql" },
  { name: "Supabase (BYOD)", value: "supabase" },
];
