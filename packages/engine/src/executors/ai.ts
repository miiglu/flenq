import type { Executor, ExecutorInput } from "../types";
import { runExecutor, field } from "./util";

/**
 * Single source of truth for per-model token limits: `context` (in-context
 * window — input + output must fit) and `maxOutput` (the provider's schema
 * ceiling for `max_tokens`; may equal the full context window, e.g. the 70b and
 * mistral entries).
 *
 * ⚠️ A catalog `maxOutput` equal to the context window is NEVER usable with a
 * non-empty prompt — the enforcer requires `input + output ≤ context`. Sending
 * `max_tokens = context` (as the old static `MODEL_MAX_OUTPUTS` did) leaves a
 * 0-token input budget and every call fails with AiError 8007. The request-time
 * budget (`budgetMaxTokens`) is what makes these ceilings safe: it clamps output
 * to `context − input − reserve` at the call boundary.
 *
 * Values verified against the Cloudflare Workers AI catalog and models.dev
 * registry (2026-09-05). Docs are NOT trusted here: e.g. the gemma docs claimed
 * a 256K window but the API enforces 131,072 (cloudflare-docs#29731) — that is
 * why the manifest is verified data plus a runtime self-correction from the
 * enforcer's own 8007 error (see `parseContextOverflow`), never a doc copy.
 */
export interface ModelMetrics {
  context: number;
  maxOutput: number;
}

export const MODEL_METRICS: Record<string, ModelMetrics> = {
  // Workers AI (Cloudflare catalog). maxOutput = the catalog output ceiling.
  "@cf/meta/llama-3.2-1b-instruct": { context: 60_000, maxOutput: 4_096 },
  "@cf/meta/llama-3.2-3b-instruct": { context: 80_000, maxOutput: 4_096 },
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast": { context: 24_000, maxOutput: 24_000 },
  "@cf/google/gemma-4-26b-a4b-it": { context: 131_072, maxOutput: 16_384 }, // enforced 131072, not the docs' 262144
  "@cf/mistralai/mistral-small-3.1-24b-instruct": { context: 128_000, maxOutput: 128_000 },
  "@cf/qwen/qwen3-30b-a3b-fp8": { context: 32_768, maxOutput: 8_192 },
  // Reasoning models spend part of the output budget on chain-of-thought, so
  // give them headroom or the visible answer gets truncated mid-sentence.
  "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b": { context: 80_000, maxOutput: 64_000 },
  "@cf/openai/gpt-oss-20b": { context: 128_000, maxOutput: 16_384 },
  "@cf/openai/gpt-oss-120b": { context: 128_000, maxOutput: 16_384 },
  "@cf/moonshotai/kimi-k2.6": { context: 262_144, maxOutput: 16_384 },
  // Vision models (see `visionModelFor`). 8K window, 2K output ceiling.
  "@cf/meta/llama-3.2-11b-vision-instruct": { context: 8_000, maxOutput: 2_048 },
  // Anthropic Claude (current lineup per platform.claude.com)
  "claude-haiku-4-5": { context: 200_000, maxOutput: 8_192 },
  "claude-haiku-4-5-20251001": { context: 200_000, maxOutput: 8_192 },
  "claude-sonnet-5": { context: 1_000_000, maxOutput: 64_000 },
  "claude-opus-5": { context: 1_000_000, maxOutput: 64_000 },
  "claude-fable-5-1": { context: 1_000_000, maxOutput: 64_000 },
  // OpenAI (current lineup per developers.openai.com)
  "gpt-5.6-sol": { context: 1_050_000, maxOutput: 64_000 },
  "gpt-5.6-terra": { context: 1_050_000, maxOutput: 64_000 },
  "gpt-5.6-luna": { context: 1_050_000, maxOutput: 64_000 },
  "gpt-5.5": { context: 1_000_000, maxOutput: 64_000 },
  "gpt-5.5-pro": { context: 1_050_000, maxOutput: 64_000 },
  "gpt-5.4-mini": { context: 400_000, maxOutput: 32_768 },
  // Google Gemini (current lineup per ai.google.dev)
  "gemini-2.5-flash": { context: 1_000_000, maxOutput: 8_192 },
  "gemini-2.5-pro": { context: 1_000_000, maxOutput: 8_192 },
  "gemini-3.7-flash": { context: 1_000_000, maxOutput: 8_192 },
  "gemini-3.6-flash": { context: 1_000_000, maxOutput: 8_192 },
  "gemini-3.1-pro-preview": { context: 1_000_000, maxOutput: 8_192 },
};

/** Derived in-context window table (kept for backward-compatible exports). */
export const MODEL_CONTEXT_WINDOWS: Record<string, number> = Object.fromEntries(
  Object.entries(MODEL_METRICS).map(([m, v]) => [m, v.context]),
);

/** Derived output-ceiling table (kept for backward-compatible exports). */
export const MODEL_MAX_OUTPUTS: Record<string, number> = Object.fromEntries(
  Object.entries(MODEL_METRICS).map(([m, v]) => [m, v.maxOutput]),
);

const DEFAULT_METRICS: ModelMetrics = { context: 128_000, maxOutput: 4_096 };
/** Rules-of-thumb headroom so the model can still emit its output + system/tool text. */
/**
 * Headroom kept for protocol overhead and estimate drift when bounding the
 * output cap. Must be generous: our char-based input estimate routinely
 * undercounts protocol-heavy prompts (`<<system>>` markers, JSON tool schemas,
 * quoting), and any overshoot is a hard provider 5021/8007. The provider
 * self-correction (runWithBudget) guarantees a correct request on retry; this
 * reserve is what makes the FIRST attempt pass for typical prompts.
 */
export const OUTPUT_RESERVE_TOKENS = 4_096;

/** Safe output-cap default when a model isn't in the table. */
export const DEFAULT_MAX_OUTPUT_TOKENS = DEFAULT_METRICS.maxOutput;

/** Resolve a model's metric set; falls back to a safe default. */
export function modelMetricsFor(model: string | undefined): ModelMetrics {
  if (!model) return DEFAULT_METRICS;
  return MODEL_METRICS[model] ?? DEFAULT_METRICS;
}

/** Resolve a model's maximum output tokens; falls back to a safe default. */
export function maxOutputTokensFor(model: string | undefined): number {
  return modelMetricsFor(model).maxOutput;
}

/**
 * Compose the effective output cap: a per-node override (0/absent = none) is
 * clamped by the model's own maximum, so the model default always wins.
 */
export function resolveMaxOutputTokens(
  model: string | undefined,
  nodeOverride: number | undefined,
): number {
  const modelMax = maxOutputTokensFor(model);
  if (!nodeOverride || nodeOverride <= 0) return modelMax;
  return Math.min(nodeOverride, modelMax);
}

/** Resolve a model's in-context window in tokens; falls back to a safe default. */
export function contextWindowFor(model: string | undefined): number {
  return modelMetricsFor(model).context;
}

/** Cheap token estimate (~4 chars/token). Good enough for budget decisions. */
export function estimateTokens(text: string | undefined): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

export interface MaxTokensBudget {
  /** The `max_tokens` to actually send — never exceeds `context − input − reserve`. */
  maxTokens: number;
  inputTokens: number;
  /** Headroom left after this request's input + output (negative ⇒ the prompt alone overflows). */
  roomLeft: number;
}

/**
 * THE prompt-aware budget — the single worth the call boundary trusts.
 *
 * Workers AI (and every provider here) enforces `input_tokens + max_tokens ≤
 * context_window`. A static per-model output cap breaks the moment the prompt
 * grows big enough to out-muscle it (the AiError 8007 that the concierge hit:
 * 70b/mistral maxOutput == full context ⇒ 0-token input budget). Budgeting the
 * OUTPUT from the actual PROMPT — not from a fixed table — is the only safe rule:
 *
 *   maxTokens = min(requested, catalog maxOutput, context − inputTokens − reserve)
 *
 * `requested` is the executor's *intent* (node override or model default); the
 * adapter enforces this ceiling. `knownInputTokens`, when > 0, is an
 * AUTHORITATIVE input count the provider reported in a past overflow error and
 * wins over our own estimate (a retry must never trust the estimate that
 * already failed). When the prompt alone exceeds the window (`roomLeft ≤ 0`) we
 * throw a clear, actionable error instead of sending a doomed request and
 * letting the provider cough up 8007. `contextOverride` lets a run-time
 * self-correction (parsed from a past 8007/5021 error) take precedence over
 * stale manifest data.
 */
export function budgetMaxTokens(
  model: string | undefined,
  requested: number | undefined,
  prompt: string | undefined,
  contextOverride?: number,
  knownInputTokens?: number,
): MaxTokensBudget {
  const base = modelMetricsFor(model);
  const context = contextOverride && contextOverride > 0 ? contextOverride : base.context;
  // The estimate is conservative on purpose (25% inflation + generous reserve):
  // protocol-heavy prompts tokenize denser than prose (chars/4 undercounts), and
  // every token of under-estimation is a hard provider rejection later.
  const inputTokens =
    knownInputTokens && knownInputTokens > 0
      ? knownInputTokens
      : Math.ceil((prompt?.length ?? 0) * 1.25 / 4);
  const roomLeft = context - inputTokens - OUTPUT_RESERVE_TOKENS;
  if (roomLeft <= 0) {
    const name = model || "this model";
    throw new Error(
      `${name} context is ${context} tokens but the prompt is already ~${inputTokens} tokens (${prompt?.length ?? 0} chars), leaving no room for output` +
        (contextOverride ? " (per the provider's enforced limit)" : "") +
        `. Reduce input (less memory/history/tool output) or pick a model with a larger context window.`,
    );
  }
  const requestedSafe = requested && requested > 0 ? Math.min(requested, base.maxOutput) : base.maxOutput;
  return { maxTokens: Math.max(1, Math.min(requestedSafe, roomLeft)), inputTokens, roomLeft };
}

/**
 * Parse the provider's OWN enforcement error. When a request still overflows —
 * stale manifest, docs drift (gemma 256K vs enforced 131072), a model added
 * since — the 8007 / 400 body carries the true numbers. Callers use this to
 * correct the budget in-memory and retry once. Returns null when the message
 * isn't a recognizable context-limit error.
 *
 * Matches both observed shapes:
 *   "...maximum context length is 24000 tokens. However, you requested 24000
 *    output tokens and your prompt contains 2911 characters (more than 0
 *    characters, which is the upper bound for 0 input tokens)..."
 *   "...maximum context length is 131072 tokens. However, you requested 16000
 *    output tokens and your prompt contains at least 115073 input tokens, for a
 *    total of at least 131073 tokens..."
 */
export function parseContextOverflow(
  message: string | unknown,
): { context: number; inputTokens?: number; totalTokens?: number } | null {
  const msg = String(message ?? "");
  // Workers AI: "The estimated number of input and maximum output tokens (128587)
  // exceeded this model context window limit (128000)". Report the context and the
  // paired (input + output) total; the actual input is `total − maxTokens sent`.
  const wa = msg.match(/estimated (?:number of )?input and (?:maximum |max )?output tokens\s*\(?([\d,]+)\)?\s+exceeded this model context window limit\s*\(?([\d,]+)\)?/i);
  if (wa) {
    return {
      context: Number(wa[2]!.replace(/,/g, "")),
      totalTokens: Number(wa[1]!.replace(/,/g, "")),
    };
  }
  // Anthropic / OpenAI: "...maximum context length is 24000 tokens. However, you
  // requested 24000 output tokens and your prompt contains at least 115073 input
  // tokens, for a total of at least 131073 tokens..."
  const m = msg.match(/maximum context length is\s+([\d,]+)/i);
  if (!m) return null;
  const input = msg.match(/prompt contains(?: at least)?\s+([\d,]+)\s+(?:input tokens?|characters?)/i);
  return {
    context: Number(m[1]!.replace(/,/g, "")),
    ...(input ? { inputTokens: Number(input[1]!.replace(/,/g, "")) } : {}),
  };
}

/**
 * A normalized image reference accepted by the AI layer (spec §2.3 vision).
 * Either a base64 payload (raw or `data:`-URIs — the only form Workers AI
 * accepts) or a fetchable URL (adapter downloads it to base64 when needed).
 */
export interface MediaRef {
  /** Base64 image bytes (raw or `data:image/...;base64,...`). */
  base64?: string;
  mimeType?: string;
  /** Remote http(s) URL to download when no `base64` is given. */
  url?: string;
}

/** Models that natively accept image content (spec §2.3). A Workers AI `@cf/`
 *  model in this set keeps image turns on itself instead of auto-swapping. */
export const MODEL_VISION = new Set<string>([
  "@cf/google/gemma-4-26b-a4b-it",
  "@cf/meta/llama-3.2-11b-vision-instruct",
]);

/** Default vision model for Workers AI — the catalog's free Llama 3.2 11B vision. */
export const DEFAULT_VISION_MODEL = "@cf/meta/llama-3.2-11b-vision-instruct";

/**
 * Resolve the model that should handle a multimodal request (spec §2.3).
 * BYOK models (openai/claude/gemini) are multimodal as-is; a Workers AI
 * `@cf/` text model is swapped to the vision model when images are present
 * (the user keeps the text model for non-vision turns). Returns the original
 * model when there are no images.
 */
export function visionModelFor(
  model: string | undefined,
  images: MediaRef[] | undefined,
  override?: string,
): string | undefined {
  if (!model || !images || images.length === 0) return model;
  const provider = model.split("/")[0];
  if (provider === "openai" || provider === "claude" || provider === "gemini") return model;
  // Explicit "no vision": never swap, and the caller also drops the images.
  // Honest escape hatch for flows that want to ignore attachments.
  if (override && /^(none|off|disabled)$/i.test(override.trim())) return model;
  // Block-level override (e.g. a workers-ai vision model other than the default).
  if (override && override.trim()) return override.trim();
  return MODEL_VISION.has(model) ? model : DEFAULT_VISION_MODEL;
}

/** True when a `visionModel` value says "do not process images at all". */
export function visionDisabled(visionModel?: string): boolean {
  return !!visionModel && /^(none|off|disabled)$/i.test(visionModel.trim());
}

/** Normalize a block config `image`/`images` value into a `MediaRef[]`. */
export function toMediaRefs(raw: unknown): MediaRef[] {
  if (raw == null) return [];
  if (typeof raw === "string") return [{ url: raw }];
  if (Array.isArray(raw)) return raw.flatMap((entry) => toMediaRefs(entry));
  if (typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    if (typeof o.url === "string" || typeof o.base64 === "string") {
      return [
        {
          ...(typeof o.url === "string" ? { url: o.url } : {}),
          ...(typeof o.base64 === "string" ? { base64: o.base64 } : {}),
          ...(typeof o.mimeType === "string" || typeof o.mime_type === "string"
            ? { mimeType: (o.mimeType ?? o.mime_type) as string }
            : {}),
        },
      ];
    }
  }
  // Unknown entries are tolerated (config authoring errors surface at runtime
  // inside the provider payload builder) but skipped rather than crashing.
  return [];
}

/** A function tool the model may call (spec §5.8). `parameters` uses OpenAI's
 *  JSON-schema shape (`{ type: "object", properties, required }`). The adapter
 *  decides whether the model's serving layer accepts `tools` — it is never
 *  forwarded to models that don't support function calling (they fall through
 *  to the text ReAct transcript instead). */
export interface NativeToolDef {
  name: string;
  description?: string;
  parameters?: Record<string, unknown>;
}

/** A resolved function call the model made. `args` is JSON-parsed. */
export interface AiToolCall {
  name: string;
  args: Record<string, unknown>;
}

/** The model-call egress boundary (spec §5.6). Wired to the AI worker later. */
export interface AiAdapter {
  generate(params: {
    provider: string;
    model: string;
    prompt: string;
    temperature?: number;
    /** Output budget. Senders must set `max_tokens` from this (see `maxOutputTokensFor`). */
    maxOutputTokens?: number;
    /** Images to attach to the prompt (spec §2.3 vision). Empty when text-only. */
    images?: MediaRef[];
    /** Block-level override for the image-handling model. Empty = automatic
     *  (Workers AI text models swap to `DEFAULT_VISION_MODEL` when images are
     *  present; "none"/"off"/"disabled" keeps the base model and drops images). */
    visionModel?: string;
    /** Key for a standalone BYOK vision model whose provider differs from the
     *  text model's (spec §5.7 agent). Only used when `visionModel` names an
     *  `openai/`/`gemini/`/`claude/` model and images are attached. */
    visionApiKey?: string;
    /** Function tools the model may call (native function calling). The adapter
     *  includes them only for models whose serving layer supports `tools`. */
    tools?: readonly NativeToolDef[];
    /** Whether to force a tool call ("required"), allow either ("auto"), or
     *  forbid one ("none"). Only forwarded where the model supports it. */
    toolChoice?: "auto" | "required" | "none";
    signal?: AbortSignal;
  }): Promise<{
    text: string;
    /** Resolved function calls when the model returned `tool_calls`. */
    toolCalls?: AiToolCall[];
    usage?: { inputTokens?: number; outputTokens?: number };
  }>;
  /**
   * Optional stream the full completion as deltas. When present, the agent
   * executor can emit progressive text (and a "thinking" status) to the user
   * channel while producing the final answer. Falls back to `generate` when absent.
   * `reasoning`/`reasoningDelta` carry chain-of-thought so the UI can render it
   * faded before the final answer (reasoning-capable Workers AI models only).
   */
  generateStream?(params: {
    provider: string;
    model: string;
    prompt: string;
    temperature?: number;
    /** Output budget. Senders must set `max_tokens` from this (see `maxOutputTokensFor`). */
    maxOutputTokens?: number;
    /** Images to attach to the prompt (spec §2.3 vision). Empty when text-only. */
    images?: MediaRef[];
    /** Block-level override for the image-handling model (see `generate`). */
    visionModel?: string;
    /** Key for a standalone BYOK vision model (see `generate`). */
    visionApiKey?: string;
    /** Function tools the model may call (see `generate`). */
    tools?: readonly NativeToolDef[];
    /** Tool-call pressure (see `generate`). */
    toolChoice?: "auto" | "required" | "none";
    signal?: AbortSignal;
  }): AsyncIterable<{
    delta?: string;
    text?: string;
    reasoning?: string;
    reasoningDelta?: string;
    /** Resolved function calls when the model returned `tool_calls`. Carried on
     *  the chunk that first completes them (or on the terminal finish chunk). */
    toolCalls?: AiToolCall[];
    /** Terminal finish signal from the provider: "stop" (clean end) or "length" (output capped → reply truncated). */
    finish?: string;
  }>;
  /** Optional: generate an image from a prompt (spec §4 image_gen). Absent on
   *  adapters that only support text/multimodal understanding. */
  generateImage?(params: {
    model: string;
    prompt: string;
    negativePrompt?: string;
    /** Optional reference image(s) for edit / img2img models (FLUX.2, SDXL,
     *  gpt-image, Nano Banana). Ignored by text-only generators like FLUX.1. */
    images?: MediaRef[];
    /** Provider API key when the model is BYOK (openai/…, gemini/…). Resolved
     *  from the block's `apiKey` field, which the inspector maps to a Vault
     *  secret (`{{ secret:NAME }}`). */
    apiKey?: string;
    signal?: AbortSignal;
  }): Promise<{ bytes: ArrayBuffer; contentType: string }>;
}

/**
 * AI executor (understand / generate / reason). Provider/model is
 * schema-driven (defaults Workers AI). Resolves to the bound adapter, or a
 * graceful fallback so the pipeline runs before the AI worker is wired.
 */
export const aiExecutor = (adapter: AiAdapter | undefined): Executor => {
  return async (input: ExecutorInput): Promise<Record<string, unknown>> => {
    return runExecutor(input, async (config, step) => {
      const operation = field<string>(config, "operation", "generate");
      const provider = field<string>(config, "provider", "workers-ai");
      const model = field<string>(config, "model", "");
      const prompt = field<string>(config, "prompt", "");
      const temperature = field<number>(config, "temperature", 0.7);
      const visionModel = field<string>(config, "visionModel", "");
      const images = visionDisabled(visionModel)
        ? []
        : toMediaRefs(field<unknown>(config, "image", undefined) ?? field<unknown>(config, "images", undefined));

      if (!adapter) {
        throw new Error(`AI adapter not configured — bind the AI resource (or gateway) before using the ${operation} operation`);
      }
      if (!model) {
        throw new Error(`AI block requires a model — pick one in the inspector (e.g. @cf/meta/llama-3.2-3b-instruct)`);
      }
      const out = await step(`ai:${operation}`, () =>
        adapter.generate({ provider, model, prompt, temperature, images, visionModel: visionModel || undefined, signal: input.signal }),
      );
      return { operation, provider, model, ...out };
    });
  };
};
