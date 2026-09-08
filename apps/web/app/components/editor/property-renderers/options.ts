import { AiProvider, Channel } from "@flenq/shared";

/**
 * Resolves `loadOptionsMethod`-driven option lists for the editor.
 * These are static/curated in the client; a server-backed resolver
 * (e.g. fetch live model lists) can be swapped in later.
 */
export type ResolvedOptions = Array<{ name: string; value: string }>;

const MODELS: Record<string, ResolvedOptions> = {
  [AiProvider.WorkersAi]: [
    { name: "llama-3.2-1b-instruct", value: "@cf/meta/llama-3.2-1b-instruct" },
    { name: "llama-3.2-3b-instruct", value: "@cf/meta/llama-3.2-3b-instruct" },
    { name: "llama-3.3-70b-instruct-fp8-fast", value: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" },
    { name: "gemma-4-26b-a4b-it", value: "@cf/google/gemma-4-26b-a4b-it" },
    { name: "mistral-small-3.1-24b-instruct", value: "@cf/mistralai/mistral-small-3.1-24b-instruct" },
    { name: "qwen3-30b-a3b-fp8", value: "@cf/qwen/qwen3-30b-a3b-fp8" },
    { name: "deepseek-r1-distill-qwen-32b", value: "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b" },
    { name: "gpt-oss-20b", value: "@cf/openai/gpt-oss-20b" },
    { name: "gpt-oss-120b", value: "@cf/openai/gpt-oss-120b" },
    { name: "kimi-k2.6", value: "@cf/moonshotai/kimi-k2.6" },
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

// Image-UNDERSTANDING models only — the `vision` block's dropdown. Kept apart
// from MODELS so vision-only models never leak into the text AI picks. The
// Workers AI entries are the platform's multimodal models (gemma-4, llama-3.2);
// OpenAI/Claude/Gemini entries are (the adAdapter feeds them image content
// blocks directly).
const IMAGE_MODELS: Record<string, ResolvedOptions> = {
  [AiProvider.WorkersAi]: [
    { name: "gemma-4-26b-a4b-it — multimodal", value: "@cf/google/gemma-4-26b-a4b-it" },
    { name: "llama-3.2-11b-vision-instruct", value: "@cf/meta/llama-3.2-11b-vision-instruct" },
  ],
  [AiProvider.Claude]: MODELS[AiProvider.Claude],
  [AiProvider.OpenAi]: MODELS[AiProvider.OpenAi],
  [AiProvider.Gemini]: MODELS[AiProvider.Gemini],
};

// Image-GENERATION models only — the `image_gen` block's dropdown. Same rule
// as IMAGE_MODELS: generation models never mix into text/vision picks (and the
// two are mutually exclusive by API shape). BYOK values carry the provider
// prefix so the BYOK adapter can route them (`openai/…`, `gemini/…`);
// Platform models are Workers AI `@cf/` ids. Claude has no image-generation
// API and Replicate isn't wired, so neither appears here.
// (Models verified against provider catalogs as of Sep 2026.)
const IMAGE_GEN_MODELS: Record<string, ResolvedOptions> = {
  [AiProvider.WorkersAi]: [
    { name: "FLUX.1 Schnell — fast (2K)", value: "@cf/black-forest-labs/flux-1-schnell" },
    { name: "FLUX.2 Klein 4B — fast details", value: "@cf/black-forest-labs/flux-2-klein-4b" },
    { name: "FLUX.2 Klein 9B — max quality", value: "@cf/black-forest-labs/flux-2-klein-9b" },
    { name: "SDXL Lightning — quick stylized", value: "@cf/bytedance/stable-diffusion-xl-lightning" },
  ],
  [AiProvider.OpenAi]: [
    { name: "gpt-image-2 (flagship)", value: "openai/gpt-image-2" },
    { name: "gpt-image-1.5 (balanced)", value: "openai/gpt-image-1.5" },
    { name: "gpt-image-1-mini (cheap)", value: "openai/gpt-image-1-mini" },
  ],
  [AiProvider.Gemini]: [
    { name: "Nano Banana 2 (gemini-3.1-flash-image)", value: "gemini/gemini-3.1-flash-image" },
    { name: "Nano Banana 2 Lite — fast/cheap", value: "gemini/gemini-3.1-flash-lite-image" },
    { name: "Nano Banana Pro (gemini-3-pro-image)", value: "gemini/gemini-3-pro-image" },
    { name: "Nano Banana (gemini-2.5-flash-image, legacy)", value: "gemini/gemini-2.5-flash-image" },
  ],
};

// Only providers that actually expose image generation appear in the
// image_gen block's provider picker (Claude and Replicate have no wired
// generation path). BYOK OpenAI/Gemini models need an API key in Vault.
const IMAGE_GEN_PROVIDERS: ResolvedOptions = [
  { name: "Platform", value: AiProvider.WorkersAi },
  { name: "OpenAI", value: AiProvider.OpenAi },
  { name: "Google Gemini", value: AiProvider.Gemini },
];

/** Every image-generation wiring in one flat list (for the agent's default
 *  image model picker). Order: Platform, OpenAI, Google Gemini. */
const ImageGenModelsAll: ResolvedOptions = ([] as ResolvedOptions).concat(
  IMAGE_GEN_MODELS[AiProvider.WorkersAi] ?? [],
  IMAGE_GEN_MODELS[AiProvider.OpenAi] ?? [],
  IMAGE_GEN_MODELS[AiProvider.Gemini] ?? [],
);

const VISION_MODELS: ResolvedOptions = [
  { name: "Automatic (llama-3.2-11b-vision)", value: "" },
  { name: "llama-3.2-11b-vision-instruct", value: "@cf/meta/llama-3.2-11b-vision-instruct" },
  { name: "No vision — ignore images (text only)", value: "none" },
];

/** Agent-only superset — vision is standalone from the main provider, so every
 *  wiring shows here (Platform auto-swap, a pinned platform model, BYOK models
 *  with their own key, or disabled). */
const VISION_MODELS_ALL: ResolvedOptions = [
  { name: "Automatic (llama-3.2-11b-vision)", value: "" },
  { name: "llama-3.2-11b-vision-instruct — Platform", value: "@cf/meta/llama-3.2-11b-vision-instruct" },
  { name: "OpenAI gpt-5.5 — needs OpenAI key", value: "openai/gpt-5.5" },
  { name: "Google Gemini 3.6 Flash — needs Gemini key", value: "gemini/gemini-3.6-flash" },
  { name: "Anthropic Claude Haiku 4.5 — needs Claude key", value: "claude/claude-haiku-4-5" },
  { name: "No vision — ignore images (text only)", value: "none" },
];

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
    case "visionModels":
      return VISION_MODELS;
    // Agent's standalone vision default: all wired providers in one list. BYOK
    // values carry their provider prefix (`openai/…`, `gemini/…`, `claude/…`)
    // so the adapter routes the image turn to that provider with the right key.
    case "visionModelsAll":
      return VISION_MODELS_ALL;
    case "imageModels": {
      const provider = (config?.provider as string) ?? AiProvider.WorkersAi;
      return IMAGE_MODELS[provider] ?? [];
    }
    case "imageGenModels": {
      const provider = (config?.provider as string) ?? AiProvider.WorkersAi;
      return IMAGE_GEN_MODELS[provider] ?? [];
    }
    // Agent's image-gen default: every wiring in one list (Platform, OpenAI,
    // Gemini). Unlike the image_gen block there's no dedicated image provider
    // field — the pick stands alone from the agent's main provider (the model
    // id itself carries its namespace, e.g. `openai/…`, `gemini/…`, `@cf/…`).
    case "imageGenModelsAll":
      return ImageGenModelsAll;
    case "imageGenProviders":
      return IMAGE_GEN_PROVIDERS;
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
