import { AiProvider, Channel } from "@flenq/shared";

/**
 * Resolves `loadOptionsMethod`-driven option lists for the editor.
 * These are static/curated in the client; a server-backed resolver
 * (e.g. fetch live model lists) can be swapped in later.
 */
export type ResolvedOptions = Array<{ name: string; value: string }>;

const MODELS: Record<string, ResolvedOptions> = {
  [AiProvider.WorkersAi]: [
    { name: "@cf/meta/llama-3.2-1b-instruct", value: "@cf/meta/llama-3.2-1b-instruct" },
    { name: "@cf/meta/llama-3.2-3b-instruct", value: "@cf/meta/llama-3.2-3b-instruct" },
    { name: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", value: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" },
    { name: "@cf/google/gemma-4-26b-a4b-it", value: "@cf/google/gemma-4-26b-a4b-it" },
    { name: "@cf/mistralai/mistral-small-3.1-24b-instruct", value: "@cf/mistralai/mistral-small-3.1-24b-instruct" },
    { name: "@cf/qwen/qwen3-30b-a3b-fp8", value: "@cf/qwen/qwen3-30b-a3b-fp8" },
    { name: "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b", value: "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b" },
    { name: "@cf/openai/gpt-oss-20b", value: "@cf/openai/gpt-oss-20b" },
    { name: "@cf/openai/gpt-oss-120b", value: "@cf/openai/gpt-oss-120b" },
  ],
  [AiProvider.Claude]: [
    { name: "claude-haiku-4-5", value: "claude-haiku-4-5" },
    { name: "claude-sonnet-5", value: "claude-sonnet-5" },
    { name: "claude-opus-5", value: "claude-opus-5" },
    { name: "claude-fable-5-1", value: "claude-fable-5-1" },
  ],
  [AiProvider.OpenAi]: [
    { name: "gpt-5.4-mini", value: "gpt-5.4-mini" },
    { name: "gpt-5.5", value: "gpt-5.5" },
    { name: "gpt-5.5-pro", value: "gpt-5.5-pro" },
    { name: "gpt-5.6-luna", value: "gpt-5.6-luna" },
    { name: "gpt-5.6-terra", value: "gpt-5.6-terra" },
    { name: "gpt-5.6-sol", value: "gpt-5.6-sol" },
  ],
  [AiProvider.Gemini]: [
    { name: "gemini-2.5-flash", value: "gemini-2.5-flash" },
    { name: "gemini-2.5-pro", value: "gemini-2.5-pro" },
    { name: "gemini-3.6-flash", value: "gemini-3.6-flash" },
    { name: "gemini-3.7-flash", value: "gemini-3.7-flash" },
    { name: "gemini-3.1-pro-preview", value: "gemini-3.1-pro-preview" },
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
    [AiProvider.WorkersAi]: "Platform",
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
