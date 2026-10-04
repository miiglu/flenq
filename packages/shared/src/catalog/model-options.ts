import { AiProvider, Channel } from "../enums";
import { InboundEvent } from "../message/message";

/** One entry in a `loadOptionsMethod`-driven picker: a display name and the
 *  value stored in config (the value is what flows into the graph/executor).
 *  This registry is the SINGLE source of truth for option-typed block
 *  properties, used by both the editor pickers and the builder engine's
 *  set_prop validation + canvas hints — so the voice agent can never invent a
 *  picker value the UI won't show (the old "says updated, field didn't
 *  change" failure). */
export type ResolvedOption = { name: string; value: string };
export type ResolvedOptions = ResolvedOption[];

/** Text model ids per provider (block `ai` / `agent`, property `model`). */
export const MODELS: Record<string, ResolvedOptions> = {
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

/** Image-UNDERSTANDING models only (the `vision` block's dropdown). Kept apart
 *  from MODELS so vision-only models never leak into text AI picks. */
export const IMAGE_MODELS: Record<string, ResolvedOptions> = {
  [AiProvider.WorkersAi]: [
    { name: "gemma-4-26b-a4b-it — multimodal", value: "@cf/google/gemma-4-26b-a4b-it" },
    { name: "llama-3.2-11b-vision-instruct", value: "@cf/meta/llama-3.2-11b-vision-instruct" },
  ],
  [AiProvider.Claude]: MODELS[AiProvider.Claude],
  [AiProvider.OpenAi]: MODELS[AiProvider.OpenAi],
  [AiProvider.Gemini]: MODELS[AiProvider.Gemini],
};

/** Image-GENERATION models only (the `image_gen` block's dropdown). BYOK
 *  values carry the provider prefix (`openai/…`, `gemini/…`); Platform models
 *  are Workers AI `@cf/` ids. Claude/Replicate have no generation path. */
export const IMAGE_GEN_MODELS: Record<string, ResolvedOptions> = {
  [AiProvider.WorkersAi]: [
    { name: "FLUX.1 Schnell — fast (2K)", value: "@cf/black-forest-labs/flux-1-schnell" },
    { name: "FLUX.2 dev — max quality, edit + multi-ref", value: "@cf/black-forest-labs/flux-2-dev" },
    { name: "FLUX.2 Klein 9B — fast details", value: "@cf/black-forest-labs/flux-2-klein-9b" },
    { name: "FLUX.2 Klein 4B — quick", value: "@cf/black-forest-labs/flux-2-klein-4b" },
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

/** Providers that expose image generation (Claude/Replicate have none). */
export const IMAGE_GEN_PROVIDERS: ResolvedOptions = [
  { name: "Platform", value: AiProvider.WorkersAi },
  { name: "OpenAI", value: AiProvider.OpenAi },
  { name: "Google Gemini", value: AiProvider.Gemini },
];

/** Every image-generation wiring in one flat list (agent's default image
 *  model picker). Order: Platform, OpenAI, Google Gemini. */
export const IMAGE_GEN_MODELS_ALL: ResolvedOptions = ([] as ResolvedOptions).concat(
  IMAGE_GEN_MODELS[AiProvider.WorkersAi] ?? [],
  IMAGE_GEN_MODELS[AiProvider.OpenAi] ?? [],
  IMAGE_GEN_MODELS[AiProvider.Gemini] ?? [],
);

/** The `vision` block's standalone model picker. */
export const VISION_MODELS: ResolvedOptions = [
  { name: "Automatic (llama-3.2-11b-vision)", value: "" },
  { name: "llama-3.2-11b-vision-instruct", value: "@cf/meta/llama-3.2-11b-vision-instruct" },
  { name: "No vision — ignore images (text only)", value: "none" },
];

/** Agent-only superset — vision is standalone from the main provider, so every
 *  wiring shows here (Platform auto-swap, a pinned platform model, BYOK models
 *  with their own key, or disabled). */
export const VISION_MODELS_ALL: ResolvedOptions = [
  { name: "Automatic (llama-3.2-11b-vision)", value: "" },
  { name: "llama-3.2-11b-vision-instruct — Platform", value: "@cf/meta/llama-3.2-11b-vision-instruct" },
  { name: "OpenAI gpt-5.5 — needs OpenAI key", value: "openai/gpt-5.5" },
  { name: "Google Gemini 3.6 Flash — needs Gemini key", value: "gemini/gemini-3.6-flash" },
  { name: "Anthropic Claude Haiku 4.5 — needs Claude key", value: "claude/claude-haiku-4-5" },
  { name: "No vision — ignore images (text only)", value: "none" },
];

/** AI providers shown to the model/user by friendly name. Platform is the
 *  zero-key default; the rest are bring-your-own-key. */
export const AI_PROVIDERS: ResolvedOptions = [
  { name: "Platform", value: AiProvider.WorkersAi },
  { name: "Anthropic Claude", value: AiProvider.Claude },
  { name: "OpenAI", value: AiProvider.OpenAi },
  { name: "Google Gemini", value: AiProvider.Gemini },
  { name: "Replicate", value: AiProvider.Replicate },
];

export const CHANNELS: ResolvedOptions = [
  { name: "Web chat", value: Channel.WebChat },
  { name: "WhatsApp", value: Channel.WhatsApp },
  { name: "Gmail", value: Channel.Gmail },
  { name: "Email", value: Channel.Email },
  { name: "Telegram", value: Channel.Telegram },
  { name: "SMS", value: Channel.Sms },
];

/**
 * Event kinds a Wait / Listen block can gate on — "Any event" plus every
 * `InboundEvent.type`, derived from the shared schema so the picker can never
 * drift from what the queue delivers.
 */
export const LISTEN_EVENT_KINDS: ResolvedOptions = [
  { name: "Any event", value: "any" },
  ...InboundEvent.shape.type.options.map((t) => ({
    name:
      t === "message"
        ? "Chat message"
        : t === "webhook"
          ? "Webhook / trigger"
          : t === "cron"
            ? "Schedule (cron)"
            : t === "approval"
              ? "Approval"
              : t === "callback_query"
                ? "Button tap (callback)"
                : t === "poll_answer"
                  ? "Poll answer"
                  : "Data change",
    value: t,
  })),
];

/** Channels a Wait / Listen block can gate on — "Any channel" + every platform channel. */
export const CHANNELS_WITH_ANY: ResolvedOptions = [{ name: "Any channel", value: "any" }, ...CHANNELS];

/** BYOD database connections. Real connections are user-defined (resolved from
 *  the account at runtime); these are the curated defaults the editor/builder
 *  can reference today. */
export const CONNECTIONS: ResolvedOptions = [
  { name: "Platform (managed store)", value: "platform" },
  { name: "Postgres (BYOD)", value: "postgres" },
  { name: "MySQL (BYOD)", value: "mysql" },
  { name: "Supabase (BYOD)", value: "supabase" },
];

export const TIMEZONES: ResolvedOptions = [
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

/** Resolve a `loadOptionsMethod` against the registry. Model/providers lists
 *  keyed by the block's current provider config; everything else is static. */
export function resolveLoadedOptions(method: string | undefined, config?: Record<string, unknown>): ResolvedOptions {
  switch (method) {
    case "aiProviders":
      return AI_PROVIDERS;
    case "channels":
      return CHANNELS;
    case "channelsWithAny":
      return CHANNELS_WITH_ANY;
    case "eventKinds":
      return LISTEN_EVENT_KINDS;
    case "connections":
      return CONNECTIONS;
    case "timezones":
      return TIMEZONES;
    case "aiModels":
      return MODELS[(config?.provider as string) ?? AiProvider.WorkersAi] ?? [];
    case "imageModels":
      return IMAGE_MODELS[(config?.provider as string) ?? AiProvider.WorkersAi] ?? [];
    case "imageGenModels":
      return IMAGE_GEN_MODELS[(config?.provider as string) ?? AiProvider.WorkersAi] ?? [];
    case "imageGenProviders":
      return IMAGE_GEN_PROVIDERS;
    case "imageGenModelsAll":
      return IMAGE_GEN_MODELS_ALL;
    case "visionModels":
      return VISION_MODELS;
    case "visionModelsAll":
      return VISION_MODELS_ALL;
    default:
      return [];
  }
}