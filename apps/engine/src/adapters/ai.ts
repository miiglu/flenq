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
import { maxOutputTokensFor, budgetMaxTokens, parseContextOverflow } from "@flenq/engine";

export { MODEL_CONTEXT_WINDOWS, contextWindowFor, estimateTokens, maxOutputTokensFor, resolveMaxOutputTokens, budgetMaxTokens, parseContextOverflow } from "@flenq/engine";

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

async function callOpenAI(model: string, prompt: string, temperature: number | undefined, apiKey: string, maxTokens: number, signal?: AbortSignal) {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model: model.replace(/^openai\//, ""), messages: [{ role: "user", content: prompt }], temperature: temperature ?? 0.7, max_completion_tokens: maxTokens }),
    signal,
  });
  if (!res.ok) throw new Error(`OpenAI ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { choices: { message: { content: string } }[]; usage?: unknown };
  return { text: data.choices[0]?.message?.content ?? "", usage: data.usage as never };
}

async function callClaude(model: string, prompt: string, temperature: number | undefined, apiKey: string, maxTokens: number, signal?: AbortSignal) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: model.replace(/^claude\//, ""), max_tokens: maxTokens, messages: [{ role: "user", content: prompt }], temperature: temperature ?? 0.7 }),
    signal,
  });
  if (!res.ok) throw new Error(`Claude ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { content: { text: string }[]; usage?: unknown };
  return { text: data.content[0]?.text ?? "", usage: data.usage as never };
}

async function callGemini(model: string, prompt: string, temperature: number | undefined, apiKey: string, maxTokens: number, signal?: AbortSignal) {
  const key = model.replace(/^gemini\//, "");
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${key}:generateContent?key=${apiKey}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: temperature ?? 0.7, maxOutputTokens: maxTokens } }),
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
    async generate({ model, prompt, temperature, maxOutputTokens, signal }) {
      if (!model) throw new Error("AI block requires a model");
      // BYOK: if model is not a Workers AI @cf/ model, treat provider prefix as external
      const provider = model.split("/")[0];
      if (provider === "openai" || provider === "claude" || provider === "gemini" || provider === "replicate") {
        throw new Error(`BYOK provider '${provider}' requires an API key — add it in Settings -> Secrets as ${provider.toUpperCase()}_API_KEY and select the model via the BYOK provider dropdown`);
      }
      return runWithBudget(model, prompt, maxOutputTokens, (budget) => {
        const isChat = CHAT_MODELS.has(model) || model.includes("llama") || model.includes("gpt-oss") || model.includes("gemma") || model.includes("mistral-small") || model.includes("qwen3");
        const payload: Record<string, unknown> = isChat
          ? { messages: [{ role: "user", content: prompt }], temperature: temperature ?? 0.7, max_tokens: budget.maxTokens }
          : { prompt, temperature: temperature ?? 0.7, max_tokens: budget.maxTokens };
        return ai.run(model as string, payload as never, {
          ...(gatewayId ? { gateway: { id: gatewayId, cacheTtl: options.cacheTtl, skipCache: options.skipCache } } : {}),
          ...(signal ? { signal } : {}),
        }).then((result) => {
          const raw = result as { response?: string | string[]; text?: string; reasoning?: string | string[]; usage?: unknown };
          return {
            // The user-facing answer is `response`/`text`. `reasoning` (chain-of-thought)
            // is stripped from the answer — only used as a last resort when the model
            // returns nothing else, so reasoning models don't leak their CoT as the reply.
            text: normalizeText(raw.response ?? raw.text ?? raw.reasoning),
            reasoning: normalizeText(raw.reasoning),
            usage: (raw.usage ?? {}) as { inputTokens?: number; outputTokens?: number },
          };
        });
      });
    },
    async *generateStream({ model, prompt, temperature, maxOutputTokens, signal }) {
      if (!model) throw new Error("AI block requires a model");
      const provider = model.split("/")[0];
      if (provider === "openai" || provider === "claude" || provider === "gemini" || provider === "replicate") {
        throw new Error(`Streaming unsupported for BYOK provider '${provider}' — use a Workers AI @cf/ model for streaming`);
      }
      const stream = await runWithBudget(model, prompt, maxOutputTokens, (budget) => {
        const isChat = CHAT_MODELS.has(model) || model.includes("llama") || model.includes("gpt-oss") || model.includes("gemma") || model.includes("mistral-small") || model.includes("qwen3");
        const payload: Record<string, unknown> = isChat
          ? { messages: [{ role: "user", content: prompt }], temperature: temperature ?? 0.7, stream: true, max_tokens: budget.maxTokens }
          : { prompt, temperature: temperature ?? 0.7, stream: true, max_tokens: budget.maxTokens };
        return ai.run(model as string, payload as never, {
          ...(gatewayId ? { gateway: { id: gatewayId, cacheTtl: options.cacheTtl, skipCache: options.skipCache } } : {}),
          ...(signal ? { signal } : {}),
        });
      });
      const iter = stream as unknown as AsyncIterable<unknown>;
      let lastReasoningLen = 0;
      let loggedChunk = false;
      for await (const raw of iter) {
        // Workers AI stream chunks come in several shapes depending on the
        // payload form and model:
        //   - { response: "..." }            (SSE `prompt:`/doc form, per token)
        //   - { text: "..." }
        //   - { reasoning: "..." }           (CoT, separate field)
        //   - { choices:[{ delta:{ content } }] }  (OpenAI-compat chat form)
        //   - [ {response:".."|text:".."}, ... ]   (array-of-token-objects form)
        // We normalize every known shape into a single text delta + reasoning so
        // the downstream agent loop always sees real text and terminates.
        if (!loggedChunk) {
          loggedChunk = true;
          console.log(`[ai] stream chunk keys=${Object.keys((raw ?? {}) as object)} model=${model}`);
        }
        const finish = getStreamFinish(raw);
        if (finish) yield { finish };
        const delta = extractStreamText(raw);
        if (delta) yield { delta, text: delta };
        const reasoning = extractStreamReasoning(raw);
        if (reasoning && reasoning.length > lastReasoningLen) {
          yield { reasoningDelta: reasoning.slice(lastReasoningLen), reasoning };
          lastReasoningLen = reasoning.length;
        }
      }
    },
  };
}

/**
 * Per-adapter memory of provider-enforced context windows learned from live
 * 8007 errors, so a stale manifest value self-corrects on the very next call.
 */
const contextOverride = new Map<string, number>();

/**
 * The single egress enforcement point (generate + stream): applies the
 * prompt-aware budget so `max_tokens` NEVER exceeds `context − input − reserve`
 * (fixes AiError 8007), and parses any still-arriving context-limit error to
 * learn the model's real limits and retry ONCE with the corrected budget.
 */
async function runWithBudget<T>(
  model: string,
  prompt: string,
  requested: number | undefined,
  run: (budget: { maxTokens: number; inputTokens: number; roomLeft: number }) => Promise<T>,
): Promise<T> {
  const known = contextOverride.get(model);
  const budget = budgetMaxTokens(model, requested ?? maxOutputTokensFor(model), prompt, known);
  try {
    return await run(budget);
  } catch (err) {
    const parsed = parseContextOverflow(err);
    if (parsed && parsed.context > 0 && parsed.context !== known) {
      contextOverride.set(model, parsed.context);
      const retry = budgetMaxTokens(model, requested ?? maxOutputTokensFor(model), prompt, parsed.context);
      return await run(retry);
    }
    throw err;
  }
}

export function byokAdapter(apiKey: string): AiAdapter {
  return {
    async generate({ model, prompt, temperature, maxOutputTokens, signal }) {
      if (!model) throw new Error("BYOK requires a model");
      const provider = model.split("/")[0];
      const maxTokens = budgetMaxTokens(model, maxOutputTokens ?? maxOutputTokensFor(model), prompt).maxTokens;
      if (provider === "openai") return callOpenAI(model, prompt, temperature, apiKey, maxTokens, signal);
      if (provider === "claude") return callClaude(model, prompt, temperature, apiKey, maxTokens, signal);
      if (provider === "gemini") return callGemini(model, prompt, temperature, apiKey, maxTokens, signal);
      throw new Error(`Unknown BYOK provider for model '${model}'`);
    },
    async *generateStream({ model, prompt, temperature, maxOutputTokens, signal }) {
      if (!model) throw new Error("BYOK requires a model");
      const provider = model.split("/")[0];
      const maxTokens = budgetMaxTokens(model, maxOutputTokens ?? maxOutputTokensFor(model), prompt).maxTokens;
      if (provider === "openai") {
        yield* streamOpenAI(model, prompt, temperature, apiKey, maxTokens, signal);
      } else if (provider === "claude") {
        yield* streamClaude(model, prompt, temperature, apiKey, maxTokens, signal);
      } else if (provider === "gemini") {
        yield* streamGemini(model, prompt, temperature, apiKey, maxTokens, signal);
      } else {
        throw new Error(`Streaming unsupported for BYOK provider '${provider}' — use openai, claude, or gemini`);
      }
    },
  };
}

/**
 * Streaming generator shared by the BYOK providers. Fetches an SSE stream and
 * yields normalized text/reasoning deltas (plus a finish signal via console log
 * so cut-offs from an output cap are detectable). Each SSE `data:` frame is
 * passed through `extractStreamText`/`extractStreamReasoning`/`getStreamFinish`.
 */
async function* streamViaSSE(
  url: string,
  init: RequestInit,
): AsyncGenerator<{ delta?: string; reasoningDelta?: string; finish?: string }> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`${init.method === "POST" ? "SSE" : "Request"} ${res.status}: ${body.slice(0, 300)}`);
  }
  let lastReasoningLen = 0;
  for await (const raw of sseChunks(res)) {
    const finish = getStreamFinish(raw);
    if (finish === "length") {
      // Output cap hit — log so truncation is visible (cured by an explicit
      // max_tokens request + a larger cap).
      // eslint-disable-next-line no-console
      console.log("[byok] stream finish=length (output capped)");
    }
    const delta = extractStreamText(raw);
    const reasoning = extractStreamReasoning(raw);
    const reasoningDelta =
      reasoning && reasoning.length > lastReasoningLen
        ? reasoning.slice(lastReasoningLen)
        : "";
    if (reasoning) lastReasoningLen = reasoning.length;
    if (!delta && !reasoningDelta && !finish) continue;
    yield {
      ...(delta ? { delta } : {}),
      ...(reasoningDelta ? { reasoningDelta } : {}),
      ...(finish ? { finish } : {}),
    };
  }
}

async function* streamOpenAI(
  model: string,
  prompt: string,
  temperature: number | undefined,
  apiKey: string,
  maxTokens: number,
  signal?: AbortSignal,
): AsyncGenerator<{ delta?: string; reasoningDelta?: string; finish?: string }> {
  yield* streamViaSSE("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: model.replace(/^openai\//, ""),
      messages: [{ role: "user", content: prompt }],
      temperature: temperature ?? 0.7,
      stream: true,
      max_completion_tokens: maxTokens,
      stream_options: { include_usage: true },
    }),
    signal,
  });
}

async function* streamClaude(
  model: string,
  prompt: string,
  temperature: number | undefined,
  apiKey: string,
  maxTokens: number,
  signal?: AbortSignal,
): AsyncGenerator<{ delta?: string; reasoningDelta?: string; finish?: string }> {
  yield* streamViaSSE("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model: model.replace(/^claude\//, ""),
      max_tokens: maxTokens,
      messages: [{ role: "user", content: prompt }],
      temperature: temperature ?? 0.7,
      stream: true,
    }),
    signal,
  });
}

async function* streamGemini(
  model: string,
  prompt: string,
  temperature: number | undefined,
  apiKey: string,
  maxTokens: number,
  signal?: AbortSignal,
): AsyncGenerator<{ delta?: string; reasoningDelta?: string; finish?: string }> {
  const key = model.replace(/^gemini\//, "");
  yield* streamViaSSE(
    `https://generativelanguage.googleapis.com/v1beta/models/${key}:streamGenerateContent?alt=sse&key=${apiKey}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: temperature ?? 0.7, maxOutputTokens: maxTokens } }),
      signal,
    },
  );
}

function normalizeText(v: string | string[] | undefined): string {
  if (Array.isArray(v)) return v.join("");
  return v ?? "";
}

/**
 * Extract a text delta from a single Workers AI stream chunk, regardless of the
 * wire shape the model/binding happens to emit. Returns "" when the chunk carries
 * no text (role/finish markers, keep-alives, reasoning-only chunks, [DONE]).
 */
function extractStreamText(chunk: unknown): string {
  if (chunk == null) return "";
  if (typeof chunk === "string") return chunk;
  if (Array.isArray(chunk)) {
    // Array-of-token-objects form: [ {response|text|content:"..."}, ... ]
    return chunk.map((c) => extractStreamText(c)).join("");
  }
  if (typeof chunk !== "object") return "";
  const o = chunk as Record<string, unknown>;
  // OpenAI-compat chat form: choices[].delta.content
  const choices = o.choices;
  if (Array.isArray(choices)) {
    const choice = choices[0] as Record<string, unknown> | undefined;
    const delta = choice?.delta as Record<string, unknown> | undefined;
    if (delta && typeof delta.content === "string") return delta.content;
  }
  // Anthropic SSE form: content_block_delta event body with delta.text (text_delta)
  if (typeof o.type === "string" && o.type === "content_block_delta") {
    const delta = o.delta as Record<string, unknown> | undefined;
    if (delta && typeof delta.text === "string") return delta.text;
  }
  // Gemini SSE form: candidates[].content.parts[].text (each chunk may carry a
  // partial; skip parts that only hold a thoughtSignature and no text)
  if (Array.isArray(o.candidates)) {
    const parts = (o.candidates[0] as { content?: { parts?: { text?: string }[] } } | undefined)
      ?.content?.parts;
    if (Array.isArray(parts)) {
      const text = parts
        .map((p) => p.text)
        .filter((t): t is string => typeof t === "string")
        .join("");
      if (text) return text;
    }
  }
  // Workers AI SSE / chat form: response or text
  const response = o.response;
  if (typeof response === "string") return response;
  if (Array.isArray(response)) return response.filter((s): s is string => typeof s === "string").join("");
  if (typeof o.text === "string") return o.text;
  return "";
}

/**
 * Detect a terminal finish marker from a stream chunk. Returns a normalized
 * reason string ("stop", "length", etc.) when the chunk marks the end of
 * generation, or "" when the chunk is mid-stream. An explicit "length"/
 * "MAX_TOKENS" result signals the reply was truncated by an output cap — the
 * caller can surface that rather than treating it as a clean stop.
 */
function getStreamFinish(chunk: unknown): string {
  if (chunk == null || typeof chunk !== "object") return "";
  const normalize = (r: unknown): string => {
    if (typeof r !== "string") return "";
    const upper = r.toUpperCase();
    if (upper === "STOP" || upper === "END_TURN") return "stop";
    if (upper === "LENGTH" || upper === "MAX_TOKENS") return "length";
    return r.toLowerCase();
  };
  const o = chunk as Record<string, unknown>;
  // OpenAI chat form: choices[0].finish_reason
  if (Array.isArray(o.choices)) {
    const choice = o.choices[0] as Record<string, unknown> | undefined;
    const fr = choice?.finish_reason;
    if (typeof fr === "string" && fr) return normalize(fr);
  }
  // Gemini form: top-level finishReason (uppercase, on the final chunk)
  const gfr = o.finishReason ?? o.finish_reason;
  if (typeof gfr === "string" && gfr) return normalize(gfr);
  // Anthropic form: message_delta with delta.stop_reason
  if (o.type === "message_delta") {
    const delta = o.delta as Record<string, unknown> | undefined;
    const sr = delta?.stop_reason;
    if (typeof sr === "string" && sr) return normalize(sr);
  }
  return "";
}

/** Split an SSE response body into parsed JSON data frames (handles `data:` lines
 * and the `data: [DONE]` terminator). Named `event:` lines (Anthropic) carry no
 * separate flag — the JSON payload's own `type` field disambiguates content. */
function *parseSSEFrames(body: string): Generator<unknown> {
  for (const rawLine of body.split("\n")) {
    const line = rawLine.trim();
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    try {
      yield JSON.parse(data);
    } catch {
      // ignore malformed frames (keep-alives, comments)
    }
  }
}

/** Read a streaming (SSE) fetch Response and yield parsed data frames. */
async function* sseChunks(res: Response): AsyncGenerator<unknown> {
  const text = await res.text();
  yield* parseSSEFrames(text);
}

/** Extract incremental reasoning (CoT) text from a stream chunk, if present. */
function extractStreamReasoning(chunk: unknown): string {
  if (chunk == null || typeof chunk !== "object" || Array.isArray(chunk)) return "";
  const o = chunk as Record<string, unknown>;
  if (typeof o.reasoning === "string") return o.reasoning;
  // Anthropic SSE: thinking_delta (delta.type === "thinking_delta") carries CoT
  if (typeof o.type === "string" && (o.type === "thinking_delta" || o.type === "content_block_delta")) {
    const delta = o.delta as Record<string, unknown> | undefined;
    if (delta && delta.type === "thinking_delta" && typeof delta.thinking === "string") return delta.thinking;
  }
  // OpenAI-compat reasoning_content (e.g. reasoning models)
  const choices = o.choices;
  const choice = Array.isArray(choices) ? (choices[0] as Record<string, unknown> | undefined) : undefined;
  const delta = choice?.delta as Record<string, unknown> | undefined;
  if (delta && typeof delta.reasoning_content === "string") return delta.reasoning_content;
  return "";
}
