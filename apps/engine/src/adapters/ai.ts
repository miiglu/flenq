/**
 * AI adapter bound to Workers AI (spec §5.6). OpenAI-compatible text generation
 * via the `AI` binding. When `gatewayId` is set the request is routed through
 * AI Gateway (dashboard-provisioned) for caching, logging, and rate limits.
 *
 * Context-window budgeting data (`MODEL_CONTEXT_WINDOWS`, `contextWindowFor`,
 * `estimateTokens`) lives in the shared @flenq/engine library so the agent
 * executor and callers share one source of truth — re-exported here.
 */
import type { AiAdapter } from "@flenq/engine";

export { MODEL_CONTEXT_WINDOWS, contextWindowFor, estimateTokens } from "@flenq/engine";

const CHAT_MODELS = new Set([
  "@cf/meta/llama-3.2-3b-instruct",
  "@cf/meta/llama-3.2-1b-instruct",
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  "@cf/google/gemma-4-26b-a4b-it",
  "@cf/mistralai/mistral-small-3.1-24b-instruct",
  "@cf/qwen/qwen3-30b-a3b-fp8",
  "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b",
  "@cf/openai/gpt-oss-20b",
  "@cf/openai/gpt-oss-120b",
]);

async function callOpenAI(model: string, prompt: string, temperature: number | undefined, apiKey: string, signal?: AbortSignal) {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model: model.replace(/^openai\//, ""), messages: [{ role: "user", content: prompt }], temperature: temperature ?? 0.7 }),
    signal,
  });
  if (!res.ok) throw new Error(`OpenAI ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { choices: { message: { content: string } }[]; usage?: unknown };
  return { text: data.choices[0]?.message?.content ?? "", usage: data.usage as never };
}

async function callClaude(model: string, prompt: string, temperature: number | undefined, apiKey: string, signal?: AbortSignal) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: model.replace(/^claude\//, ""), max_tokens: 1024, messages: [{ role: "user", content: prompt }], temperature: temperature ?? 0.7 }),
    signal,
  });
  if (!res.ok) throw new Error(`Claude ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { content: { text: string }[]; usage?: unknown };
  return { text: data.content[0]?.text ?? "", usage: data.usage as never };
}

async function callGemini(model: string, prompt: string, temperature: number | undefined, apiKey: string, signal?: AbortSignal) {
  const key = model.replace(/^gemini\//, "");
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${key}:generateContent?key=${apiKey}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: temperature ?? 0.7 } }),
    signal,
  });
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { candidates: { content: { parts: { text: string }[] } }[]; usageMetadata?: unknown };
  return { text: data.candidates[0]?.content?.parts[0]?.text ?? "", usage: data.usageMetadata as never };
}

export function workersAiAdapter(
  ai: Ai,
  gatewayId?: string,
  options: { cacheTtl?: number; skipCache?: boolean } = {},
): AiAdapter {
  return {
    async generate({ model, prompt, temperature, signal }) {
      if (!model) throw new Error("AI block requires a model");
      // BYOK: if model is not a Workers AI @cf/ model, treat provider prefix as external
      const provider = model.split("/")[0];
      if (provider === "openai" || provider === "claude" || provider === "gemini" || provider === "replicate") {
        throw new Error(`BYOK provider '${provider}' requires an API key — add it in Settings -> Secrets as ${provider.toUpperCase()}_API_KEY and select the model via the BYOK provider dropdown`);
      }
      const isChat = CHAT_MODELS.has(model) || model.includes("llama") || model.includes("gpt-oss") || model.includes("gemma") || model.includes("mistral-small") || model.includes("qwen3");
      const payload: Record<string, unknown> = isChat
        ? { messages: [{ role: "user", content: prompt }], temperature: temperature ?? 0.7 }
        : { prompt, temperature: temperature ?? 0.7 };
      const result = (await ai.run(model as string, payload as never, {
        ...(gatewayId ? { gateway: { id: gatewayId, cacheTtl: options.cacheTtl, skipCache: options.skipCache } } : {}),
        ...(signal ? { signal } : {}),
      })) as { response?: string | string[]; text?: string; reasoning?: string | string[]; usage?: unknown };

      const raw = result as { response?: string | string[]; text?: string; reasoning?: string | string[]; usage?: unknown };
      return {
        // The user-facing answer is `response`/`text`. `reasoning` (chain-of-thought)
        // is stripped from the answer — only used as a last resort when the model
        // returns nothing else, so reasoning models don't leak their CoT as the reply.
        text: normalizeText(raw.response ?? raw.text ?? raw.reasoning),
        reasoning: normalizeText(raw.reasoning),
        usage: (raw.usage ?? {}) as { inputTokens?: number; outputTokens?: number },
      };
    },
    async *generateStream({ model, prompt, temperature, signal }) {
      if (!model) throw new Error("AI block requires a model");
      const provider = model.split("/")[0];
      if (provider === "openai" || provider === "claude" || provider === "gemini" || provider === "replicate") {
        throw new Error(`Streaming unsupported for BYOK provider '${provider}' — use a Workers AI @cf/ model for streaming`);
      }
      const isChat = CHAT_MODELS.has(model) || model.includes("llama") || model.includes("gpt-oss") || model.includes("gemma") || model.includes("mistral-small") || model.includes("qwen3");
      const payload: Record<string, unknown> = isChat
        ? { messages: [{ role: "user", content: prompt }], temperature: temperature ?? 0.7, stream: true }
        : { prompt, temperature: temperature ?? 0.7, stream: true };
      const stream = await ai.run(model as string, payload as never, {
        ...(gatewayId ? { gateway: { id: gatewayId, cacheTtl: options.cacheTtl, skipCache: options.skipCache } } : {}),
        ...(signal ? { signal } : {}),
      });
      const iter = stream as unknown as AsyncIterable<{ response?: string; text?: string; reasoning?: string }>;
      let lastReasoningLen = 0;
      let loggedChunk = false;
      for await (const chunk of iter) {
        if (!loggedChunk) {
          loggedChunk = true;
          console.log(`[ai] stream chunk keys=${Object.keys(chunk ?? {})} model=${model}`);
        }
        const delta = chunk?.response ?? chunk?.text ?? "";
        if (delta) yield { delta, text: delta };
        // Reasoning models stream chain-of-thought in a separate `reasoning`
        // field. Yield it as its own delta so the UI can render it faded without
        // leaking it into the final answer text.
        const reasoning = typeof chunk?.reasoning === "string" ? chunk.reasoning : "";
        if (reasoning && reasoning.length > lastReasoningLen) {
          yield { reasoningDelta: reasoning.slice(lastReasoningLen), reasoning };
          lastReasoningLen = reasoning.length;
        }
      }
    },
  };
}

export function byokAdapter(apiKey: string): AiAdapter {
  return {
    async generate({ model, prompt, temperature, signal }) {
      if (!model) throw new Error("BYOK requires a model");
      const provider = model.split("/")[0];
      if (provider === "openai") return callOpenAI(model, prompt, temperature, apiKey, signal);
      if (provider === "claude") return callClaude(model, prompt, temperature, apiKey, signal);
      if (provider === "gemini") return callGemini(model, prompt, temperature, apiKey, signal);
      throw new Error(`Unknown BYOK provider for model '${model}'`);
    },
  };
}

function normalizeText(v: string | string[] | undefined): string {
  if (Array.isArray(v)) return v.join("");
  return v ?? "";
}
