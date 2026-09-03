import type { Executor, ExecutorInput } from "../types";
import { runExecutor, field } from "./util";

/**
 * In-context window (tokens) per text-generation model, sourced from each
 * provider's catalog. The agent executor uses this to budget how many
 * conversation turns fit before the model's window is exceeded (avoids
 * 5021/context-limit errors), and is sized per model so large-context models
 * aren't under-utilized. Unknown models fall back to a safe default. Kept in
 * the engine library so the interpreter and callers share one source of truth.
 */
export const MODEL_CONTEXT_WINDOWS: Record<string, number> = {
  // Workers AI (Cloudflare catalog)
  "@cf/meta/llama-3.2-1b-instruct": 60_000,
  "@cf/meta/llama-3.2-3b-instruct": 80_000,
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast": 24_000,
  "@cf/google/gemma-4-26b-a4b-it": 256_000,
  "@cf/mistralai/mistral-small-3.1-24b-instruct": 128_000,
  "@cf/qwen/qwen3-30b-a3b-fp8": 32_768,
  "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b": 80_000,
  "@cf/openai/gpt-oss-20b": 128_000,
  "@cf/openai/gpt-oss-120b": 128_000,
  // Anthropic Claude (current lineup per platform.claude.com)
  "claude-haiku-4-5": 200_000,
  "claude-haiku-4-5-20251001": 200_000,
  "claude-sonnet-5": 1_000_000,
  "claude-opus-5": 1_000_000,
  "claude-fable-5-1": 1_000_000,
  // OpenAI (current lineup per developers.openai.com)
  "gpt-5.6-sol": 1_050_000,
  "gpt-5.6-terra": 1_050_000,
  "gpt-5.6-luna": 1_050_000,
  "gpt-5.5": 1_000_000,
  "gpt-5.5-pro": 1_050_000,
  "gpt-5.4-mini": 400_000,
  // Google Gemini (current lineup per ai.google.dev)
  "gemini-2.5-flash": 1_000_000,
  "gemini-2.5-pro": 1_000_000,
  "gemini-3.7-flash": 1_000_000,
  "gemini-3.6-flash": 1_000_000,
  "gemini-3.1-pro-preview": 1_000_000,
};

const DEFAULT_CONTEXT_WINDOW = 128_000;
/** Rules-of-thumb headroom so the model can still emit its output + system/tool text. */
export const OUTPUT_RESERVE_TOKENS = 2_048;

/** Resolve a model's in-context window in tokens; falls back to a safe default. */
export function contextWindowFor(model: string | undefined): number {
  if (!model) return DEFAULT_CONTEXT_WINDOW;
  return MODEL_CONTEXT_WINDOWS[model] ?? DEFAULT_CONTEXT_WINDOW;
}

/** Cheap token estimate (~4 chars/token). Good enough for budget decisions. */
export function estimateTokens(text: string | undefined): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

/** The model-call egress boundary (spec §5.6). Wired to the AI worker later. */
export interface AiAdapter {
  generate(params: {
    provider: string;
    model: string;
    prompt: string;
    temperature?: number;
    signal?: AbortSignal;
  }): Promise<{ text: string; usage?: { inputTokens?: number; outputTokens?: number } }>;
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
    signal?: AbortSignal;
  }): AsyncIterable<{ delta?: string; text?: string; reasoning?: string; reasoningDelta?: string }>;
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

      if (!adapter) {
        throw new Error(`AI adapter not configured — bind the AI resource (or gateway) before using the ${operation} operation`);
      }
      if (!model) {
        throw new Error(`AI block requires a model — pick one in the inspector (e.g. @cf/meta/llama-3.2-3b-instruct)`);
      }
      const out = await step(`ai:${operation}`, () =>
        adapter.generate({ provider, model, prompt, temperature, signal: input.signal }),
      );
      return { operation, provider, model, ...out };
    });
  };
};
