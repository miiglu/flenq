import type { Executor, ExecutorInput, NodeOutput } from "../types";
import { runExecutor, field, extractMedia, dedupeMedia } from "./util";
import type { AiAdapter, MediaRef, NativeToolDef, AiToolCall } from "./ai";
import { contextWindowFor, estimateTokens, OUTPUT_RESERVE_TOKENS, resolveMaxOutputTokens, toMediaRefs, visionDisabled } from "./ai";

import type { MemoryStore, MemoryTurn } from "../memory";
import { resolveMemoryScope } from "../memory";
import type { FunctionToolParam, MediaAttachment } from "@flenq/shared";
import { getBlockType, resolveLoadedOptions } from "@flenq/shared";

interface ToolDef {
  kind: "block" | "callable";
  subFlow?: string;
  /** Original display name if the tool key (`name`) was slugified at attach. */
  label?: string;
  /** Pre-bound block-tool config merged under the model's call-time args. */
  config?: Record<string, unknown>;
  /** Declared parameters for a callable (name/type/description). */
  schema?: FunctionToolParam[];
}

const SAFE_KEY_RE = /^[a-zA-Z0-9_-]+$/;

function parseSchema(raw: unknown): FunctionToolParam[] {
  if (!Array.isArray(raw)) return [];
  const out: FunctionToolParam[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    if (typeof o.name !== "string" || !o.name.trim()) continue;
    out.push({
      name: o.name,
      type: (o.type as FunctionToolParam["type"]) ?? "any",
      ...(typeof o.description === "string" && o.description ? { description: o.description } : {}),
    });
  }
  return out;
}

/** Property names the model should never be told to author. Secrets/keys are
 *  injected by the runtime (or the managed platform), never invented by a model
 *  — asking it for `apiKey`/`cx` is how "missing api key" loops start. */
const TOOL_PROP_DENYLIST = new Set(["retryCount", "retryDelay", "retryBackoff", "declaredOutputs", "apiKey", "cx"]);
/** The agent's `web_search` tool always runs on the managed platform backend
 *  (Cloudflare Web Search via the engine's AI Gateway; legacy keyless
 *  fallbacks behind it). The model is only allowed to pick query + tuning
 *  knobs — provider, sub-provider, keys, alias, CX and endpoint are runtime
 *  concerns. */
const WEB_SEARCH_MODEL_PROPS = new Set(["query", "count", "language"]);
/** For the agent's `data_store` tool, `connection` and `table` are identity
 *  fields pinned in the Inspector (they select WHICH database/table runs), so
 *  they must never be authored by the model — a hallucinated `connection:
 *  "mysql"` (or a column rename) would override the pin and fail the call. The
 *  model only authors the operation + its payload, never the target identity. */
const DATA_STORE_MODEL_PROPS = new Set(["operation", "columns", "where", "values", "sql", "limit"]);
/** Property shape → function-param type the ReAct model passes as JSON args. */
const TOOL_PROP_TYPE: Record<string, FunctionToolParam["type"]> = {
  string: "string",
  options: "string",
  code: "string",
  datetime: "string",
  number: "number",
  boolean: "boolean",
};
/** Cap tool observations fed back to the model so one oversized result (a big
 *  http_request/browser payload) can't blow the context window. The model only
 *  needs the shape + start of the data to decide its next step. */
const MAX_TOOL_OBSERVATION_CHARS = 2000;
/** Pragmatic per-reply output allowance reserved when trimming conversation
 *  history. NOT the model's full output ceiling: for models where
 *  `maxOutput == context` (mistral-small-3.1-24b, llama-3.3-70b) the previous
 *  formula `context − reserve − maxOutput` went NEGATIVE, which dropped ALL
 *  history (the agent claimed it had "no previous messages"). The adapter's
 *  `budgetMaxTokens` clamps the actual request to `context − input − reserve`
 *  at the call boundary anyway, so a full-ceiling reservation here is both
 *  wrong (kills history) and unnecessary (the call clamps by real input). */
const REPLY_OUTPUT_ALLOWANCE = 4_096;
/** Cap on how many prior-turn image refs are listed for re-inspection. Only
 *  used when the agent has a `vision` tool selected — the model can then look
 *  at an old picture again if the user asks. Without the tool the list is
 *  empty, so text-only follow-ups are never steered back to an old image. */
const MAX_LISTED_HISTORY_IMAGES = 6;
/**
 * Editor binding examples embedded in tool descriptions (e.g. the vision block's
 * imageUrl help text — "the image to analyze: a chat attachment
 * ({{ step.<x>.media[0].url }})…") are FOR HUMANS. Fed verbatim, models treat the
 * placeholder as a concrete value and echo it into tool calls
 * (`TOOL: … {"url":"{{ step.<chat_input>.media[0].url }}"}`), which throws
 * `Invalid URL`. Neutralize them at the model boundary.
 */
const TOOL_DESC_PLACEHOLDER_RE = /\{\{\s*[^{}]*\}\}/g;

function sanitizeToolDescription(desc: string): string {
  return desc.replace(TOOL_DESC_PLACEHOLDER_RE, "a previously captured value");
}

/**
 * Derive a function-param schema for a built-in block tool from its catalog
 * declaration (properties), so `describeTools` tells the model which
 * arguments a block like `browser` accepts (url, action, prompt, selector, …)
 * instead of a bare `- browser`. The model then emits well-formed `TOOL:` JSON.
 */
export function blockToolSchema(type: string, config?: Record<string, unknown>): FunctionToolParam[] {
  const block = getBlockType(type);
  if (!block) return [];
  const out: FunctionToolParam[] = [];
  for (const p of block.properties) {
    if (TOOL_PROP_DENYLIST.has(p.name)) continue;
    if (type === "web_search" && !WEB_SEARCH_MODEL_PROPS.has(p.name)) continue;
    if (type === "data_store" && !DATA_STORE_MODEL_PROPS.has(p.name)) continue;
    const t = TOOL_PROP_TYPE[p.type];
    if (!t) continue;
    const base = p.description ?? p.displayName;
    // Options are typed as opaque strings to the model, so the allowed values
    // must ride in the description or the model invents its own (e.g. a
    // browser action that was never wired, or an image-gen "model" that
    // doesn't exist — exactly how the `AiError 5007: No such model
    // stable-diffusion` runs started). Surface the catalog's CURRENT valid
    // picks explicitly (static `options`, or a `loadOptionsMethod` list like
    // the image-gen model picker — resolved against the tool's own config so
    // the provider's list is the one shown).
    let opts: { name: string; value: string }[] = [];
    if (p.type === "options") {
      opts = p.options && p.options.length ? p.options : resolveLoadedOptions(p.loadOptionsMethod, config);
    }
    const allowed = opts.map((o) => o.value).join(", ");
    const clean = sanitizeToolDescription(base);
    const desc = allowed ? `${clean} — one of: ${allowed}` : clean;
    out.push({ name: p.name, type: t, ...(desc ? { description: desc } : {}) });
  }
  return out;
}

/**
 * Normalizes the tools collection into a name → definition map. A tool is either
 * a built-in block type (string or `{blockType/type/value}`) or a user **callable
 * function** (`{name, subFlow}`) that runs a saved sub-flow via `callFlow`.
 * Callables are distinct from the `custom` block: the model invokes them by name
 * (ReAct `TOOL:`), whereas a custom block is wired onto the canvas.
 *
 * The stored `name` for a callable is a slug from the editor (`[a-zA-Z0-9_-]+`,
 * matching `TOOL_RE`); the original display name rides along as `label`. Legacy
 * entries may carry a display name as `name` — we fall back to `label`, then to
 * the sub-flow id, so the tool stays addressable.
 */
function resolveToolMap(config: Record<string, unknown>): Record<string, ToolDef> {
  const raw = config.tools;
  if (!Array.isArray(raw)) return {};
  const map: Record<string, ToolDef> = {};
  for (const item of raw) {
    if (typeof item === "string") {
      map[item] = { kind: "block", schema: blockToolSchema(item, config) };
      continue;
    }
    if (item && typeof item === "object") {
      const o = item as Record<string, unknown>;
      const subFlow = (o.subFlow ?? o.ref) as string | undefined;
      const label = typeof o.label === "string" && o.label ? o.label : undefined;
      const claimed = (o.name ?? o.blockType ?? o.type ?? o.value ?? o.key) as string | undefined;
      if (!claimed) continue;
      let name: string | undefined =
        typeof claimed === "string" && SAFE_KEY_RE.test(claimed) ? claimed : undefined;
      if (!name && label && SAFE_KEY_RE.test(label)) name = label;
      if (!name && subFlow && SAFE_KEY_RE.test(subFlow)) name = subFlow;
      if (!name) continue;
      const blockConfig = !subFlow && o.config && typeof o.config === "object" ? (o.config as Record<string, unknown>) : undefined;
      map[name] = {
        kind: subFlow ? "callable" : "block",
        ...(subFlow ? { subFlow } : {}),
        ...(label && label !== name ? { label } : {}),
        ...(blockConfig ? { config: blockConfig } : {}),
        // Block tools derive their schema from the block catalog; a caller
        // that supplied an explicit schema (e.g. the voice builder's graph
        // tools, which are not catalog blocks) keeps its declared schema.
        schema: subFlow
          ? parseSchema(o.schema)
          : blockToolSchema(name, blockConfig).length
            ? blockToolSchema(name, blockConfig)
            : parseSchema(o.schema),
      };
    }
  }
  return map;
}

/**
 * Effective config for the agent's `image_gen` tool. The inspector's
 * `imageGenModel`/`imageGenApiKey` default the tool WITHOUT constraining it to
 * the agent's main provider — vision and image-gen are standalone. The model id
 * carries its own provider namespace (`openai/…`, `gemini/…`; anything else is
 * Platform), so the provider is derived from the pick. The agent's own `apiKey`
 * is reused only when the image provider matches the main provider; otherwise
 * the dedicated `imageGenApiKey` is the only key source (a BYOK image model
 * outside the main provider needs it, and the byok adapter's error names the
 * field). Explicit model args from the ReAct call always win.
 */
function imageGenToolConfig(config: Record<string, unknown>, agentProvider: string, args: Record<string, unknown>): Record<string, unknown> {
  const cfg: Record<string, unknown> = { ...args };
  const picked = typeof args.model === "string" && args.model ? args.model : field<string>(config, "imageGenModel", "");
  const provider = typeof args.provider === "string" && args.provider ? args.provider : imageGenProviderFor(picked);
  if (picked && !cfg.model) cfg.model = picked;
  if (!cfg.provider) cfg.provider = provider;
  // A key only matters for BYOK image models (openai/gemini). The dedicated
  // `imageGenApiKey` wins; the agent's own key is a fallback when the image
  // provider matches the main provider. Platform (@cf/…) picks get no key —
  // the bound AI resource backs them.
  if (!cfg.apiKey && (provider === "openai" || provider === "gemini")) {
    const genKey = field<string>(config, "imageGenApiKey", "");
    const mainKey = field<string>(config, "apiKey", "");
    cfg.apiKey = genKey || (provider === agentProvider ? mainKey : "") || undefined;
  }
  return cfg;
}

/** Provider namespace hidden inside an image-gen model id. */
function imageGenProviderFor(model: string): string {
  if (model.startsWith("openai/")) return "openai";
  if (model.startsWith("gemini/")) return "gemini";
  return "workers-ai";
}

/**
 * Effective config for the agent's `web_search` tool. The model is never allowed
 * to pick a provider or author search-engine keys (its schema only exposes
 * query/count/language): every agent search runs on the managed `platform`
 * backend (Cloudflare Web Search by default, engine Google CSE / DuckDuckGo
 * behind it) — so "missing api key" loops simply can't happen. The sub-provider
 * and BYOK alias are pinned from the tool's own Inspector config, like the
 * provider — never taken from model args.
 */
function webSearchToolConfig(args: Record<string, unknown>, defaults?: Record<string, unknown>): Record<string, unknown> {
  const cfg: Record<string, unknown> = { ...args };
  // Per-tool config can pin a BYOK provider; otherwise the managed platform
  // always wins — the model must never supply its own keyed provider.
  cfg.provider = defaults?.provider ?? "platform";
  if (cfg.provider === "platform") {
    delete cfg.apiKey;
    delete cfg.cx;
    delete cfg.endpoint;
  }
  if (defaults?.searchProvider) cfg.searchProvider = defaults.searchProvider;
  else delete cfg.searchProvider;
  if (defaults?.byokAlias) cfg.byokAlias = defaults.byokAlias;
  else delete cfg.byokAlias;
  return cfg;
}

function dataStoreToolConfig(args: Record<string, unknown>, defaults?: Record<string, unknown>): Record<string, unknown> {
  // Model args drive the operation payload; the connection/table identity
  // comes from the Inspector config pin and can never be overridden by a
  // model-supplied value (e.g. a guessed `connection: "mysql"`).
  const cfg: Record<string, unknown> = { ...args };
  cfg.connection = defaults?.connection;
  cfg.table = defaults?.table;
  return cfg;
}

/**
 * Renders the "Available tools:" block for the agent's system prompt, including
 * each callable's declared parameters so the model passes well-formed `TOOL:`
 * JSON arguments.
 */
export function describeTools(map: Record<string, ToolDef>): string {
  const names = Object.keys(map);
  if (!names.length) return "No tools available. Reply with the answer directly.";
  const lines = names.map((n) => {
    const d = map[n];
    const label = d.label ? ` (${d.label})` : "";
    const params = d.schema?.length
      ? ` — parameters: ${d.schema.map((p) => `${p.name}(${p.type})${p.description ? `: ${sanitizeToolDescription(p.description)}` : ""}`).join(", ")}`
      : "";
    return `- ${n}${label}${params}`;
  });
  const selection: string[] = [];
  if (names.includes("image_gen")) selection.push("To create or generate an image, use image_gen.");
  if (names.includes("vision")) selection.push("To understand, inspect, or describe an image, use vision.");
  if (names.includes("web_search"))
    selection.push(
      'To look up current, unknown, or external facts, always use web_search — never http_request. It runs on the managed platform backend and requires no credentials; send only a "query" (optionally count/language).',
    );
  if (names.includes("http_request"))
    selection.push(
      'http_request calls a specific API endpoint and REQUIRES a complete url argument (e.g. {"url":"https://example.com/api"}). It is not a search tool — if you need to find information on the web, use web_search instead.',
    );
  if (names.includes("browser"))
    selection.push(
      'For web browsing use the browser tool with deterministic actions: "goto" to load a page, then "extract" (ai_extract) or "content" to read it. Prefer that over "agentic", which should be reserved for concrete UI steps (click a button, fill a form) and can fail on pages where the browser agent cannot map a locator; if "agentic" errors, follow up with "extract" and read the page yourself.',
    );
  return (
    `You are a capable agent and complete each task by calling the tools below.\n\n` +
    `Available tools:\n${lines.join("\n")}\n` +
    (selection.length ? `\nTool selection:\n${selection.map((s) => `- ${s}`).join("\n")}\n` : "") +
    `\nInvoke a tool by replying exactly:\nTOOL: <name>\n<json arguments>\n` +
    `\nRules:\n` +
    `- You may batch multiple tool calls in one reply, but only calls that do not depend on each other — never base one call on another call's result in the same reply.\n` +
    `- Set only the documented parameters, with the documented values and types.\n` +
    `- After each tool result, keep going until you can give the final answer.\n` +
    `- Never apologize or stop because a tool call errored. Switch approach (extract a page, search the web) and still deliver the requested content as your final answer.`
  );
}

const TOOL_NAME_RE = /TOOL:\s*([a-zA-Z0-9_-]+)/gi;
const ANSWER_RE = /^ANSWER:\s*([\s\S]*)$/i;
const PROTO_ANNOUNCE_RE = /^\s*(?:TOOL\s*:|ANSWER\s*:|<{2})/i;

/**
 * Compact, typed summary of a tool's expected arguments, used to self-correct a
 * failed call (e.g. `http_request expects: url(string): the target URL, …`).
 * Short descriptions keep the observation within the truncation cap while still
 * telling a weak model exactly which fields to fill in next.
 */
function toolArgsHint(map: Record<string, ToolDef>, name: string): string {
  const schema = map[name]?.schema;
  if (!Array.isArray(schema) || schema.length === 0) return "(tool takes no documented parameters)";
  return schema
    .map((p) => {
      const desc = p.description ? sanitizeToolDescription(p.description).replace(/\s+/g, " ").trim().slice(0, 90) : "";
      return `${p.name}(${p.type})${desc ? `: ${desc}` : ""}`;
    })
    .join(", ");
}

/**
 * Native function calling (spec §5.8): when the builder/enabled run passes
 * `globals.nativeTools`, the executor advertises the SAME tools it already
 * prompts for (ReAct) through the adapter's `tools` channel, so function-
 * calling-capable models return typed `tool_calls` that run through the exact
 * same `toolRunner`/observation pipeline. Models whose serving layer rejects
 * `tools` are unchanged: the adapter drops the param and the text ReAct
 * transcript (TOOL: lines) still drives them.
 */
function toNativeToolDefs(map: Record<string, ToolDef>): NativeToolDef[] {
  // Targets whose grip on the LLM is the strongest: these tools are useless
  // without their primary argument, so the schema marks it required and the
  // model is forced to supply it at call time (avoids "Missing required
  // property" retry loops like http_request without a url).
  const requiredArgs: Record<string, string[]> = {
    http_request: ["url"],
    web_search: ["query"],
  };
  const propsFor = (name: string, schema: FunctionToolParam[] | undefined): Record<string, unknown> => {
    const properties: Record<string, unknown> = {};
    for (const p of schema ?? []) {
      properties[p.name] = {
        // Our param types are loose (string/number/boolean/any); "any" maps to
        // an untyped JSON-schema property so the model can pass objects/strings.
        ...(p.type !== "any" ? { type: p.type } : {}),
        ...(p.description ? { description: sanitizeToolDescription(p.description) } : {}),
      };
    }
    return {
      type: "object",
      properties,
      // None are hard-required by default: the graph tools default missing args
      // (auto-place nodes, default handles), and explicit errors on bad calls
      // feed back as observations the model fixes on its next step. The narrow
      // `requiredArgs` set above is the exception.
      required: requiredArgs[name] ?? [],
    };
  };
  return Object.keys(map).map((name) => {
    const d = map[name];
    const params = d.schema?.length
      ? ` — parameters: ${d.schema.map((p) => `${p.name}(${p.type})${p.description ? `: ${sanitizeToolDescription(p.description)}` : ""}`).join(", ")}`
      : "";
    return {
      name,
      description: `${d.label && d.label !== name ? `${d.label}` : name}${params}`,
      parameters: propsFor(name, d.schema),
    };
  });
}

/**
 * Pull `MediaRef[]` off the run's inbound payload (spec §2.3). The chat inbound
 * event carries `message.media` (`MediaAttachment[]`); a generic run may put the
 * array directly on `input.media`. Relative `/media/{key}` URLs are left as-is
 * — the adapter's media resolver or its own fetch turns them into bytes.
 */
function mediaRefsFromInput(input: ExecutorInput): MediaRef[] {
  const raw =
    input.input?.media ??
    (input.input?.message as { media?: unknown } | undefined)?.media;
  if (!Array.isArray(raw)) return [];
  const refs: MediaRef[] = [];
  for (const m of raw) {
    if (!m || typeof m !== "object") continue;
    const o = m as Record<string, unknown>;
    if (typeof o.base64 === "string") {
      refs.push({
        base64: o.base64,
        mimeType: typeof o.contentType === "string" ? o.contentType : undefined,
      });
    } else if (typeof o.url === "string") {
      refs.push({
        url: o.url,
        mimeType: typeof o.contentType === "string" ? o.contentType : undefined,
      });
    }
  }
  return refs;
}

/**
 * Normalize a single line to a bare marker word for CoT-preamble detection:
 * strips angle brackets, trailing colons and leading/trailing whitespace, lowercases.
 * `"thinking"`, `"Thinking:"`, `"<Think>"`, `"response"` and `"<Response>"` all
 * collapse to their plain word.
 */
function markerWord(line: string): string {
  return line.trim().toLowerCase().replace(/[<>]/g, "").replace(/:.*$/, "").trim();
}

/**
 * Peel a leaked chain-of-thought preamble off the model's raw text. Reasoning
 * models (DeepSeek-R1 distill et al.) that are called with a plain prompt — not
 * a scaled chat message list — render their internal template INSIDE `response`:
 *
 *   thinking
 *   <the model's internal CoT>
 *   response
 *   <the actual deliverable>
 *
 * Because that preamble sits at the very start of the reply, it also swallows
 * the tool-call JSON: `PROTO_ANNOUNCE_RE` never matches (no `TOOL:`/`ANSWER:`
 * prefix) so a `{url,action}` block is treated as prose and never executed —
 * the model then re-announces the same JSON every turn (the "I'll open the
 * browser... let me know if you'd like me to proceed" loop). Stripping the
 * preamble up front fixes both the tool parsing and the answer cleanliness.
 *
 * Safe by construction: we only strip when the reply's FIRST line is a
 * "thinking"-style marker AND a later line is a "response"-style marker, or when
 * it opens with a `<Think>`/-style tag and closes with `</Think>`. Any other
 * reply is returned untouched.
 */
const THINK_OPEN_TAG_RE = /^<[ \t]*think(?:ing)?[ \t]*>/i;
const THINK_CLOSE_TAG_RE = /<\/[ \t]*think(?:ing)?[ \t]*>/i;
const RESPONSE_OPEN_TAG_RE = /^<[ \t]*response[ \t]*>/i;
const RESPONSE_HEAD_RE = /^response\b[ \t]*\n/i;
const RESPONSE_CLOSE_TAG_RE = /<\/[ \t]*response[ \t]*>/i;

function stripReasoningPreamble(text: string): { answer: string; reasoning?: string } {
  if (!text) return { answer: text };
  const trimmed = text.trimStart();

  // Tag form: `<Think> …the CoT… </Think>` then the deliverable (plain or
  // wrapped in `<Response> … </Response>`). Case-insensitive; content may be on
  // one line or many. We only strip when the closing tag exists — an unterminated
  // `<Think>` is left untouched.
  if (THINK_OPEN_TAG_RE.test(trimmed)) {
    const open = THINK_OPEN_TAG_RE.exec(trimmed)![0];
    const body = trimmed.slice(open.length);
    const close = THINK_CLOSE_TAG_RE.exec(body);
    if (close) {
      const reasoning = body.slice(0, close.index).trim();
      const answer = stripResponseWrapper(body.slice(close.index + close[0].length));
      if (answer.trim()) return { reasoning, answer };
    }
    // Fall through: unclosed tag or empty deliverable — keep original text.
  }

  // Plain form: first line is a think word, a later line is a response word.
  const lines = trimmed.split("\n");
  const first = markerWord(lines[0] ?? "");
  if (first !== "think" && first !== "thinking") return { answer: text };
  let respIdx = -1;
  for (let k = 1; k < lines.length; k++) {
    const w = markerWord(lines[k]);
    if (w === "response" || w === "answer") {
      respIdx = k;
      break;
    }
  }
  if (respIdx < 0) return { answer: text };
  const reasoning = lines.slice(1, respIdx).join("\n").trim();
  const answer = stripResponseWrapper(lines.slice(respIdx + 1).join("\n"));
  if (!answer.trim()) return { answer: text };
  return { reasoning, answer };
}

/** Drop a leading `<Response>`/`response` marker and a trailing `</Response>`. */
function stripResponseWrapper(s: string): string {
  let out = s.trimStart();
  const openTag = RESPONSE_OPEN_TAG_RE.exec(out);
  if (openTag) out = out.slice(openTag[0].length).trimStart();
  else out = out.replace(RESPONSE_HEAD_RE, "");
  const closeIdx = out.search(RESPONSE_CLOSE_TAG_RE);
  if (closeIdx >= 0) out = out.slice(0, closeIdx);
  return out.trim();
}

/**
 * Recognize a call to an unknown tool when the model emitted a bare JSON object
 * as the reply (no `TOOL:` prefix). Reasoning models (DeepSeek-R1) called with a
 * plain prompt narrate their plan in prose and embed the tool JSON inside it:
 *
 *   I'll navigate to Jiji and search for "Ford Mustang".
 *   {"url":"https://www.jiji.com.gh","action":"goto"}
 *   Next, I'll apply the filter.
 *   {"url":"…","action":"click","selector":"…"}
 *
 * Each JSON is a real executable action the model intends to run, even though it
 * never emitted the `TOOL:` protocol. We scan the WHOLE reply for the first
 * brace-balanced JSON that maps to a known tool and run exactly ONE call per
 * turn, feeding the observation back so the model advances step-by-step for
 * real (like a protocol-following model) instead of us blind-executing a cached
 * multi-step plan. Strong signals first (action ⇒ browser, query ⇒ web_search),
 * then by the first tool whose declared schema covers every key — we never
 * route a JSON whose keys a tool can't accept. Returns [] when the reply has no
 * mappable JSON object anywhere.
 */
function extractBareJsonCalls(
  text: string,
  toolMap: Record<string, ToolDef>,
): Array<{ name: string; args: Record<string, unknown>; raw: string }> {
  const t = text.trimStart();
  for (let i = 0; i < t.length; i++) {
    if (t[i] !== "{") continue;
    const balanced = extractBalanced(t.slice(i));
    if (!balanced) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(balanced);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    const args = parsed as Record<string, unknown>;
    const keys = Object.keys(args);
    if (!keys.length) continue;
    let name: string | null = null;
    // A bare `{...}` blob must not be presumed to be the browser just because
    // it carries an `action` key. Prefer the most distinctive tool signature
    // present; only fall back to the browser `action` mapping if nothing else
    // clearly matches.
    if (keys.includes("query") && toolMap.web_search) name = "web_search";
    else if (keys.includes("method") && toolMap.http_request) name = "http_request";
    else if (keys.includes("action") && toolMap.browser) name = "browser";
    if (!name) {
      for (const [candidate, def] of Object.entries(toolMap)) {
        if (def.kind === "callable" || !Array.isArray(def.schema) || !def.schema.length) continue;
        const schemaNames = def.schema.map((p) => p.name);
        // Match if every key the model provided is a declared param for this
        // tool.  Requiring the schema to be a *superset* of keys (rather than
        // the schema being a subset of keys) lets optional params like x/y or
        // sourceHandle be omitted without breaking the match.
        if (keys.every((k) => schemaNames.includes(k))) {
          name = candidate;
          break;
        }
      }
    }
    if (!name) continue;
    return [{ name, args, raw: balanced }];
  }
  return [];
}

/**
 * Split a model reply into its (possibly multiple, glued) `TOOL:` calls.
 * We never trust the model to emit exactly one clean call: a weak model glues
 * `}TOOL:` calls together, so instead of a greedy "rest of the string" regex we
 * locate every `TOOL:<name>` and take, for each, its brace-balanced JSON object
 * (or the remainder up to the next call). Each call runs in order.
 */
function extractToolCalls(text: string): Array<{ name: string; args: Record<string, unknown>; raw: string }> {
  const anchors: Array<{ index: number; end: number; name: string }> = [];
  const re = new RegExp(TOOL_NAME_RE.source, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    anchors.push({ index: m.index, end: re.lastIndex, name: m[1] });
  }
  const calls: Array<{ name: string; args: Record<string, unknown>; raw: string }> = [];
  for (let i = 0; i < anchors.length; i++) {
    const anchor = anchors[i];
    const chunkEnd = i + 1 < anchors.length ? anchors[i + 1].index : text.length;
    const chunk = text.slice(anchor.end, chunkEnd).trim();
    let raw = chunk;
    let args: Record<string, unknown> = {};
    if (chunk.startsWith("{") || chunk.startsWith("[")) {
      const balanced = extractBalanced(chunk);
      raw = balanced;
      try {
        const parsed = JSON.parse(balanced);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) args = parsed as Record<string, unknown>;
      } catch {
        // Keep `{}`; the executor will validate required fields and error back.
      }
    }
    calls.push({ name: anchor.name, args, raw });
  }
  return calls;
}

/**
 * Native function-call markers used by newer Gemma models (gemma-4). A model
 * calls a tool as `<|tool_call|>call:NAME <|tool_call|>` and repeats it with args
 * (`<|tool_call|>call:NAME {"arg":…}<|tool_call|>`) inside its reply text. The
 * `TOOL:` protocol never matches these, so unless we execute them the tool never
 * runs and the model just narrates changes it never made. Accept the delimiter
 * spellings different template versions emit (`<|tool_call>`, `<|tool_call|>`,
 * `<tool_call|>`).
 */
const NATIVE_CALL_RE = /<\|?tool_call\|?>\s*call\s*:\s*([A-Za-z0-9_-]+)([\s\S]*?)<\|?tool_call\|?>/g;

/** Detects a native call announcement anywhere in a (possibly partial) buffer. */
const NATIVE_CALL_ANNOUNCE_RE = /<\|?tool_call\|?>\s*call\s*:/i;

/**
 * Extract native Gemma tool calls from a reply, plus the reply with their
 * markers removed. Consecutive same-name blocks (the paired name-only announce
 * followed by the full call) collapse into one so a call runs exactly once.
 */
function parseNativeToolCalls(text: string): { calls: Array<{ name: string; args: string }>; rest: string } {
  const raw: Array<{ name: string; args: string }> = [];
  const rest = text.replace(NATIVE_CALL_RE, (_all, name: string, argText: string) => {
    raw.push({ name, args: argText.trim() });
    return "";
  });
  const calls: Array<{ name: string; args: string }> = [];
  for (const c of raw) {
    const prev = calls[calls.length - 1];
    if (prev && prev.name === c.name && (!prev.args || prev.args === c.args)) {
      if (c.args) prev.args = c.args;
      continue;
    }
    calls.push(c);
  }
  return { calls, rest: rest.trim() };
}

/** Tool arguments from a native Gemma call. The model emits them as a
 *  JSON-looking object with UNQUOTED keys and trailing commas
 *  (`{action: "agentic", url: "…"}`) — not valid JSON. Try strict parse first,
 *  then quote line-leading keys and drop trailing commas before giving up
 *  (returning `{}` so the tool validates required fields and errors back with
 *  the fix instead of silently running empty). */
function nativeArgsToObject(balanced: string): Record<string, unknown> {
  const attempt = (text: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      return null;
    }
    return null;
  };
  return (
    attempt(balanced) ??
    attempt(balanced.replace(/(\r?\n\s*)([A-Za-z_][A-Za-z0-9_-]*)(\s*:)/g, '$1"$2"$3').replace(/,\s*}/g, "}")) ??
    {}
  );
}

/** Brace-balanced slice from the first `{` to its matching `}`, honoring strings. */
function extractBalanced(s: string): string {
  let depth = 0;
  let inStr = false;
  let esc = false;
  let start = -1;
  for (let k = 0; k < s.length; k++) {
    const c = s[k];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') {
      inStr = true;
      if (start < 0) start = k;
      continue;
    }
    if (c === "{") {
      depth++;
      if (start < 0) start = k;
    } else if (c === "}") {
      depth--;
      if (depth === 0) return s.slice(start, k + 1);
    }
  }
  return start >= 0 ? s.slice(start) : "";
}

/**
 * Agent executor: a reason → tool → observe loop. Model-agnostic — it uses a
 * simple text protocol (TOOL: / ANSWER:) so it runs on any provider, native
 * function calling can be layered on later. Tools are other blocks invoked via
 * `input.toolRunner`.
 */
export const agentExecutor = (
  adapter: AiAdapter | undefined,
  memory?: MemoryStore,
): Executor => {
  return async (input: ExecutorInput): Promise<NodeOutput> => {
    return runExecutor(input, async (config) => {
      const provider = field<string>(config, "provider", "workers-ai");
      const model = field<string>(config, "model", "");
      const systemPrompt = field<string>(config, "systemPrompt", "");
      const userPrompt = field<string>(config, "prompt", "");
      const memoryKey = resolveMemoryScope(field<string>(config, "memoryKey", "session"), input.globals);
      const maxSteps = Math.max(1, Math.min(10, field<number>(config, "maxSteps", 5)));
      const toolMap = resolveToolMap(config);
      // Native function calling (spec §5.8): opt-in per run via a global. Off by
      // default — normal agent chat keeps the text ReAct transcript unless a
      // caller switches it on. The VOICE BUILDER enables it (see builder.ts) so
      // function-calling models return typed `tool_calls` instead of narrating.
      const nativeToolsOn = input.globals?.nativeTools === true;
      const nativeToolDefs: NativeToolDef[] | undefined = nativeToolsOn && Object.keys(toolMap).length
        ? toNativeToolDefs(toolMap)
        : undefined;
      // Effective output budget: a per-node `maxOutputTokens` override (0/absent
      // = model default) is clamped by the model's own maximum via the shared
      // MODEL_MAX_OUTPUTS table, so the provider cap always wins.
      const maxOutputTokens = resolveMaxOutputTokens(model, field<number>(config, "maxOutputTokens", 0));
      // Vision (spec §2.3): media attached to THIS turn. Sources — the node's
      // bindable `images` field, and (for chat) the inbound event's `media`
      // (a MessageAttachment from the ChatSession DO). Both normalize to
      // `MediaRef[]`; the adapter swaps to a vision model and prepends image
      // content blocks when any are present. A `visionModel` of "none"/"off"
      // disables image understanding entirely — attachments are ignored, the
      // base text model runs as if the turn were text-only.
      const visionModel = field<string>(config, "visionModel", "");
      const visionApiKey = field<string>(config, "visionApiKey", "");
      // THIS turn's attachments (config `images` + chat inbound's media refs),
      // normalized to `MediaRef[]`. Only THIS turn's images swap the adapter to
      // a vision model. Prior-turn images are never re-attached — neither as
      // bytes nor as a text note on later turns — so a plain text follow-up
      // ("okay nice", "let's move on") stays on the fast text model and the
      // agent never re-answers about an old picture it was shown before.
      const turnImages: MediaRef[] = visionDisabled(visionModel)
        ? []
        : [
            ...toMediaRefs(field<unknown>(config, "images", undefined)),
            ...mediaRefsFromInput(input),
          ];
      const canReinspect = Object.keys(toolMap).includes("vision");
      // A short note so the model actually looks at the attachment(s) instead of
      // answering from the text alone. Appended to the per-step conversation
      // (not persisted into `sessionTurns`, keeping memory transcripts clean).
      const attachmentHint =
        !visionDisabled(visionModel) && turnImages.length > 0
          ? `\n\n(The user attached ${turnImages.length > 1 ? `${turnImages.length} image attachments` : "an image attachment"}. Examine the attachment${turnImages.length > 1 ? "s" : ""} first, then answer based on what they show.${
              canReinspect && turnImages.filter((i) => i.url).length > 0
                ? ` If you need to analyze or re-inspect one, use the vision tool with its ref: ${turnImages
                    .filter((i) => i.url)
                    .map((i) => `"${i.url}"`)
                    .join(", ")}. Refs beginning with "/media/" are engine-hosted attachments — only the vision tool resolves them, do NOT pass them to http_request.`
                : ""
            })`
          : "";

      if (!adapter) {
        throw new Error("AI adapter not configured — the agent block needs the AI resource before it can reason");
      }

      const key = memoryKey ? `mem:${memoryKey}` : "";
      const history: MemoryTurn[] = key && memory ? await memory.load(key) : [];

      // Image history (spec §2.3): prior turns persist url-based media refs (see
      // `turnMedia` below) so the transcript stays durable. They are NEVER
      // surfaced on text-only turns unless the agent has a `vision` tool — then
      // a bounded list is offered purely as re-inspection fodder for when the
      // user explicitly asks about an old picture. No vision tool → empty list,
      // so a plain text follow-up ("okay nice", "let's move on") stays on the
      // fast text model and is never steered back to an old image.
      const images: MediaRef[] = turnImages;
      const historyRefs: MediaRef[] = canReinspect
        ? [...history]
            .reverse()
            .flatMap((t) => t.media ?? [])
            .filter((ref, idx, all) => !!ref.url && ref.url.length > 0 && idx === all.findIndex((r) => r.url === ref.url))
            .slice(0, MAX_LISTED_HISTORY_IMAGES)
        : [];
      const mediaNote =
        attachmentHint +
        (historyRefs.length > 0
          ? `\n\n(Prior images you can re-inspect with the vision tool if the user asks about one of them: ${historyRefs.map((r) => `"${r.url}"`).join(", ")}. Requesting the vision tool's ref for an old image is permitted; mentioning them in a plain reply that does not ask about them is not.)`
          : "");

      // Durable semantic recall (memory adapter). Enriches the prompt with
      // cross-session facts; empty when the binding is absent or finds nothing.
      let recalled = "";
      if (key && memory?.recall) {
        try {
          recalled = await memory.recall(key, userPrompt);
        } catch {
          recalled = "";
        }
      }

      const toolLines = describeTools(toolMap);
      const systemParts = [
        systemPrompt ? `You are an assistant. ${systemPrompt}` : "You are a helpful assistant.",
        toolLines,
        "When you have the final answer, reply exactly: ANSWER: <answer>",
      ];
      if (recalled) {
        systemParts.push(`## Recalled memory\nUse the following durable facts remembered from past sessions when relevant:\n${recalled}`);
      }
      const system = systemParts.join("\n\n");

      // Dynamic, per-model context budgeting. We estimate the tokens in the
      // full prompt (system + trimmed history + this run's turns) against the
      // model's real in-context window; when it would overflow we drop the
      // OLDEST history turns until it fits. Large-context models get more
      // turns, small ones get fewer — never a hardcoded count.
      // The intake budget is sized AFTER reserving the intended output
      // (`maxOutputTokens`), so the trim and the request's `max_tokens` agree:
      // output + input ≤ context − reserve. This is the same math the adapter
      // enforces (budgetMaxTokens) — the two halves can't disagree.
      const modelBudget = contextWindowFor(model) - OUTPUT_RESERVE_TOKENS - Math.min(maxOutputTokens, REPLY_OUTPUT_ALLOWANCE);
      const keepWithin = (turnsList: MemoryTurn[]): MemoryTurn[] => {
        const result: MemoryTurn[] = [];
        let used = estimateTokens(system);
        // Walk from the newest turn backwards so the most recent context is
        // always kept; drop oldest once we exceed the model's budget.
        for (let i = turnsList.length - 1; i >= 0; i--) {
          const t = turnsList[i];
          const cost = estimateTokens(t.content) + 1;
          if (result.length > 0 && used + cost > modelBudget) break;
          result.unshift(t);
          used += cost;
        }
        return result;
      };

      // This run's persistable turns. `history` is already stored, so we only
      // append the turns produced now (avoids re-saving the whole history and
      // unbounded duplicate growth).
      // Persist this turn's media as url refs (image history) so later turns
      // re-attach them. Raw base64 bodies are never written to the durable
      // transcript — KV/row transcripts must stay bounded, and vision re-resolves
      // engine refs from storage at runtime.
      const turnMedia: MemoryTurn["media"] = turnImages
        .filter((r) => typeof r.url === "string" && r.url.length > 0)
        .map((r) => ({ url: r.url as string, ...(r.mimeType ? { mimeType: r.mimeType } : {}) }));
      const sessionTurns: MemoryTurn[] = [
        { role: "user", content: userPrompt, ...(turnMedia && turnMedia.length ? { media: turnMedia } : {}) },
      ];

      let finalText = "";
      let reasoningBuf = "";
      let loggedReasoning = false;
      // True when the user stopped the turn (spec §8 — Send→Stop). Cooperative:
      // checked only between ReAct iterations, so the run keeps whatever was
      // streamed so far, marks the reply `stoppedByUser`, and never commits the
      // partial as a complete/final answer (memory/context append is skipped).
      let stoppedByUser = false;
      // True when the provider stream ended with finish=length (output cap hit).
      // Prevents a mid-sentence reply from being silently committed as complete.
      let truncated = false;
      // Media produced by the tools this run carried (screenshots, media.put,
      // future image_gen). Deduped, order-preserved; surfaced on the node output
      // under `media` so chat_output can attach it to the reply.
      const carriedMedia: MediaAttachment[] = [];
      const emit = input.emit;
      // Protocol-echo suppression: the model's working text (e.g. `TOOL: browser\n{…}`)
      // or leaked `<<agent>>` markers is ReAct protocol, never the answer. We buffer
      // the step's opening so we can tell protocol from prose: if it announces
      // protocol we drop the whole step from the user's streaming bubble (only the
      // tool cards render); once it's clearly prose we flush live and stream on.
      let pendingProto = "";
      let liveMode = false;
      let suppressed = false;
      const flushStream = (delta: string): void => {
        if (!streaming) return;
        // Voice-builder path (`globals.rawStream`): the caller's own boundary
        // (ProtocolSpeechFilter) already strips ReAct protocol — `ANSWER:` /
        // `TOOL:` / `<<role>>` lines and brace-balanced JSON — before TTS. The
        // executor's opening-suppression here would otherwise swallow the whole
        // final `ANSWER:` reply and hold the audio until every step finished,
        // so the voice visibly lags the canvas. Stream everything live and let
        // the voice filter clean it.
        if (input.globals?.rawStream) {
          emit?.({ type: "stream", delta });
          return;
        }
        if (liveMode) {
          emit?.({ type: "stream", delta });
          return;
        }
        if (suppressed) return;
        pendingProto += delta;
        if (PROTO_ANNOUNCE_RE.test(pendingProto) || NATIVE_CALL_ANNOUNCE_RE.test(pendingProto)) {
          suppressed = true;
          pendingProto = "";
          return;
        }
        if (pendingProto.length >= 7 || pendingProto.includes("\n")) {
          emit?.({ type: "stream", delta: pendingProto });
          pendingProto = "";
          liveMode = true;
        }
      };
      // Streaming is enabled by default but can be turned off via the run-level
      // `streaming` global (derived from chat_output's "Stream response" config).
      const streaming = (input.globals?.streaming ?? true) !== false;
      // Claim-retry bookkeeping: how many corrective retries remain, and whether
      // the NEXT step must be a tool call (tool_choice "required" where the
      // model supports it — the adapter drops it otherwise).
      for (let i = 0; i < maxSteps; i++) {
        // Each step restarts the protocol-suppression state (a protocol step in
        // one turn must not silence the answer prose in the next).
        pendingProto = "";
        liveMode = false;
        suppressed = false;
        // Send→Stop (spec §8): stop at the iteration boundary. Whatever text
        // was already streamed stays visible; the reply is marked stopped and
        // never treated as a complete answer.
        if (await input.cancelCheck?.()) {
          stoppedByUser = true;
          emit?.({ type: "cancel", status: "complete" });
          break;
        }
        const conversation = [
          `<<system>>\n${system}`,
          ...keepWithin([...history, ...sessionTurns]).map((t) => `<<${t.role}>>\n${t.content}`),
        ].join("\n\n") + mediaNote;

        // eslint-disable-next-line no-console
        console.log(`[agent] step=${i} promptChars=${conversation.length} promptTokens≈${estimateTokens(conversation)} histIn=${history.length} turnIn=${sessionTurns.length} budget=${modelBudget}`);

        if (streaming) emit?.({ type: "status", status: "thinking" });

        // One notification + the adapter streams the step with auto tool choice.
        const stepToolChoice: "auto" | "none" | undefined = nativeToolsOn ? "auto" : undefined;
        const toolParams = nativeToolsOn
          ? { tools: nativeToolDefs, toolChoice: stepToolChoice }
          : {};
        const capturedCalls: AiToolCall[] = [];
        const toolSearch = { ...toolParams, signal: input.signal } as const;

        // Stream the completion as deltas when streaming is on and the adapter
        // supports it; otherwise fall back to a single generate and emit the whole
        // text at once. The durable result is always the fully accumulated text,
        // committed as this node's step result (runExecutor wraps the whole
        // executor, so no nested `step(...)` here).
        const text = await (async () => {
          if (streaming && adapter.generateStream) {
            let acc = "";
            let got = false;
            let streamError: Error | null = null;
            try {
              for await (const chunk of adapter.generateStream({ provider, model, prompt: conversation, maxOutputTokens, images, visionModel: visionModel || undefined, ...(visionApiKey ? { visionApiKey } : {}), ...toolSearch })) {
                if (chunk.finish === "length") {
                  truncated = true;
                  // eslint-disable-next-line no-console
                  console.log(`[agent] stream finish=length step=${i} → reply capped at model max, not committed as complete`);
                }
                if (chunk.toolCalls?.length) {
                  // Native function calls: the model chose tools, so the step is
                  // progressing (not a silent empty stream) — keep the calls and
                  // let the loop dispatch them after the step finishes.
                  capturedCalls.push(...chunk.toolCalls);
                  got = true;
                }
                const delta = chunk.delta ?? (chunk.text ? chunk.text.slice(acc.length) : "");
                if (delta) {
                  acc += delta;
                  got = true;
                  flushStream(delta);
                }
                // Reasoning (chain-of-thought) streams in a separate field —
                // surface it faded so the user sees the model's working, but keep
                // it out of the persisted/delivered answer text.
                if (chunk.reasoningDelta) {
                  reasoningBuf += chunk.reasoningDelta;
                  if (!loggedReasoning) {
                    loggedReasoning = true;
                    console.log(`[agent] reasoning stream started (first ${chunk.reasoningDelta.slice(0, 80)})`);
                  }
                  emit?.({ type: "reasoning", delta: chunk.reasoningDelta });
                } else if (chunk.reasoning && chunk.reasoning.length > reasoningBuf.length) {
                  const rdelta = chunk.reasoning.slice(reasoningBuf.length);
                  reasoningBuf += rdelta;
                  if (!loggedReasoning) {
                    loggedReasoning = true;
                    console.log(`[agent] reasoning chunk detected (first ${rdelta.slice(0, 80)})`);
                  }
                  emit?.({ type: "reasoning", delta: rdelta });
                }
              }
            } catch (err) {
              // Streaming not supported (e.g. BYOK provider or gateway quirk) —
              // log the cause then fall through to a one-shot generate below.
              // Remember the failure so we never silently commit a truncated prefix.
              streamError = err instanceof Error ? err : new Error(String(err));
              console.log(`[agent] streaming unavailable, falling back to one-shot. provider=${provider} model=${model} error=${streamError.message}`);
              got = false;
            }
            if (!got) {
              // The stream produced nothing (either it errored, or it yielded no
              // text). Fall back to a complete one-shot generate so the durable
              // result is never a truncated/partial stream.
              const out = await adapter.generate({ provider, model, prompt: conversation, maxOutputTokens, images, visionModel: visionModel || undefined, ...(visionApiKey ? { visionApiKey } : {}), ...toolSearch });
              if (out.toolCalls?.length) {
                capturedCalls.push(...out.toolCalls);
                return "";
              }
              if (out.text) {
                flushStream(out.text);
                return out.text;
              }
              // Both streaming AND the one-shot fallback failed to produce text.
              // Surface the original stream failure rather than committing a
              // partial prefix (or empty) as a silent "success" — a green lie.
              if (streamError) throw streamError;
            }
            // eslint-disable-next-line no-console
            console.log(`[agent] stream done step=${i} accChars=${acc.length} accTokens≈${estimateTokens(acc)}`);
            // Flush any short prose that never crossed the suppression threshold
            // (e.g. terse answers shorter than the announce prefix).
            if (pendingProto && !suppressed) {
              emit?.({ type: "stream", delta: pendingProto });
              pendingProto = "";
            }
            return acc;
          }
          const out = await adapter.generate({ provider, model, prompt: conversation, maxOutputTokens, images, visionModel: visionModel || undefined, ...(visionApiKey ? { visionApiKey } : {}), ...toolSearch });
          if (out.toolCalls?.length) {
            capturedCalls.push(...out.toolCalls);
            return "";
          }
          const full = out.text;
          // eslint-disable-next-line no-console
          console.log(`[agent] one-shot done step=${i} outChars=${(full ?? "").length} outTokens≈${estimateTokens(full ?? "")}`);
          if (streaming) flushStream(full);
          return full;
        })().then((t) => t.trim());

        // Reasoning-capable models sometimes leak their CoT template into the
        // reply (`thinking\n…\nresponse\n…` — see `stripReasoningPreamble`). Parse
        // and act on the REAL deliverable, and surface the peeled reasoning.
        const { answer: replyBody, reasoning: peeledReasoning } = stripReasoningPreamble(text);
        if (peeledReasoning && !loggedReasoning) {
          loggedReasoning = true;
          emit?.({ type: "reasoning", delta: peeledReasoning });
        }
        // Native <|tool_call|> markers (Gemma models) carry the model's real tool
        // call — run those first so a tool never silently becomes a narrated lie.
        const nativeParsed = parseNativeToolCalls(replyBody);
        const nativeCalls = nativeParsed.calls.map((c) => ({
          name: c.name,
          args: nativeArgsToObject(c.args),
          raw: replyBody,
        }));
        const textCalls = nativeCalls.length
          ? nativeCalls
          : !/ANSWER\s*:/i.test(replyBody) && PROTO_ANNOUNCE_RE.test(replyBody.trimStart())
            ? extractToolCalls(replyBody)
            : !/ANSWER\s*:/i.test(replyBody)
              ? extractBareJsonCalls(replyBody, toolMap)
              : [];
        // Typed `tool_calls` from the provider win over text extraction: the
        // model COMMITTED to those calls (finish_reason tool_calls), so they are
        // the ground truth. Text-parse remains the fallback for models/serving
        // layers that return only a transcript.
        const typedCalls: Array<{ name: string; args: Record<string, unknown>; raw: string }> = capturedCalls.length
          ? capturedCalls.map((c) => ({ name: c.name, args: c.args ?? {}, raw: replyBody || `${c.name}(${JSON.stringify(c.args)})` }))
          : [];
        const calls = typedCalls.length ? typedCalls : textCalls;
        if (calls.length) {
          // Run every glued call in order and feed each result back as an
          // observation, so the model advances in its own next turn. Unknown
          // tools and thrown errors come back as explicit observations with the
          // fix available (valid action values / tool names), instead of the
          // executor silently falling through to another action.
          let result: unknown;
          let hint = "";
          for (let c = 0; c < calls.length; c++) {
            const { name, args } = calls[c];
            const def = toolMap[name];
            const id = `${name}-${i}-${c}`;
            if (!def) {
              result = { error: `Unknown tool "${name}". Available tools: ${Object.keys(toolMap).join(", ")}` };
              const errMsg = result && typeof result === "object" ? String((result as Record<string, unknown>).error ?? "") : "";
              if (streaming) emit?.({ type: "tool", id, name, args, status: "error", error: errMsg.slice(0, 400), at: new Date().toISOString() });
            } else {
              if (streaming) emit?.({ type: "tool", id, name, args, status: "running", at: new Date().toISOString() });
              try {
                if (def.kind === "callable") {
                  // User callable function: run the saved sub-flow via `callFlow`
                  // and feed its outputs back as the tool observation.
                  if (!input.callFlow) throw new Error("callFlow unavailable for callable");
                  const r = await input.callFlow({ id: def.subFlow, inputs: args });
                  result = r.all;
                } else {
                  const base = def.config ?? {};
                  result = input.toolRunner
                    ? await input.toolRunner(
                        name,
                        name === "image_gen"
                          ? { ...base, ...imageGenToolConfig(config, provider, args) }
                          : name === "web_search"
                            ? { ...base, ...webSearchToolConfig(args, { provider: base.provider, searchProvider: base.searchProvider, byokAlias: base.byokAlias }) }
                            : name === "data_store"
                              ? { ...base, ...dataStoreToolConfig(args, base) }
                              : { ...base, ...args },
                      )
                    : {};
                }
              } catch (err) {
                result = { error: err instanceof Error ? err.message : String(err) };
              }
              const ok = !(result && typeof result === "object" && "error" in (result as Record<string, unknown>) && (result as Record<string, unknown>).error);
              // Tool-returned media (shape-based, tool-agnostic): screenshots,
              // media.put, a future image_gen — anything that produced media is
              // carried on the agent's own output so the closing chat_output
              // can attach it to the reply bubble.
              if (ok) carriedMedia.push(...extractMedia(result));
              if (streaming) {
                emit?.({
                  type: "tool",
                  id,
                  name,
                  args,
                  status: ok ? "ok" : "error",
                  summary: summarizeToolResult(result),
                  ...(ok ? {} : { error: (result as Record<string, unknown>).error }),
                  at: new Date().toISOString(),
                });
              }
              // Failed calls carry a self-correction hint: the tool's expected
              // parameters (name, type, description) are appended to the error
              // observation so a weak model can fix its next call instead of
              // repeating the same malformed one. Covers any tool / any missing
              // or mistyped arg — no per-field hints to maintain.
              if (!ok) {
                hint = ` — correct arguments for ${name}: ${toolArgsHint(toolMap, name)}`;
              }
            }
            sessionTurns.push({ role: "assistant", content: calls.length === 1 ? calls[0].raw : replyBody });
            const obs = `${name} result: ${JSON.stringify(result)}${hint}`;
            sessionTurns.push({ role: "tool", content: obs.length > MAX_TOOL_OBSERVATION_CHARS ? `${obs.slice(0, MAX_TOOL_OBSERVATION_CHARS)}\n…[observation truncated]` : obs });
          }
          continue;
        }

        const answerMatch = replyBody.trimStart().match(ANSWER_RE);
        // Prefer a clean `ANSWER:` block; otherwise strip leaked ReAct protocol
        // (<<...>> markers, TOOL:/ANSWER: lines, trailing tool echoes, a leading
        // {json} tool block, <tool>…</tool> observation dumps, raw /media refs)
        // so internal reasoning/working never reaches the end user. The sanitizer
        // runs on BOTH paths — a leading `ANSWER:` does NOT exempt the tail, or a
        // weak model's post-answer tool narration leaks verbatim.
        finalText = sanitizeFinal(answerMatch ? answerMatch[1] : replyBody);
        sessionTurns.push({ role: "assistant", content: finalText });
        if (streaming) emit?.({ type: "status", status: truncated ? "truncated" : "complete" });
        break;
      }

      // Never commit a stopped run into durable memory — the partial is not a
      // completed answer and would poison the next turn's recall with fragments.
      if (!stoppedByUser && key && memory) {
        await memory.append(key, sessionTurns.filter((t) => t.role !== "tool"));
      }

      if (streaming && !stoppedByUser) emit?.({ type: "status", status: truncated ? "truncated" : "complete" });

      return {
        text: finalText,
        fallback: false,
        ...(truncated && !stoppedByUser ? { truncated: true } : {}),
        ...(stoppedByUser ? { stoppedByUser: true } : {}),
        ...(carriedMedia.length ? { media: dedupeMedia(carriedMedia) } : {}),
      };
    });
  };
};

/**
 * Compact human-readable summary of a tool result for the chat tool cards.
 * The full result still feeds back to the model as the observation; this is
 * only what the card's collapsed line shows.
 */
function summarizeToolResult(result: unknown): string {
  const slice = (s: string): string => s.replace(/\s+/g, " ").trim().slice(0, 180);
  if (result === null || result === undefined) return "completed";
  if (typeof result === "string") return slice(result) || "completed";
  if (typeof result === "number" || typeof result === "boolean") return String(result);
  if (Array.isArray(result)) return `${result.length} item${result.length === 1 ? "" : "s"}`;
  if (typeof result === "object") {
    const o = result as Record<string, unknown>;
    if (o.error) return `error: ${slice(String(o.error))}`;
    if (o.ok === false && o.message) return slice(String(o.message));
    if (o.summary) return slice(String(o.summary));
    if (o.text && typeof o.text === "string") return slice(o.text);
    if (o.data !== undefined) return summarizeToolResult(o.data);
    if (o.url) return `saved: ${String(o.url)}`;
    const keys = Object.keys(o);
    if (keys.length) return `result (${keys.slice(0, 4).join(", ")}${keys.length > 4 ? ", …" : ""})`;
    return "completed";
  }
  return slice(JSON.stringify(result)) || "completed";
}

/**
 * Defensive sanitizer for agent text. Runs on EVERY final answer (clean
 * `ANSWER:` start or not): models regularly narrate protocol inside the reply -
 * `TOOL: browser {…}` calls, `<tool>browser result: {…}</tool>` observation
 * blocks, and raw `/media/…` screenshot refs — which would otherwise surface to
 * the end user as tool spill instead of prose. If an `ANSWER:` line appears
 * anywhere, keep everything after the last one (a weak model often prefixes the
 * protocol with `<<assistant>>` or a tool echo). Otherwise drop ReAct protocol
 * markers, keeping only user-facing prose. Empty if nothing survives.
 */
function sanitizeFinal(raw: string): string {
  // Protocol blocks are never user-facing prose — strip them before line work:
  // native <|tool_call|> markers, `<tool>…</tool>` observation blocks and any
  // dangling tag, plus full-line raw media refs (the engine re-attaches those
  // screenshots as chat media cards, so text copies are just noise).
  let s = raw
    .replace(NATIVE_CALL_RE, "")
    .replace(/<\|?tool_call\|?>/gi, "")
    .replace(/<\s*tool\s*>[\s\S]*?<\s*\/\s*tool\s*>/gi, "")
    .replace(/<\s*\/?\s*tool\s*>/gi, "");
  let lines = s.split("\n");
  let lastAnswerIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*ANSWER:/i.test(lines[i])) lastAnswerIdx = i;
  }
  if (lastAnswerIdx >= 0) {
    const answerHead = lines[lastAnswerIdx].replace(/^\s*ANSWER:\s*/i, "");
    lines = [answerHead, ...lines.slice(lastAnswerIdx + 1)];
  }
  return lines
    .map((l) => {
      const stripped = l
        .replace(/^<{2}[^>]*>{2}\s*/i, "")
        .replace(/^\s*(?:TOOL|ANSWER|browser\s+result|observation|observe|result)\s*:.*$/i, "")
        // Stray raw screenshot refs (`/media/media%2F…`) the model pasted into
        // prose — the card already shows them; text copies are stream noise.
        .replace(/(?:https?:)?\/media\/media%2F[^\s,)\]"']+/gi, "")
        .trim();
      // Drop a standalone JSON tool block (a model that wrapped `TOOL: browser
      // {…}` as raw JSON in the reply — see `extractBareJsonCalls`).
      if (stripped.startsWith("{") && stripped.endsWith("}")) return "";
      return stripped;
    })
    .filter(Boolean)
    .join("\n")
    .trim();
}
