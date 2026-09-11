/**
 * AI adapter bound to Workers AI (spec §5.6). OpenAI-compatible text generation
 * via the `AI` binding. When `gatewayId` is set the request is routed through
 * AI Gateway (dashboard-provisioned) for caching, logging, and rate limits.
 *
 * Context-window budgeting data (`MODEL_CONTEXT_WINDOWS`, `contextWindowFor`,
 * `estimateTokens`) lives in the shared @flenq/engine library so the agent
 * executor and callers share one source of truth — re-exported here.
 */
import type { AiAdapter, MediaRef, NativeToolDef, AiToolCall } from "@flenq/engine";
import { maxOutputTokensFor, budgetMaxTokens, parseContextOverflow, visionModelFor } from "@flenq/engine";

export { MODEL_CONTEXT_WINDOWS, contextWindowFor, estimateTokens, maxOutputTokensFor, resolveMaxOutputTokens, budgetMaxTokens, parseContextOverflow, visionModelFor, type MediaRef, MODEL_VISION, DEFAULT_VISION_MODEL } from "@flenq/engine";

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
  "@cf/moonshotai/kimi-k2.6",
]);

// ---- Per-model wire profiles -------------------------------------------------
// Workers AI models do NOT share one output format. Newer catalog entries
// (gemma-4, gpt-oss) are OpenAI **Chat Completions** compatible: input
// `messages`, output `{ choices: [{ message|delta: { content } }] }`, optional
// thinking. Older chat/text models use the native form: input `messages`/`prompt`,
// output `{ response }` (plus `reasoning`). Grouping by interface — not by
// "is it a chat model?" — keeps the request payload, the non-streaming parse,
// and the stream-chunk parse correct per model.

type WorkersAiWire = "chat-completions" | "native-chat" | "native-text";

interface WorkersAiProfile {
  wire: WorkersAiWire;
  /** CoT/reasoning field name this model uses inside message/delta when thinking
   *  is enabled (OpenAI-compat models say `reasoning`; some say `reasoning_content`). */
  reasoningKey?: "reasoning" | "reasoning_content";
  /** chat_template_kwargs knob that disables hidden CoT — gemma/gpt-oss family
   *  use `enable_thinking`, kimi-k2.6 uses `thinking` (K2.6 dropping K2's
   *  enable_thinking in favor of `thinking`). */
  thinkingKey?: "enable_thinking" | "thinking";
  /** Thinking is on by default for this family; the request builder pins it off
   *  for the low-latency chat/tool-loop path. */
  thinkingByDefault?: boolean;
  /** The model's serving layer accepts a `tools` param and answers with
   *  `tool_calls` (native/traditional function calling, spec §5.8). Set only for
   *  models the Workers AI catalog verifies. Channels are catalog-verified
   *  separately from OUTPUT format: `/qwen/` family answers `{ response }` yet
   *  IS function-calling capable (`response.tool_calls`), while llama/mistral
   *  keep their text ReAct transcript and are NOT marked here. */
  toolCalling?: boolean;
}

const WORKERS_AI_PROFILES: Record<string, WorkersAiProfile> = {
  // Function-calling verified on the Workers AI catalog ("Function calling | Yes").
  "@cf/google/gemma-4-26b-a4b-it": { wire: "chat-completions", reasoningKey: "reasoning", thinkingByDefault: true, toolCalling: true },
  "@cf/openai/gpt-oss-20b": { wire: "chat-completions", toolCalling: true },
  "@cf/openai/gpt-oss-120b": { wire: "chat-completions", toolCalling: true },
  "@cf/moonshotai/kimi-k2.6": { wire: "chat-completions", reasoningKey: "reasoning", thinkingByDefault: true, thinkingKey: "thinking", toolCalling: true },
  "@cf/qwen/qwen3-30b-a3b-fp8": { wire: "native-chat", toolCalling: true },
  "@cf/meta/llama-3.2-3b-instruct": { wire: "native-chat" },
  "@cf/meta/llama-3.2-1b-instruct": { wire: "native-chat" },
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast": { wire: "native-chat" },
  "@cf/mistralai/mistral-small-3.1-24b-instruct": { wire: "native-chat" },
  "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b": { wire: "native-chat", reasoningKey: "reasoning" },
};

/** Family matchers for models not pinned in the table above — carve out the
 *  OpenAI-compatible families first (they need the choices parse), everything
 *  else is native chat/text. */
const WORKERS_AI_FAMILIES: Array<{ re: RegExp; wire: WorkersAiWire; toolCalling?: boolean }> = [
  { re: /^@cf\/google\/gemma-4/, wire: "chat-completions", toolCalling: true },
  { re: /^@cf\/openai\//, wire: "chat-completions", toolCalling: true },
  { re: /^@cf\/meta\/llama/, wire: "native-chat" },
  { re: /^@cf\/mistral/, wire: "native-chat" },
  { re: /^@cf\/qwen\/qwen3/, wire: "native-chat", toolCalling: true },
  { re: /^@cf\/qwen\//, wire: "native-chat", toolCalling: true },
  { re: /^@cf\/moonshotai\//, wire: "chat-completions", toolCalling: true },
];

function profileFor(model: string): WorkersAiProfile {
  const exact = WORKERS_AI_PROFILES[model];
  if (exact) return exact;
  for (const f of WORKERS_AI_FAMILIES) {
    if (f.re.test(model)) return { wire: f.wire, ...(f.toolCalling ? { toolCalling: true } : {}) };
  }
  return { wire: CHAT_MODELS.has(model) ? "native-chat" : "native-text" };
}

/** Normalize OpenAI-compat content that may be a string OR a block list
 *  (`[{type:"text",text}|{type:"image_url",...}]`) into plain text. */
function completionContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((p) => (p && typeof p === "object" ? ((p as Record<string, unknown>).text as unknown) : null))
      .filter((t): t is string => typeof t === "string")
      .join("");
  }
  return "";
}

/** Parse a tool-call `arguments` value — JSON string (OpenAI) or a real object
 *  (Workers AI binding: `response.tool_calls[].arguments` is an object).
 *  Anything else resolves to {} so a malformed call never crashes the loop. */
function argsToObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return {};
}

/**
 * Resolve a `tool_calls` array into concrete calls, accepting BOTH wire shapes:
 *  - Workers AI binding: `[{ name, arguments }]` (arguments object or JSON string)
 *  - OpenAI chat-completions: `[{ id, function: { name, arguments } }]`
 * Empty when the array carries nothing parseable.
 */
function parseToolCalls(calls: unknown): AiToolCall[] {
  if (!Array.isArray(calls)) return [];
  const out: AiToolCall[] = [];
  for (const c of calls) {
    if (!c || typeof c !== "object") continue;
    const o = c as Record<string, unknown>;
    const fn = o.function && typeof o.function === "object" ? (o.function as Record<string, unknown>) : undefined;
    const name = typeof fn?.name === "string" && fn.name ? fn.name : typeof o.name === "string" ? o.name : "";
    if (!name) continue;
    const rawArgs = fn ? fn.arguments : o.arguments;
    out.push({ name, args: argsToObject(rawArgs) });
  }
  return out;
}

/** Extract OpenAI chat-completions streaming `delta.tool_calls` fragments
 *  (`[{ index, function: { name, arguments } }]`), each a piece of a real call. */
function parseStreamToolDeltas(calls: unknown): Array<{ index: number; name?: string; args?: string }> {
  if (!Array.isArray(calls)) return [];
  const out: Array<{ index: number; name?: string; args?: string }> = [];
  for (const c of calls) {
    if (!c || typeof c !== "object") continue;
    const o = c as Record<string, unknown>;
    const index = typeof o.index === "number" ? o.index : out.length;
    if (o.function && typeof o.function === "object") {
      const f = o.function as Record<string, unknown>;
      out.push({
        index,
        ...(typeof f.name === "string" && f.name ? { name: f.name } : {}),
        ...(typeof f.arguments === "string" ? { args: f.arguments } : {}),
      });
    }
  }
  return out;
}

/** Read the model's reasoning field from an OpenAI-compat message/delta object. */
function completionReasoning(holder: Record<string, unknown> | undefined, key?: "reasoning" | "reasoning_content"): string {
  if (!holder) return "";
  return completionContent(holder[key ?? "reasoning"]) || completionContent(holder.reasoning_content) || completionContent(holder.reasoning);
}

/** Build the right request body for a model's wire interface. */
async function buildCompletionPayload(
  profile: WorkersAiProfile,
  prompt: string,
  temperature: number | undefined,
  maxTokens: number,
  images: MediaRef[] | undefined,
  mediaResolver?: MediaResolver,
  tools?: readonly NativeToolDef[],
  toolChoice?: "auto" | "required" | "none",
): Promise<{ payload: Record<string, unknown>; toolsAttached: boolean }> {
  const base: Record<string, unknown> = { temperature: temperature ?? 0.7, max_tokens: maxTokens };
  // Tools ride on the messages form only (the `prompt:` form has no chat stack),
  // and ONLY for models whose serving layer verifies function calling. Attaching
  // `tools` to a model that rejects the param would 5006 the whole turn, so the
  // gate is the catalog-verified `toolCalling` flag, not the response shape.
  if (profile.wire === "native-text") return { payload: { ...base, prompt }, toolsAttached: false };
  const payload: Record<string, unknown> = {
    ...base,
    messages: [{ role: "user", content: await workersAiUserContent(prompt, images, mediaResolver) }],
  };
  if (profile.toolCalling && tools && tools.length) {
    payload.tools = tools.map((t) => ({
      type: "function",
      function: {
        name: t.name,
        ...(t.description ? { description: t.description } : {}),
        ...(t.parameters ? { parameters: t.parameters } : { parameters: { type: "object", properties: {} } }),
      },
    }));
    // `tool_choice` (`auto`/`required`/`none`) is only forwarded on the
    // OpenAI-compat wire where the API documents it (`cloudflare/ai#560`); the
    // native bindings (qwen3/hermes) default to auto and reject the field.
    if (toolChoice && profile.wire === "chat-completions") {
      payload.tool_choice = toolChoice;
    }
  }
  // gemma-4/kimi-k2.6 default-enable thinking; pin it off so the answer (and
  // its spoken audio) start right away instead of spending the budget on hidden
  // CoT — each family uses its own knob (enable_thinking vs thinking).
  if (profile.thinkingByDefault) {
    payload.chat_template_kwargs = { [profile.thinkingKey ?? "enable_thinking"]: false };
  }
  return { payload, toolsAttached: !!(profile.toolCalling && tools && tools.length) };
}

/** Parse a non-streaming completion result into text + CoT, per wire interface. */
function parseCompletion(result: unknown, profile: WorkersAiProfile): { text: string; reasoning: string; usage: unknown; toolCalls: AiToolCall[] } {
  const asText = (v: unknown): string | string[] | undefined => v as string | string[] | undefined;
  const raw = result as Record<string, unknown>;
  const usage = raw.usage ?? {};
  if (profile.wire === "chat-completions") {
    const choice = (raw.choices as Array<Record<string, unknown>> | undefined)?.[0];
    const message = (choice?.message as Record<string, unknown> | undefined) ?? {};
    const text = completionContent(message.content) || completionReasoning(message, profile.reasoningKey) || normalizeText(asText(raw.response) ?? asText(raw.text));
    return {
      text,
      reasoning: completionReasoning(message, profile.reasoningKey) || normalizeText(asText(raw.reasoning)),
      usage,
      // Both wire shapes in one net: `message.tool_calls` (OpenAI) is the norm
      // on choices responses, `raw.tool_calls` (Workers binding) is the norm on
      // native function-calling models (hermes, qwen3).
      toolCalls: parseToolCalls(message.tool_calls ?? raw.tool_calls),
    };
  }
  return { text: normalizeText(asText(raw.response) ?? asText(raw.text) ?? asText(raw.reasoning)), reasoning: normalizeText(asText(raw.reasoning)), usage, toolCalls: parseToolCalls(raw.tool_calls) };
}

async function callOpenAI(model: string, prompt: string, temperature: number | undefined, apiKey: string, maxTokens: number, signal?: AbortSignal, images?: MediaRef[], mediaResolver?: MediaResolver) {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model: model.replace(/^openai\//, ""), messages: [{ role: "user", content: await openAiUserContent(prompt, images, mediaResolver) }], temperature: temperature ?? 0.7, max_completion_tokens: maxTokens }),
    signal,
  });
  if (!res.ok) throw new Error(`OpenAI ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { choices: { message: { content: string } }[]; usage?: unknown };
  return { text: data.choices[0]?.message?.content ?? "", usage: data.usage as never };
}

async function callClaude(model: string, prompt: string, temperature: number | undefined, apiKey: string, maxTokens: number, signal?: AbortSignal, images?: MediaRef[], mediaResolver?: MediaResolver) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: model.replace(/^claude\//, ""), max_tokens: maxTokens, messages: [{ role: "user", content: await claudeUserContent(prompt, images, mediaResolver) }], temperature: temperature ?? 0.7 }),
    signal,
  });
  if (!res.ok) throw new Error(`Claude ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { content: { text: string }[]; usage?: unknown };
  return { text: data.content[0]?.text ?? "", usage: data.usage as never };
}

async function callGemini(model: string, prompt: string, temperature: number | undefined, apiKey: string, maxTokens: number, signal?: AbortSignal, images?: MediaRef[], mediaResolver?: MediaResolver) {
  const key = model.replace(/^gemini\//, "");
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${key}:generateContent?key=${apiKey}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ contents: [await geminiContents(prompt, images, mediaResolver)], generationConfig: { temperature: temperature ?? 0.7, maxOutputTokens: maxTokens } }),
    signal,
  });
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { candidates: { content: { parts: { text: string }[] } }[]; usageMetadata?: unknown };
  return { text: data.candidates[0]?.content?.parts[0]?.text ?? "", usage: data.usageMetadata as never };
}

// ---- Vision (spec §2.3) ------------------------------------------------------

/** Strip a `data:...;base64,` prefix, leaving raw base64 bytes. */
function stripDataPrefix(b64: string): string {
  if (b64.startsWith("data:")) {
    const comma = b64.indexOf(",");
    if (comma >= 0) return b64.slice(comma + 1);
  }
  return b64;
}

/** Pull the mime type out of a `data:image/png;base64,...` URI, if any. */
function mimeFromDataUri(uri: string): string | undefined {
  if (!uri.startsWith("data:")) return undefined;
  const semi = uri.indexOf(";");
  return semi > 5 ? uri.slice(5, semi) : undefined;
}

/** Resolve a `MediaRef` to raw base64 + mime (downloads when only a URL is given). */
async function toBase64(ref: MediaRef, mediaResolver?: MediaResolver): Promise<{ b64: string; mime: string }> {
  if (ref.base64) {
    return { b64: stripDataPrefix(ref.base64), mime: ref.mimeType ?? mimeFromDataUri(ref.base64) ?? "image/png" };
  }
  if (ref.url && !ref.url.startsWith("data:")) {
    // Engine-owned media (`/media/{key}`) can't be refetched from inside a
    // Workflow run by URL — resolve it from R2 first when a resolver is wired.
    if (mediaResolver) {
      const resolved = await mediaResolver(ref.url);
      if (resolved) return resolved;
    }
    // A relative engine proxy ref that the resolver couldn't back is a broken
    // attachment — never hand a bare `/media/...` path to fetch (it throws
    // `Invalid URL`); surface a diagnostic error instead.
    if (ref.url.startsWith("/")) {
      throw new Error(`Unable to load image for vision: relative media URL "${ref.url}" has no R2 object backing it`);
    }
    const res = await fetch(ref.url, { redirect: "follow" });
    if (!res.ok) throw new Error(`Unable to load image for vision: ${ref.url} (${res.status})`);
    const buffer = await res.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    const b64 = btoa(binary);
    return { b64, mime: ref.mimeType ?? res.headers.get("content-type") ?? "image/png" };
  }
  throw new Error("Image reference for vision needs base64 data or a fetchable URL");
}

/** Resolves an engine `/media/{key}` URL to bytes straight from R2 (no HTTP round-trip). */
export type MediaResolver = (url: string) => Promise<{ b64: string; mime: string } | null>;

export function r2MediaResolver(bucket: R2Bucket): MediaResolver {
  return async (url) => {
    const mark = "/media/";
    const idx = url.indexOf(mark);
    if (idx < 0) return null;
    try {
      const key = decodeURIComponent(url.slice(idx + mark.length));
      if (!key) return null;
      const object = await bucket.get(key);
      if (!object) return null;
      const buffer = await object.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = "";
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
      return { b64: btoa(binary), mime: object.httpMetadata?.contentType ?? "image/png" };
    } catch {
      return null;
    }
  };
}

// ---- Image generation (spec §4) ---------------------------------------------

/**
 * Decode a (possibly `data:`-URI-prefixed) base64 string into raw bytes.
 * Some generators (e.g. FLUX.1) emit `data:image/jpeg;charset=utf-8;base64,<…>`;
 * stripping the prefix before `atob` keeps every shape decodable.
 */
function b64ToBytes(b64: string): Uint8Array {
  const raw = stripDataPrefix(b64);
  const binary = atob(raw);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Base64 payload (validating charset + a minimum length so `"false"`-like
 *  short strings never decode into junk image bytes). A `data:` URI prefix (e.g.
 *  `data:image/jpeg;charset=utf-8;base64,<…>`) is tolerated via `stripDataPrefix`. */
function isLikelyB64(value: string): boolean {
  const raw = stripDataPrefix(value);
  return raw.length >= 8 && /^[A-Za-z0-9+/=\s]+$/.test(raw);
}

/** Turn a base64 string (data URI or raw bytes) into a decoded image. */
function b64ToImage(b64: string): { bytes: ArrayBuffer; contentType: string } {
  const mime = mimeFromDataUri(b64) ?? "image/png";
  return { bytes: b64ToBytes(b64).buffer as ArrayBuffer, contentType: mime };
}

/** Drain a ReadableStream into one ArrayBuffer (SDXL's binary output). */
async function streamToArrayBuffer(stream: ReadableStream): Promise<ArrayBuffer> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      size += value.byteLength;
    }
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out.buffer as ArrayBuffer;
}

/**
 * Recursively salvage a base64-encoded image out of ANY binding/API result
 * shape: `{ image }` (FLUX.1/FLUX.2), `{ image_base64 }` (legacy), OpenAI's
 * `{ data: [{ b64_json }] }`, Gemini `inlineData`, and Imagen-style
 * `predictions[].bytesBase64Encoded`. Depth-capped so cyclic JSON can't loop.
 */
function parseB64Image(value: unknown, depth: number): { bytes: ArrayBuffer; contentType: string } | null {
  if (value == null || depth > 4) return null;
  if (typeof value === "string") {
    return isLikelyB64(value) ? b64ToImage(value) : null;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = parseB64Image(entry, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    for (const key of ["image", "image_base64", "b64_json", "result", "bytesBase64Encoded"]) {
      const v = o[key];
      if (typeof v === "string" && isLikelyB64(v)) return b64ToImage(v);
    }
    // OpenAI edits/generations: `data` may be `[{ b64_json | url }]`.
    const data = o.data;
    if (Array.isArray(data)) {
      const found = parseB64Image(data, depth + 1);
      if (found) return found;
    }
    // Gemini `candidates[].content.parts[].inlineData.{mimeType,data}`
    for (const key of Object.keys(o)) {
      const found = parseB64Image(o[key], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/** Normalize a Workers AI generator binding result into image bytes. */
async function bytesFromGenResult(result: unknown, model: string): Promise<{ bytes: ArrayBuffer; contentType: string }> {
  if (result instanceof ArrayBuffer) return { bytes: result, contentType: "image/png" };
  if (result instanceof Uint8Array) return { bytes: result.buffer as ArrayBuffer, contentType: "image/png" };
  // SDXL-Lightning returns a binary ReadableStream from the binding.
  if (result instanceof ReadableStream) {
    return { bytes: await streamToArrayBuffer(result), contentType: "image/png" };
  }
  if (result instanceof Blob) {
    return { bytes: await result.arrayBuffer(), contentType: result.type || "image/png" };
  }
  if (typeof (result as { arrayBuffer?: unknown })?.arrayBuffer === "function") {
    return {
      bytes: await (result as Response).arrayBuffer(),
      contentType: (result as Response).headers?.get?.("content-type") ?? "image/png",
    };
  }
  const salvaged = parseB64Image(result, 0);
  if (salvaged) return salvaged;
  throw new Error(`Image generator '${model}' returned an unexpected response format`);
}

/** Convert a resolved reference image into a multipart form-data Blob. */
async function b64ToBlob(ref: MediaRef, mediaResolver?: MediaResolver): Promise<Blob> {
  const { b64, mime } = await toBase64(ref, mediaResolver);
  return new Blob([new Uint8Array(b64ToBytes(b64))], { type: mime });
}

/**
 * Build the FLUX.2 [dev/klein] multipart form-data payload. This model family
 * REQUIRES multipart input even for a prompt-only request, and accepts up to 4
 * reference images as `input_image_0..3` (the `AI` binding repackages the form
 * as a `{ body: ReadableStream, contentType }` pair).
 */
async function flux2Multipart(
  prompt: string,
  images: MediaRef[] | undefined,
  mediaResolver?: MediaResolver,
): Promise<{ body: ReadableStream; contentType: string }> {
  const form = new FormData();
  form.append("prompt", prompt);
  if (images) {
    const refs = images.slice(0, 4);
    for (let i = 0; i < refs.length; i++) {
      form.append(`input_image_${i}`, await b64ToBlob(refs[i]!, mediaResolver), `ref${i}`);
    }
  }
  const formRequest = new Request("https://flenq.invalid/flux2", { method: "POST", body: form });
  return {
    body: formRequest.body as ReadableStream,
    contentType: formRequest.headers.get("content-type") ?? "multipart/form-data",
  };
}

/** OpenAI content blocks: image_url entries then a trailing text block. */
async function openAiUserContent(prompt: string, images?: MediaRef[], mediaResolver?: MediaResolver): Promise<unknown> {
  if (!images || images.length === 0) return prompt;
  const blocks: unknown[] = [];
  for (const ref of images) {
    const { b64, mime } = await toBase64(ref, mediaResolver);
    blocks.push({ type: "image_url", image_url: { url: `data:${mime};base64,${b64}` } });
  }
  blocks.push({ type: "text", text: prompt });
  return blocks;
}

/** Claude content: image source blocks (base64) then a trailing text block. */
async function claudeUserContent(prompt: string, images?: MediaRef[], mediaResolver?: MediaResolver): Promise<unknown> {
  if (!images || images.length === 0) return prompt;
  const blocks: unknown[] = [];
  for (const ref of images) {
    const { b64, mime } = await toBase64(ref, mediaResolver);
    blocks.push({ type: "image", source: { type: "base64", media_type: mime, data: b64 } });
  }
  blocks.push({ type: "text", text: prompt });
  return blocks;
}

/** Gemini parts: inline_data entries then a trailing text part. */
async function geminiParts(prompt: string, images?: MediaRef[], mediaResolver?: MediaResolver): Promise<unknown[]> {
  const parts: unknown[] = [];
  if (images) {
    for (const ref of images) {
      const { b64, mime } = await toBase64(ref, mediaResolver);
      parts.push({ inline_data: { mime_type: mime, data: b64 } });
    }
  }
  parts.push({ text: prompt });
  return parts;
}

async function geminiContents(prompt: string, images?: MediaRef[], mediaResolver?: MediaResolver): Promise<unknown> {
  return { parts: await geminiParts(prompt, images, mediaResolver) };
}

/** Workers AI content for chat-form models: image_url blocks then a text block. */
async function workersAiUserContent(prompt: string, images?: MediaRef[], mediaResolver?: MediaResolver): Promise<unknown> {
  if (!images || images.length === 0) return prompt;
  const blocks: unknown[] = [];
  for (const ref of images) {
    const { b64, mime } = await toBase64(ref, mediaResolver);
    blocks.push({ type: "image_url", image_url: { url: `data:${mime};base64,${b64}` } });
  }
  blocks.push({ type: "text", text: prompt });
  return blocks;
}

export function workersAiAdapter(
  ai: Ai,
  gatewayId?: string,
  options: { cacheTtl?: number; skipCache?: boolean; mediaResolver?: MediaResolver } = {},
): AiAdapter {
  return {
    async generate({ model, prompt, temperature, maxOutputTokens, images, visionModel, visionApiKey, tools, toolChoice, signal }) {
      if (!model) throw new Error("AI block requires a model");
      // BYOK: if model is not a Workers AI @cf/ model, treat provider prefix as external
      const provider = model.split("/")[0];
      if (provider === "openai" || provider === "claude" || provider === "gemini" || provider === "replicate") {
        throw new Error(`BYOK provider '${provider}' requires an API key — add it in Settings -> Secrets as ${provider.toUpperCase()}_API_KEY and select the model via the BYOK provider dropdown`);
      }
      // Vision: swap a text `@cf/` model to the vision model when images are attached.
      // A block-level `visionModel` override (or "none") wins over the default swap.
      const effModel = visionModelFor(model, images, visionModel) ?? model;
      // Standalone BYOK vision (spec §5.7): the pinned vision model carries its
      // own provider namespace, so the image turn for that turn goes to that
      // provider's adapter with its own key — never through the AI binding.
      if (images && images.length > 0) {
        const vp = effModel.split("/")[0];
        if (vp === "openai" || vp === "claude" || vp === "gemini" || vp === "replicate") {
          if (!visionApiKey) {
            throw new Error(`Standalone vision model '${effModel}' requires an API key — pick the agent's "Vision API key" field (Settings -> Secrets), or set ${vp.toUpperCase()}_API_KEY`);
          }
          return byokAdapter(visionApiKey, { mediaResolver: options.mediaResolver }).generate({ provider: vp, model: effModel, prompt, temperature, maxOutputTokens, images, signal });
        }
      }
      return runWithBudget(effModel, prompt, maxOutputTokens, async (budget) => {
        const profile = profileFor(effModel);
        // Send `tools`/`tool_choice` first; if the serving layer rejects them
        // (a model that catalog-claims function calling but rejects the binding
        // param), retry ONCE without tools so the text ReAct transcript still
        // carries the turn — a client bug must never hard-fail the request.
        const attempt = async (sendTools: boolean) => {
          const built = await buildCompletionPayload(profile, prompt, temperature, budget.maxTokens, images, options.mediaResolver, sendTools ? tools : undefined, sendTools ? toolChoice : undefined);
          const result = (await ai.run(effModel as string, built.payload as never, {
            ...(gatewayId ? { gateway: { id: gatewayId, cacheTtl: options.cacheTtl, skipCache: options.skipCache } } : {}),
            ...(signal ? { signal } : {}),
          })) as unknown;
          const parsed = parseCompletion(result, profile);
          return {
            text: parsed.text,
            reasoning: parsed.reasoning,
            usage: parsed.usage as { inputTokens?: number; outputTokens?: number },
            ...(parsed.toolCalls.length ? { toolCalls: parsed.toolCalls } : {}),
          };
        };
        try {
          return await attempt(true);
        } catch (err) {
          // Retry tools-off only when tools were actually destined for a
          // function-calling model (the only case a schema rejection can occur);
          // erroring tools-off attempts are rethrown as-is.
          if (tools && tools.length && profileFor(effModel).toolCalling) {
            return await attempt(false);
          }
          throw err;
        }
      });
    },
    async generateImage({ model, prompt, negativePrompt, images, signal, apiKey }) {
      const provider = model.split("/")[0];
      if (provider === "openai" || provider === "gemini") {
        if (!apiKey) {
          throw new Error(
            `BYOK image provider '${provider}' requires an API key — pick the block's "API key" field in the inspector (Settings -> Secrets), or add it as ${provider.toUpperCase()}_API_KEY`,
          );
        }
        const byok = byokAdapter(apiKey, { mediaResolver: options.mediaResolver });
        return byok.generateImage!({ model, prompt, negativePrompt, images, signal });
      }
      if (provider === "claude" || provider === "replicate") {
        throw new Error(`Image generation unsupported for BYOK provider '${provider}' — use openai or gemini`);
      }
      const opts = {
        ...(gatewayId ? { gateway: { id: gatewayId, cacheTtl: options.cacheTtl, skipCache: options.skipCache } } : {}),
        ...(signal ? { signal } : {}),
      };
      // FLUX.2 [dev / klein-4b / klein-9b]: multipart form-data input (required
      // even for a prompt-only request). Reference images ride along as
      // `input_image_0..3`. Output is `{ image: base64 }`.
      if (model.includes("flux-2")) {
        const multipart = await flux2Multipart(prompt, images, options.mediaResolver);
        const result = (await ai.run(model, { multipart } as never, opts)) as unknown;
        return bytesFromGenResult(result, model);
      }
      // SDXL Lightning: JSON input; img2img via `image_b64`; the binding hands
      // back a binary ReadableStream (not a JSON object).
      if (model.includes("stable-diffusion-xl")) {
        const payload: Record<string, unknown> = { prompt };
        if (negativePrompt) payload.negative_prompt = negativePrompt;
        if (images && images.length > 0) {
          const { b64 } = await toBase64(images[0]!, options.mediaResolver);
          payload.image_b64 = b64;
        }
        const result = (await ai.run(model, payload as never, opts)) as unknown;
        return bytesFromGenResult(result, model);
      }
      // FLUX.1 Schnell: JSON `{ prompt }` → `{ image: base64 }` (JPEG). The
      // binding rejects any extra field (`/seed`, `/negative_prompt`) with a
      // 5006 schema error, and reference images are unsupported.
      const result = (await ai.run(model, { prompt } as never, opts)) as unknown;
      return bytesFromGenResult(result, model);
    },
    async *generateStream({ model, prompt, temperature, maxOutputTokens, images, visionModel, visionApiKey, tools, toolChoice, signal }) {
      if (!model) throw new Error("AI block requires a model");
      const provider = model.split("/")[0];
      if (provider === "openai" || provider === "claude" || provider === "gemini" || provider === "replicate") {
        throw new Error(`Streaming unsupported for BYOK provider '${provider}' — use a Workers AI @cf/ model for streaming`);
      }
      const effModel = visionModelFor(model, images, visionModel) ?? model;
      if (images && images.length > 0) {
        const vp = effModel.split("/")[0];
        if (vp === "openai" || vp === "claude" || vp === "gemini" || vp === "replicate") {
          if (!visionApiKey) {
            throw new Error(`Standalone vision model '${effModel}' requires an API key — pick the agent's "Vision API key" field (Settings -> Secrets), or set ${vp.toUpperCase()}_API_KEY`);
          }
          yield* byokAdapter(visionApiKey, { mediaResolver: options.mediaResolver }).generateStream!({ provider: vp, model: effModel, prompt, temperature, maxOutputTokens, images, signal });
          return;
        }
      }
      let stream;
      try {
        stream = await runWithBudget(effModel, prompt, maxOutputTokens, (budget) => {
          const profile = profileFor(effModel);
          return buildCompletionPayload(profile, prompt, temperature, budget.maxTokens, images, options.mediaResolver, tools, toolChoice).then((built) =>
            ai.run(effModel as string, { ...built.payload, stream: true } as never, {
              ...(gatewayId ? { gateway: { id: gatewayId, cacheTtl: options.cacheTtl, skipCache: options.skipCache } } : {}),
              ...(signal ? { signal } : {}),
            }),
          );
        });
      } catch (err) {
        // Same tools-off fallback as `generate`: a binding that rejects the
        // `tools` param must degrade to the text stream, never hard-fail.
        if (tools && tools.length && profileFor(effModel).toolCalling) {
          stream = await runWithBudget(effModel, prompt, maxOutputTokens, (budget) => {
            const profile = profileFor(effModel);
            return buildCompletionPayload(profile, prompt, temperature, budget.maxTokens, images, options.mediaResolver).then((built) =>
              ai.run(effModel as string, { ...built.payload, stream: true } as never, {
                ...(gatewayId ? { gateway: { id: gatewayId, cacheTtl: options.cacheTtl, skipCache: options.skipCache } } : {}),
                ...(signal ? { signal } : {}),
              }),
            );
          });
        } else {
          throw err;
        }
      }
      const iter = stream as unknown as AsyncIterable<unknown>;
      let lastReasoningLen = 0;
      let loggedChunk = false;
      // Accumulated function calls for the whole stream. Two sources:
      //   - top-level `raw.tool_calls` (Workers binding, complete calls) — set
      //     outright when present;
      //   - OpenAI chat-completions `delta.tool_calls` fragments (per index) —
      //     stitched until the terminal chunk, then finalized via `finalizeDeltas`.
      let streamToolCalls: AiToolCall[] = [];
      // Once the completed call set has been emitted the executor has what it
      // needs; a later terminal chunk must not re-emit the same array. The FIRST
      // chunk that completes the calls (top-level Workers `tool_calls`, or the
      // terminal chunk that finalizes OpenAI style fragments) carries them.
      let callsEmitted = false;
      const haveNewCalls = (): boolean => streamToolCalls.length > 0 && !callsEmitted;
      const deltaBuf = new Map<number, { name?: string; args?: string }>();
      const finalizeDeltas = (): AiToolCall[] => {
        const out: AiToolCall[] = [];
        for (const [, frag] of [...deltaBuf.entries()].sort((a, b) => a[0] - b[0])) {
          if (!frag.name) continue;
          out.push({ name: frag.name, args: argsToObject(frag.args ?? "{}") });
        }
        return out;
      };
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
          // Array-of-token-objects form: qwen/kimi style wires stream text-only,
          // so tool calls (if any) ride inside the RESPONSE text as Hermes JSON.
          // Probe once to learn the real item shape before deciding the call path.
          if (Array.isArray(raw) && raw.length > 0) {
            const item = raw[0] as Record<string, unknown> | undefined;
            const assembled = extractStreamText(raw);
            console.log(
              `[ai] array-form itemKeys=${item ? Object.keys(item).join(",") : "?"} items=${raw.length} hasHermesCall=${/tool_calls|tool_call|{"name"/.test(assembled)} carriesProse=${assembled.length > 0} model=${model}`,
            );
          }
        }
        // Function-call bookkeeping (see above).
        if (raw && typeof raw === "object") {
          const o = raw as Record<string, unknown>;
          const choice = (o.choices as Array<Record<string, unknown>> | undefined)?.[0];
          const delta = (choice?.delta as Record<string, unknown> | undefined) ?? {};
          const deltas = parseStreamToolDeltas((delta as { tool_calls?: unknown }).tool_calls);
          for (const d of deltas) {
            const cur = deltaBuf.get(d.index) ?? { name: undefined, args: "" };
            deltaBuf.set(d.index, { name: d.name ?? cur.name, args: `${cur.args ?? ""}${d.args ?? ""}` });
          }
          const completeCalls = parseToolCalls(o.tool_calls);
          if (completeCalls.length) streamToolCalls = completeCalls;
        }
        const finish = getStreamFinish(raw);
        if (finish) {
          // The terminal chunk finalizes any OpenAI-style delta fragments.
          if (deltaBuf.size > 0) {
            const finalized = finalizeDeltas();
            if (finalized.length) streamToolCalls = finalized;
          }
          yield { finish, ...(streamToolCalls.length && !callsEmitted ? { toolCalls: [...streamToolCalls] } : {}) };
          callsEmitted = true;
        }
        const delta = extractStreamText(raw);
        if (delta) yield { delta, text: delta };
        const reasoning = extractStreamReasoning(raw);
        if (reasoning && reasoning.length > lastReasoningLen) {
          yield { reasoningDelta: reasoning.slice(lastReasoningLen), reasoning };
          lastReasoningLen = reasoning.length;
        }
        // A non-terminal chunk may carry complete top-level `tool_calls` (the
        // Workers binding shape) with no finish marker — surface them immediately.
        if (haveNewCalls()) {
          callsEmitted = true;
          yield { toolCalls: [...streamToolCalls] };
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
 * (fixes AiError 8007), and parses any still-arriving context-limit error (both
 * the Anthropic/OpenAI "maximum context length is X" form and the Workers AI
 * "…exceeded this model context window limit (X)" form) to learn the model's
 * REAL limits and retry ONCE with the corrected budget. The retry trusts the
 * provider's own input count — never the estimate that already failed — so the
 * corrected request is guaranteed to fit.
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
    if (parsed && parsed.context > 0) {
      // Authoritative input from the provider's own error: either an explicit
      // input count (Anthropic/OpenAI) or, for the Workers AI total, whatever
      // we sent minus our max_tokens.
      const input =
        parsed.inputTokens && parsed.inputTokens > 0
          ? parsed.inputTokens
          : parsed.totalTokens && parsed.totalTokens > 0 && budget.maxTokens > 0
            ? parsed.totalTokens - budget.maxTokens
            : 0;
      if (parsed.context !== known || input > 0) {
        contextOverride.set(model, parsed.context);
        const retry = budgetMaxTokens(model, requested ?? maxOutputTokensFor(model), prompt, parsed.context, input);
        return await run(retry);
      }
    }
    throw err;
  }
}

export function byokAdapter(apiKey: string, options: { mediaResolver?: MediaResolver } = {}): AiAdapter {
  const mediaResolver = options.mediaResolver;
  return {
    async generate({ model, prompt, temperature, maxOutputTokens, images, signal }) {
      if (!model) throw new Error("BYOK requires a model");
      return runWithBudget(model, prompt, maxOutputTokens, ({ maxTokens }) => {
        const provider = model.split("/")[0];
        if (provider === "openai") return callOpenAI(model, prompt, temperature, apiKey, maxTokens, signal, images, mediaResolver);
        if (provider === "claude") return callClaude(model, prompt, temperature, apiKey, maxTokens, signal, images, mediaResolver);
        if (provider === "gemini") return callGemini(model, prompt, temperature, apiKey, maxTokens, signal, images, mediaResolver);
        throw new Error(`Unknown BYOK provider for model '${model}'`);
      });
    },
    async *generateStream({ model, prompt, temperature, maxOutputTokens, images, signal }) {
      if (!model) throw new Error("BYOK requires a model");
      yield* await runWithBudget(model, prompt, maxOutputTokens, async ({ maxTokens }) => {
        const provider = model.split("/")[0];
        if (provider === "openai") return streamOpenAI(model, prompt, temperature, apiKey, maxTokens, signal, images, mediaResolver);
        if (provider === "claude") return streamClaude(model, prompt, temperature, apiKey, maxTokens, signal, images, mediaResolver);
        if (provider === "gemini") return streamGemini(model, prompt, temperature, apiKey, maxTokens, signal, images, mediaResolver);
        throw new Error(`Streaming unsupported for BYOK provider '${provider}' — use openai, claude, or gemini`);
      });
    },
    async generateImage({ model, prompt, images, signal }) {
      if (!model) throw new Error("BYOK requires a model");
      const provider = model.split("/")[0];
      if (provider === "openai") {
        return generateOpenAiImage(model.replace(/^openai\//, ""), prompt, images, apiKey, mediaResolver, signal);
      }
      if (provider === "gemini") {
        return generateGeminiImage(model.replace(/^gemini\//, ""), prompt, images, apiKey, mediaResolver, signal);
      }
      throw new Error(`BYOK image generation unsupported for provider '${provider}' — use openai or gemini`);
    },
  };
}

/**
 * OpenAI `gpt-image-*` generation (spec §4, BYOK). Text-only → the images
 * `generations` endpoint (JSON); with reference images → the `edits` endpoint
 * (multipart form-data, one `image` file per reference). Both return
 * `{ data: [{ b64_json }] }`; URLs (rare) are downloaded as a fallback.
 */
async function generateOpenAiImage(
  model: string,
  prompt: string,
  images: MediaRef[] | undefined,
  apiKey: string,
  mediaResolver: MediaResolver | undefined,
  signal?: AbortSignal,
): Promise<{ bytes: ArrayBuffer; contentType: string }> {
  if (!images || images.length === 0) {
    const res = await fetch("https://api.openai.com/v1/images/generations", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, prompt, n: 1 }),
      signal,
    });
    if (!res.ok) throw new Error(`OpenAI images ${res.status}: ${await res.text()}`);
    const data = (await res.json()) as unknown;
    return openAiImageFromData(data, model);
  }
  const form = new FormData();
  form.append("model", model);
  form.append("prompt", prompt);
  form.append("n", "1");
  for (let i = 0; i < images.length; i++) {
    const { b64, mime } = await toBase64(images[i]!, mediaResolver);
    form.append("image", new Blob([new Uint8Array(b64ToBytes(b64))], { type: mime }), `ref${i}`);
  }
  const res = await fetch("https://api.openai.com/v1/images/edits", {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}` },
    body: form,
    signal,
  });
  if (!res.ok) throw new Error(`OpenAI images edit ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as unknown;
  return openAiImageFromData(data, model);
}

/** Pull the first generated image out of an OpenAI Images response. */
async function openAiImageFromData(data: unknown, model: string): Promise<{ bytes: ArrayBuffer; contentType: string }> {
  const entries = Array.isArray((data as { data?: unknown })?.data) ? (data as { data: unknown[] }).data : [];
  for (const entry of entries) {
    if (entry && typeof entry === "object") {
      const b64 = (entry as Record<string, unknown>).b64_json;
      if (typeof b64 === "string" && isLikelyB64(b64)) {
        return { bytes: b64ToBytes(b64).buffer as ArrayBuffer, contentType: "image/png" };
      }
    }
  }
  for (const entry of entries) {
    if (entry && typeof entry === "object") {
      const url = (entry as Record<string, unknown>).url;
      if (typeof url === "string") {
        const res = await fetch(url, { redirect: "follow" });
        if (!res.ok) throw new Error(`OpenAI image download ${res.status}`);
        return { bytes: await res.arrayBuffer(), contentType: res.headers.get("content-type") ?? "image/png" };
      }
    }
  }
  throw new Error(`OpenAI image model '${model}' returned no image data`);
}

/**
 * Gemini Nano Banana image generation (spec §4, BYOK). One `generateContent`
 * call with `responseModalities: ["IMAGE"]`; reference images are inline_data
 * parts (up to the model's multi-image budget) so a reference image = edit.
 * Output lives in `candidates[0].content.parts[].inlineData.{mimeType,data}`.
 */
async function generateGeminiImage(
  model: string,
  prompt: string,
  images: MediaRef[] | undefined,
  apiKey: string,
  mediaResolver: MediaResolver | undefined,
  signal?: AbortSignal,
): Promise<{ bytes: ArrayBuffer; contentType: string }> {
  const parts: unknown[] = [];
  if (images) {
    for (const ref of images) {
      const { b64, mime } = await toBase64(ref, mediaResolver);
      parts.push({ inline_data: { mime_type: mime, data: b64 } });
    }
  }
  parts.push({ text: prompt });
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "1:1" } },
    }),
    signal,
  });
  if (!res.ok) throw new Error(`Gemini image ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { candidates?: { content?: { parts?: { inlineData?: { mimeType?: string; data?: string }; text?: string }[] } }[] };
  const partsOut = data.candidates?.[0]?.content?.parts ?? [];
  const imagePart = partsOut.find((p) => p?.inlineData?.data);
  if (imagePart?.inlineData?.data) {
    return {
      bytes: b64ToBytes(imagePart.inlineData.data).buffer as ArrayBuffer,
      contentType: imagePart.inlineData.mimeType ?? "image/png",
    };
  }
  const text = partsOut.map((p) => p.text).filter(Boolean).join(" ");
  throw new Error(`Gemini image model '${model}' returned no image${text ? ` — model said: ${text.slice(0, 300)}` : ""}`);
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
  images?: MediaRef[],
  mediaResolver?: MediaResolver,
): AsyncGenerator<{ delta?: string; reasoningDelta?: string; finish?: string }> {
  yield* streamViaSSE("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: model.replace(/^openai\//, ""),
      messages: [{ role: "user", content: await openAiUserContent(prompt, images, mediaResolver) }],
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
  images?: MediaRef[],
  mediaResolver?: MediaResolver,
): AsyncGenerator<{ delta?: string; reasoningDelta?: string; finish?: string }> {
  yield* streamViaSSE("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model: model.replace(/^claude\//, ""),
      max_tokens: maxTokens,
      messages: [{ role: "user", content: await claudeUserContent(prompt, images, mediaResolver) }],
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
  images?: MediaRef[],
  mediaResolver?: MediaResolver,
): AsyncGenerator<{ delta?: string; reasoningDelta?: string; finish?: string }> {
  const key = model.replace(/^gemini\//, "");
  yield* streamViaSSE(
    `https://generativelanguage.googleapis.com/v1beta/models/${key}:streamGenerateContent?alt=sse&key=${apiKey}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ contents: [await geminiContents(prompt, images, mediaResolver)], generationConfig: { temperature: temperature ?? 0.7, maxOutputTokens: maxTokens } }),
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
  // OpenAI-compat chat form: choices[].delta.content (string or content parts)
  // — some non-streaming payloads and some stream chunks put it on
  // choices[].message.content instead.
  const choices = o.choices;
  if (Array.isArray(choices)) {
    const choice = choices[0] as Record<string, unknown> | undefined;
    const fromDelta = completionContent((choice?.delta as Record<string, unknown> | undefined)?.content);
    if (fromDelta) return fromDelta;
    const fromMessage = completionContent((choice?.message as Record<string, unknown> | undefined)?.content);
    if (fromMessage) return fromMessage;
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
  if (delta) {
    const dr = completionReasoning(delta);
    if (dr) return dr;
  }
  const fromMsg = completionReasoning((choice?.message as Record<string, unknown> | undefined) ?? {}, undefined);
  if (fromMsg) return fromMsg;
  return "";
}
