/**
 * Built-in block catalog — concrete declarations for Flenq's native blocks,
 * built on the `BlockType` schema. Each entry is a declaration consumed by the
 * editor (form renderers) AND the interpreter (executor dispatch).
 */
import type { BlockType } from "../block/block";
import { CATALOG_GROUP } from "../enums";

export const BLOCK_TYPES: Record<string, BlockType> = {
  // ── Triggers ────────────────────────────────────────────────────────────
  trigger_http_webhook: {
    type: "trigger_http_webhook",
    displayName: "Webhook",
    group: CATALOG_GROUP.Triggers,
    inputs: [],
    outputs: ["main"],
    properties: [
      { type: "notice", name: "notice", displayName: "Notice", noticeText: "Triggers on an inbound HTTP request." },
      { type: "string", name: "method", displayName: "Method", defaultValue: "POST" },
      { type: "string", name: "path", displayName: "Path", placeholder: "/hook" },
      { type: "boolean", name: "respondImmediately", displayName: "Respond immediately", defaultValue: true },
    ],
    executor: "trigger_http_webhook",
  },
  trigger_scheduler: {
    type: "trigger_scheduler",
    displayName: "Scheduler",
    group: CATALOG_GROUP.Triggers,
    inputs: [],
    outputs: ["main"],
    properties: [
      { type: "notice", name: "notice", displayName: "Notice", noticeText: "Triggers the flow on a schedule: recurring (cron) or one-shot at an exact time." },
      {
        type: "options",
        name: "mode",
        displayName: "Schedule type",
        options: [
          { name: "Recurring (cron)", value: "cron" },
          { name: "One-shot (exact time)", value: "fireAt" },
        ],
        defaultValue: "cron",
      },
      { type: "string", name: "cron", displayName: "Cron expression", placeholder: "0 9 * * *" },
      { type: "datetime", name: "fireAt", displayName: "Fire at", includeTime: true, format: "epochms" },
      { type: "options", name: "timezone", displayName: "Timezone", defaultValue: "UTC", loadOptionsMethod: "timezones", description: "IANA timezone for cron evaluation." },
    ],
    executor: "trigger_scheduler",
  },
  wait_for_inbound: {
    type: "wait_for_inbound",
    displayName: "Wait / Listen",
    group: CATALOG_GROUP.Triggers,
    inputs: ["main"],
    outputs: ["main"],
    properties: [
      {
        type: "notice",
        name: "notice",
        displayName: "Wait / Listen",
        noticeText: "Events wake the flow one at a time: a chat message, a button tap, a poll vote, a webhook, a schedule, or an approval. Narrow what wakes it with Listen for / Channel / When, or leave everything open. The event that just came in is this block's output: its text, extra data, channel, and when it arrived. Hold overrides the internal re-check wait (default 24 hours).",
      },
      {
        type: "options",
        name: "listen",
        displayName: "Listen for",
        loadOptionsMethod: "eventKinds",
        defaultValue: "any",
        description: "Which kind of event wakes the flow. Any = every event passes.",
      },
      {
        type: "options",
        name: "channel",
        displayName: "Channel",
        loadOptionsMethod: "channelsWithAny",
        defaultValue: "any",
        description: "Only wake for events arriving on this channel. Any = every channel passes.",
      },
      { type: "filter", name: "conditions", displayName: "When" },
      {
        type: "string",
        name: "hold",
        displayName: "Hold",
        placeholder: "e.g. 2 hours",
        description: "Override how long the flow quietly waits before re-checking for events. Leave empty for the default (24 hours).",
      },
    ],
    executor: "wait_for_inbound",
  },
  trigger_data_change: {
    type: "trigger_data_change",
    displayName: "Data change",
    group: CATALOG_GROUP.Triggers,
    inputs: [],
    outputs: ["main"],
    properties: [
      {
        type: "code",
        name: "rowFilter",
        displayName: "Only when row matches (JSON)",
        language: "json",
        placeholder: '{ "status": "open", "amount": 100 }',
        description: "Optional: only fire when the changed row matches every field here (equality). Works on the row payload — the added/edited row, or the removed row for deletes. Leave empty to fire on every change that matches the kind.",
      },
      {
        type: "notice",
        name: "notice",
        displayName: "Data change",
        noticeText: "Fires whenever selected data changes — a row added, edited, or removed in a connected table. The changed data arrives as this block's output, so the blocks after it can use it.",
      },
      {
        type: "options",
        name: "connection",
        displayName: "Connection",
        loadOptionsMethod: "connections",
        description: "Database whose table to watch.",
      },
      { type: "string", name: "table", displayName: "Table", placeholder: "users", description: "Table to watch for changes." },
      {
        type: "options",
        name: "watchMode",
        displayName: "Watch mode",
        options: [
          { name: "Platform (managed)", value: "platform" },
          { name: "Poll on an interval", value: "poll" },
          { name: "Webhook (push)", value: "webhook" },
        ],
        defaultValue: "platform",
        description: "How to detect changes: Platform — events fired as writes happen; Poll — check the table on a schedule; Webhook — an external source lets you know on change.",
      },
      {
        type: "options",
        name: "changeType",
        displayName: "Row change",
        options: [
          { name: "Any change", value: "any" },
          { name: "Added rows (insert)", value: "insert" },
          { name: "Changed rows (update)", value: "update" },
          { name: "Removed rows (delete)", value: "delete" },
        ],
        defaultValue: "any",
        description: "Which kind of change to watch. Any = all of them; Added = new rows; Changed = existing rows edited; Removed = rows deleted. Poll mode can only detect Added rows — picking Changed/Removed with Poll fails the install. Webhook pushes must declare kind (insert/update/delete) to pass a specific filter.",
      },
      { type: "number", name: "pollInterval", displayName: "Check every (seconds)", min: 10, defaultValue: 60, description: "How often to check the table for changes (Poll mode only; watches for added rows)." },
    ],
    executor: "trigger_data_change",
  },

  // ── Logic ───────────────────────────────────────────────────────────────
  condition: {
    type: "condition",
    displayName: "If (Branch)",
    group: CATALOG_GROUP.Logic,
    inputs: ["main"],
    outputs: ["main", "main"],
    outputNames: ["true", "false"],
    properties: [
      { type: "notice", name: "notice", displayName: "Notice", noticeText: "Evaluates rules and routes the item to true or false." },
      { type: "filter", name: "conditions", displayName: "Conditions" },
    ],
    executor: "condition",
  },
  switch: {
    type: "switch",
    displayName: "Switch / Router",
    group: CATALOG_GROUP.Logic,
    inputs: ["main"],
    outputs: ["case", "case", "default"],
    outputNames: ["case", "case", "default"],
    properties: [
      { type: "notice", name: "notice", displayName: "Notice", noticeText: "Routes to the first matching case; otherwise to the default output. Each case reuses the If condition grammar." },
      { type: "switch", name: "cases", displayName: "Cases" },
    ],
    executor: "switch",
  },
  delay: {
    type: "delay",
    displayName: "Wait",
    group: CATALOG_GROUP.Logic,
    inputs: ["main"],
    outputs: ["main"],
    properties: [
      { type: "number", name: "amount", displayName: "Amount" },
      { type: "options", name: "unit", displayName: "Unit", options: [
        { name: "Seconds", value: "seconds" },
        { name: "Minutes", value: "minutes" },
        { name: "Hours", value: "hours" },
      ], defaultValue: "seconds" },
    ],
    executor: "delay",
  },
  run_code: {
    type: "run_code",
    displayName: "Custom Script",
    group: CATALOG_GROUP.Logic,
    inputs: ["main"],
    outputs: ["main"],
    properties: [
      {
        type: "notice",
        name: "notice",
        displayName: "Custom Script",
        noticeText: "Runs a JavaScript function body in place. Write pure JS, use `input` for values bound into the block and `globals` for run context (run id, session, timestamp). `return` any value/object — it becomes this block's output for downstream blocks. No internet, files, or imports inside the code.",
      },
      { type: "code", name: "code", displayName: "Code (JS)", language: "js", placeholder: "return { letter: input.name[0], score: input.score * 2 }" },
      {
        type: "number",
        name: "timeoutMs",
        displayName: "Timeout (ms)",
        defaultValue: 5000,
        min: 100,
        max: 60000,
        step: 100,
        description: "Kill the script if it runs longer than this.",
      },
    ],
    executor: "run_code",
  },

  // ── Custom block (user-authored sub-flow, wired on the canvas) ───────────
  // Distinct from an agent callable: this is invoked by graph traversal (the
  // interpreter), not by the model. Runs the referenced saved sub-flow (a
  // `userFlows` row of kind `custom_block`) via the engine `callFlow` seam.
  custom: {
    type: "custom",
    displayName: "Function",
    group: CATALOG_GROUP.Logic,
    inputs: ["main"],
    outputs: ["main"],
    properties: [
      { type: "notice", name: "notice", displayName: "Function", noticeText: "Runs a saved Function (sub-flow) in place. The sub-flow's node outputs are available downstream as this block's output." },
    ],
    executor: "custom",
  },

  // ── Data ────────────────────────────────────────────────────────────────
  data_store: {
    type: "data_store",
    displayName: "Store / Query",
    group: CATALOG_GROUP.Data,
    inputs: ["main"],
    outputs: ["main"],
    properties: [
      { type: "notice", name: "notice", displayName: "Data store", noticeText: "Read or write records in a connected database. Connect your own database in Settings. Tip: you can use a value from an earlier block anywhere below (e.g. a field from a Webhook)." },
      { type: "options", name: "connection", displayName: "Connection", loadOptionsMethod: "connections", description: "Database to operate on." },
      { type: "options", name: "operation", displayName: "Operation", options: [
        { name: "Select (read rows)", value: "select" },
        { name: "Insert (create row)", value: "insert" },
        { name: "Update (edit row)", value: "update" },
        { name: "Delete (remove row)", value: "delete" },
        { name: "Query (raw SQL)", value: "query" },
      ], defaultValue: "select" },
      { type: "string", name: "table", displayName: "Table", placeholder: "users", description: "Name of the table to use. You can use a value from an earlier block." },
      { type: "string", name: "columns", displayName: "Columns", placeholder: "id, email, status", description: "Which columns to return, separated by commas. Leave blank for all. (Select only)" },
      { type: "code", name: "where", displayName: "Where (filter)", language: "javascript", description: "Filter the rows, e.g. status = 'active'. You can use a value from an earlier block.", placeholder: "status = 'active'" },
      { type: "code", name: "values", displayName: "Values (JSON)", language: "json", description: "The row data for Insert, or the column values for Update. You can use values from earlier blocks.", placeholder: '{ "email": "customer@example.com" }' },
      { type: "code", name: "sql", displayName: "SQL", language: "javascript", description: "A raw SQL statement. You can use values from earlier blocks.", placeholder: "SELECT * FROM users WHERE id = 123" },
      { type: "number", name: "limit", displayName: "Limit", min: 0, defaultValue: 50, description: "Most rows to return. (Select only)" },
    ],
    executor: "data_store",
  },

  // ── Media / Storage (R2-backed; connector domain) ────────────────────────
  media: {
    type: "media",
    displayName: "Storage",
    group: CATALOG_GROUP.Data,
    inputs: ["main"],
    outputs: ["main"],
    properties: [
      { type: "notice", name: "notice", displayName: "Storage", noticeText: "Store or retrieve files, images, and attachments. Connect it to the block whose output you want to save, or bind a value to Content." },
      { type: "options", name: "operation", displayName: "Operation", options: [
        { name: "Store", value: "put" },
        { name: "Retrieve", value: "get" },
        { name: "Delete", value: "delete" },
      ], defaultValue: "put" },
      { type: "code", name: "data", displayName: "Content (to store)", language: "js", placeholder: "Bind a value from an earlier block, e.g. an AI image or web search result", description: "What to save. Leave wired via an upstream block or bind here with the 🔗 picker." },
      { type: "string", name: "key", displayName: "Name (optional)", placeholder: "banner", description: "A label for this stored item. Keys are namespaced per flow, so no clashes. Leave blank to auto-generate." },
      { type: "string", name: "fileName", displayName: "File name (optional)", placeholder: "report.txt", description: "Extends the key, e.g. sets the extension." },
      { type: "options", name: "contentType", displayName: "Content type", options: [
        { name: "Auto", value: "" },
        { name: "Text", value: "text/plain" },
        { name: "JSON", value: "application/json" },
        { name: "CSV", value: "text/csv" },
        { name: "PNG image", value: "image/png" },
        { name: "JPEG image", value: "image/jpeg" },
        { name: "PDF", value: "application/pdf" },
        { name: "Generic file", value: "application/octet-stream" },
      ], defaultValue: "" },
    ],
    executor: "media",
  },

  // ── HTTP ────────────────────────────────────────────────────────────────
  http_request: {
    type: "http_request",
    displayName: "HTTP Request",
    group: CATALOG_GROUP.Channel,
    inputs: ["main"],
    outputs: ["main"],
    properties: [
      { type: "options", name: "method", displayName: "Method", options: [
        { name: "GET", value: "GET" },
        { name: "POST", value: "POST" },
        { name: "PUT", value: "PUT" },
        { name: "PATCH", value: "PATCH" },
        { name: "DELETE", value: "DELETE" },
      ], defaultValue: "GET" },
      { type: "string", name: "url", displayName: "URL", placeholder: "https://api.example.com", description: "The full request URL — required; must start with https:// or http:// (e.g. https://api.example.com)." },
      { type: "code", name: "headers", displayName: "Headers (JSON)", language: "json" },
      { type: "code", name: "body", displayName: "Body (JSON)", language: "json" },
    ],
    executor: "http_request",
  },

  web_search: {
    type: "web_search",
    displayName: "Web Search",
    group: CATALOG_GROUP.Ai,
    inputs: ["main"],
    outputs: ["main"],
    properties: [
      { type: "notice", name: "notice", displayName: "Web Search", noticeText: "Search the web through a provider. Platform (managed) uses Cloudflare Web Search and needs no API key. Bring-your-own providers stay locked until you unlock them." },
      { type: "options", name: "provider", displayName: "Provider", options: [
        { name: "Platform (managed)", value: "platform" },
        { name: "Brave", value: "brave" },
        { name: "Tavily", value: "tavily" },
        { name: "SerpAPI", value: "serpapi" },
        { name: "Google", value: "google" },
      ], defaultValue: "platform" },
      { type: "boolean", name: "unlockProviders", displayName: "Unlock BYO providers", defaultValue: false, description: "Shows the bring-your-own providers (Brave, Tavily, SerpAPI, Google). Each needs its own API key." },
      { type: "options", name: "searchProvider", displayName: "Search engine", options: [
        { name: "Exa", value: "exa" },
        { name: "Ceramic", value: "ceramic" },
        { name: "Linkup", value: "linkup" },
      ], defaultValue: "exa", description: "Which search provider backs the managed search." },
      { type: "notice", name: "noticeSearxng", displayName: "Platform + SearXNG", noticeText: "For the Platform provider you can optionally point to your own SearXNG instance (URL below); otherwise Platform uses the managed Cloudflare search.", },
      { type: "string", name: "endpoint", displayName: "SearXNG endpoint", placeholder: "https://your-searxng", description: "Optional self-hosted SearXNG JSON instance. When set, the Platform provider queries it directly instead of the managed search." },
      { type: "code", name: "query", displayName: "Query", language: "js", placeholder: "latest news on carbon pricing", description: "What to search for. You can use a value from an earlier block." },
      { type: "string", name: "apiKey", displayName: "API key", placeholder: "Your provider API key", description: "Required for the selected provider (except Platform). Add it once as a secret in Settings." },
      { type: "string", name: "cx", displayName: "Search engine ID", placeholder: "your-cx-id", description: "Google Programmable Search engine ID. Shown for Google." },
      { type: "number", name: "count", displayName: "Results", min: 1, defaultValue: 5, description: "How many results to return." },
      { type: "string", name: "language", displayName: "Language", placeholder: "en", description: "Results language code (optional)." },
    ],
    executor: "web_search",
  },

  // ── AI ──────────────────────────────────────────────────────────────────
  ai: {
    type: "ai",
    displayName: "AI",
    group: CATALOG_GROUP.Ai,
    inputs: ["main"],
    outputs: ["main"],
    properties: [
      { type: "options", name: "operation", displayName: "Operation", options: [
        { name: "Understand", value: "understand" },
        { name: "Generate", value: "generate" },
        { name: "Reason", value: "reason" },
      ], defaultValue: "generate" },
      { type: "options", name: "provider", displayName: "Provider", loadOptionsMethod: "aiProviders", description: "Defaults to Platform; override with a BYOK provider." },
      { type: "string", name: "apiKey", displayName: "API key", placeholder: "sk-... or {{ secret:openai_key }}", description: "Required when provider is not Platform. Use {{ secret:name }} from Vault (dedicated auto-fills)." },
      { type: "options", name: "model", displayName: "Model", loadOptionsMethod: "aiModels" },
      { type: "options", name: "visionModel", displayName: "Vision model (image turns)", loadOptionsMethod: "visionModels", description: "Which model reads attached images. Automatic = swap to llama-3.2-11b-vision; pick a pinned model; or 'No vision' to ignore images entirely. BYOK models already read images and ignore this." },
      { type: "code", name: "prompt", displayName: "Prompt (bindable)", language: "js" },
      { type: "number", name: "temperature", displayName: "Temperature", defaultValue: 0.7, min: 0, max: 2, step: 0.1 },
    ],
    executor: "ai",
  },

  vision: {
    type: "vision",
    displayName: "Vision",
    group: CATALOG_GROUP.Ai,
    inputs: ["main"],
    outputs: ["main"],
    properties: [
      { type: "notice", name: "notice", displayName: "Notice", noticeText: "Analyze an image and get a text answer back — describe what's in it, read any text it contains, or answer a question about it. As an AI Agent tool it can 'see' an image on demand." },
      { type: "options", name: "provider", displayName: "Provider", loadOptionsMethod: "aiProviders", description: "Platform uses a Cloudflare vision model, no key needed. OpenAI, Claude and Gemini read images natively using their API key from Vault." },
      { type: "string", name: "apiKey", displayName: "API key", placeholder: "sk-... or {{ secret:openai_key }}", description: "Required when provider is not Platform. Use {{ secret:name }} from Vault." },
      { type: "options", name: "model", displayName: "Model (image analysis)", loadOptionsMethod: "imageModels", defaultValue: "@cf/meta/llama-3.2-11b-vision-instruct", description: "Vision-capable models for the chosen provider — never text-only options. Platform lists the vision model; BYOK providers list their multimodal models." },
      { type: "string", name: "imageUrl", displayName: "Image", placeholder: "A chat attachment, stored file, or https image URL", description: "The image to analyze: a chat attachment ({{ step.<chat_input>.media[0].url }}), something stored earlier in the flow, or any public https image URL." },
      { type: "code", name: "question", displayName: "Question (bindable)", language: "js", placeholder: "Describe this image in detail, reading any text it contains." },
      { type: "number", name: "maxOutputTokens", displayName: "Max output tokens", defaultValue: 512, min: 0, step: 128, description: "Cap on the description length. 0/absent = the model's own maximum." },
    ],
    executor: "vision",
  },

  image_gen: {
    type: "image_gen",
    displayName: "Image Generator",
    group: CATALOG_GROUP.Ai,
    inputs: ["main"],
    outputs: ["main"],
    properties: [
      { type: "notice", name: "notice", displayName: "Notice", noticeText: "Creates an image from a prompt and attaches it to your flow (downstream chat_output shows it in the conversation). Costs tokens per run — pick a fast model (FLUX.1 Schnell, Nano Banana 2 Lite) for high-volume flows." },
      { type: "options", name: "provider", displayName: "Provider", loadOptionsMethod: "imageGenProviders", description: "Platform is zero-setup. OpenAI and Gemini need their API key in Vault. Claude and Replicate aren't available for generation." },
      { type: "string", name: "apiKey", displayName: "API key", placeholder: "sk-... or {{ secret:openai_key }}", description: "Required for OpenAI or Gemini. Use {{ secret:name }} from Vault." },
      { type: "options", name: "model", displayName: "Model (image generation)", loadOptionsMethod: "imageGenModels", defaultValue: "@cf/black-forest-labs/flux-1-schnell", description: "Image-generation models for the selected provider — the dedicated list, never mixed with text or vision models. Cost varies per model." },
      { type: "code", name: "prompt", displayName: "Prompt (bindable)", language: "js", placeholder: "a neon hummingbird, studio lighting, 4k" },
      { type: "string", name: "image", displayName: "Reference image (bindable)", placeholder: "A chat attachment, stored file, or https image URL — optional", description: "Optional input image for edit/img2img models (FLUX.2, SDXL, gpt-image, Nano Banana). Reference it like {{ step.<chat_input>.media[0].url }}. FLUX.1 Schnell generates from text only — leave empty to start from a prompt." },
      { type: "string", name: "negativePrompt", displayName: "Negative prompt", placeholder: "blurry, low quality", description: "Things to avoid in the image (optional)." },
    ],
    executor: "image_gen",
  },

  // ── Memory (shareable, measurable conversation store) ─────────────────────
  memory: {
    type: "memory",
    displayName: "Memory",
    group: CATALOG_GROUP.Data,
    inputs: [],
    outputs: ["main"],
    properties: [
      { type: "options", name: "sessionKey", displayName: "Memory scope", options: [
        { value: "session", name: "This conversation" },
        { value: "agent", name: "All my conversations" },
      ], defaultValue: "session", description: "What this memory remembers. Wire this node into an agent's Memory input to share the same scope." },
      { type: "number", name: "maxTurns", displayName: "Max turns kept", defaultValue: 20, min: 1, max: 200, step: 1 },
      { type: "string", name: "query", displayName: "Recall query (semantic)", placeholder: "what does the user prefer?", description: "If set, runs durable semantic recall over the agent's long-term memory (vector search with keyword fallback) and returns it as `recall`. Empty when nothing matches." },
      { type: "string", name: "remember", displayName: "Remember fact", placeholder: "user is vegan", description: "If set, stores this fact durably in the agent's long-term memory, so future conversations can recall it." },
    ],
    executor: "memory",
  },

  // ── Agent (tool-calling + memory) ────────────────────────────────────────
  agent: {
    type: "agent",
    displayName: "AI Agent",
    group: CATALOG_GROUP.Ai,
    inputs: ["main", "memory"],
    outputs: ["main"],
    properties: [
      { type: "notice", name: "notice", displayName: "Notice", noticeText: "The agent works step by step: it decides what to do, uses the tool blocks you wire in, sees the result, and repeats until it has an answer. Wire a Memory node into the 'memory' input to give it context." },
      { type: "options", name: "provider", displayName: "Provider", loadOptionsMethod: "aiProviders", description: "Defaults to Platform; override with a BYOK provider." },
      { type: "string", name: "apiKey", displayName: "API key", placeholder: "sk-... or {{ secret:openai_key }}", description: "Required when provider is not Platform. Use {{ secret:name }} from Vault." },
      { type: "options", name: "model", displayName: "Model", loadOptionsMethod: "aiModels" },
      { type: "options", name: "visionModel", displayName: "Vision model (image turns)", loadOptionsMethod: "visionModelsAll", description: "Which model reads images the user attaches. Automatic = swap to llama-3.2-11b-vision; pick any wired provider (Platform, OpenAI, Gemini, Claude — BYOK need their own key), or 'No vision' to ignore images entirely. Independent of the agent's main provider." },
      { type: "string", name: "visionApiKey", displayName: "Vision API key", placeholder: "sk-... or {{ secret:openai_key }}", description: "For standalone BYOK vision models (OpenAI/Gemini/Claude) whose provider differs from the agent's main provider. Use {{ secret:name }} from Vault; empty reuses the agent's API key when providers match." },
      { type: "options", name: "imageGenModel", displayName: "Image model (image_gen tool)", loadOptionsMethod: "imageGenModelsAll", defaultValue: "@cf/black-forest-labs/flux-1-schnell", description: "Default generation model when the agent calls the image_gen tool and the model doesn't pick one itself. Lists every wiring (Platform, OpenAI, Gemini) — independent of the agent's main provider. BYOK image models need an API key (the Image API key field, or the agent's own key when providers match)." },
      { type: "string", name: "imageGenApiKey", displayName: "Image API key (image_gen tool)", placeholder: "sk-... or {{ secret:openai_key }}", description: "For BYOK image models (OpenAI/Gemini) when their provider differs from the agent's main provider. Use {{ secret:name }} from Vault; empty reuses the agent's API key when providers match." },
      { type: "code", name: "systemPrompt", displayName: "System prompt (bindable)", language: "js" },
      { type: "code", name: "prompt", displayName: "User message (bindable)", language: "js" },
      { type: "collection", name: "tools", displayName: "Tools (block types it may call)" },
      { type: "number", name: "maxSteps", displayName: "Max tool steps", defaultValue: 5, min: 1, max: 10, step: 1 },
      { type: "number", name: "maxOutputTokens", displayName: "Max output tokens", defaultValue: 0, min: 0, step: 128, description: "Cap on generated tokens per model call. 0/absent = the model's own maximum (from the shared MODEL_MAX_OUTPUTS table); a positive value is clamped to that maximum." },
      { type: "options", name: "memoryKey", displayName: "Conversation memory", options: [
        { value: "off", name: "Off (stateless)" },
        { value: "session", name: "Remember this conversation" },
        { value: "agent", name: "Remember across all conversations" },
      ], defaultValue: "session", description: "Enables durable conversation memory. Wire a Memory node into the Memory input to share its scope instead." },
    ],
    executor: "agent",
  },

  // ── Browser ─────────────────────────────────────────────────────────────
  browser: {
    type: "browser",
    displayName: "Browser",
    group: CATALOG_GROUP.Browser,
    inputs: ["main"],
    outputs: ["main"],
    properties: [
      { type: "notice", name: "notice", displayName: "Browser", noticeText: "Headless automation: the block runs a real remote browser by default, without minting Live View. Use Live view when the user asks to see it, and Human assist (handoff) to have a person resolve CAPTCHAs / bot verification." },
      { type: "string", name: "url", displayName: "URL", placeholder: "https://example.com" },
      { type: "options", name: "action", displayName: "Action", options: [
        { name: "Open page", value: "goto" },
        { name: "Extract", value: "extract" },
        { name: "Fill form", value: "fill" },
        { name: "Click", value: "click" },
        { name: "AI extraction", value: "ai_extract" },
        { name: "Agentic · perform one action", value: "agentic" },
        { name: "Screenshot", value: "screenshot" },
        { name: "Live view", value: "live_view" },
        { name: "Human assist (handoff)", value: "handoff" },
        { name: "Quick · Get content", value: "content" },
        { name: "Quick · Read as Markdown", value: "markdown" },
        { name: "Quick · Get links", value: "links" },
        { name: "Quick · Extract structured JSON", value: "json" },
        { name: "Quick · Render PDF", value: "pdf" },
        { name: "Quick · Snapshot", value: "snapshot" },
        { name: "Quick · Scrape by selector", value: "scrape" },
        { name: "Quick · Accessibility tree", value: "accessibilityTree" },
      ], defaultValue: "goto" },
      { type: "string", name: "selector", displayName: "Selector/CSS", placeholder: ".result" },
      { type: "string", name: "text", displayName: "Text to type", placeholder: "value to fill", description: "Used by the Fill form action." },
      { type: "code", name: "prompt", displayName: "AI extraction prompt", language: "js" },
      { type: "string", name: "instructions", displayName: "Handoff instructions", placeholder: "Please verify the total and click Confirm", description: "Shown to the human in Live View during the Human assist (handoff) action." },
      { type: "number", name: "timeoutMs", displayName: "Handoff timeout (ms)", defaultValue: 0, min: 0, step: 1000, description: "0 = default (3 min). Max 30 min." },
      { type: "number", name: "expiresInMs", displayName: "Live view validity (ms)", defaultValue: 0, min: 0, step: 1000, description: "0 = default (5 min). Max 1 h. Live view URLs auto-re-mint before expiry." },
      { type: "number", name: "maxSeconds", displayName: "Wait (seconds)", defaultValue: 10 },
      { type: "options", name: "onChallenge", displayName: "When a bot/CAPTCHA check appears", options: [
        { name: "Pause for a human to verify (recommended)", value: "handoff" },
        { name: "Report to the agent without blocking", value: "report" },
        { name: "Abort the action", value: "abort" },
      ], defaultValue: "handoff", description: "All browser traffic is detected as automated. On Cloudflare-protected sites, WAF skip rules (Enterprise) are the proper allowlist path; otherwise human-in-the-loop completes the challenge." },
    ],
    executor: "browser",
  },

  // ── Chat / conversation (Langflow baseline) ─────────────────────────────
  chat_input: {
    type: "chat_input",
    displayName: "Chat Input",
    group: CATALOG_GROUP.Chat,
    inputs: [],
    outputs: ["main"],
    properties: [
      { type: "options", name: "channel", displayName: "Channel", loadOptionsMethod: "channels", description: "Which channel's message enters the graph." },
    ],
    executor: "chat_input",
  },
  chat_output: {
    type: "chat_output",
    displayName: "Chat Output",
    group: CATALOG_GROUP.Chat,
    inputs: ["main"],
    outputs: [],
    properties: [
      {
        type: "string",
        name: "text",
        displayName: "Message text",
        bindable: true,
        placeholder: "Type the reply, or bind {{ step... }} with the link picker",
        description: "The message this node sends. Type a literal, or bind an earlier block's output (e.g. an agent's reply).",
      },
      { type: "options", name: "channel", displayName: "Channel", loadOptionsMethod: "channels", description: "Which channel the reply leaves through." },
      { type: "boolean", name: "stream", displayName: "Stream response", defaultValue: true },
    ],
    executor: "chat_output",
  },

  // ── Telegram (standalone) — pinned-channel aliases of chat_input/chat_output.
  // Same executors, same runtime; these live in their own Integrations group so
  // they read as channels people can connect, not generic chat blocks. The
  // bot connection itself is wired at Settings → Integrations (flow-level).
  telegram_input: {
    type: "telegram_input",
    displayName: "Telegram On",
    description: "Receives a message a user sent to your linked Telegram bot (first block of a bot flow).",
    group: CATALOG_GROUP.Integrations,
    inputs: [],
    outputs: ["main"],
    properties: [
      {
        type: "notice",
        name: "notice",
        displayName: "Telegram On",
        noticeText: "Receives messages sent to your Telegram bot. Connect the bot in Settings → Integrations and it routes here — no per-node setup.",
      },
    ],
    executor: "chat_input",
  },
  telegram_output: {
    type: "telegram_output",
    displayName: "Telegram Out",
    description: "Sends the turn's reply to the user over your linked Telegram bot.",
    group: CATALOG_GROUP.Integrations,
    inputs: ["main"],
    outputs: [],
    properties: [
      {
        type: "notice",
        name: "notice",
        displayName: "Telegram Out",
        noticeText: "Delivers the reply to Telegram. Connection comes from the bot wiring (Settings → Integrations); no per-node setup needed.",
      },
      {
        type: "options",
        name: "action",
        displayName: "Typing indicator",
        options: [
          { name: "Off", value: "none" },
          { name: "Show typing", value: "typing" },
        ],
        defaultValue: "none",
        description: "Send a typing indicator before the message so the user sees the bot is working (sendChatAction).",
      },
      {
        type: "code",
        name: "keyboard",
        displayName: "Keyboard (buttons)",
        language: "json",
        placeholder: '{ "inline": true, "rows": [ [ { "text": "Yes", "callback_data": "yes" } ] ] }',
        description: "Buttons shown under/above the reply. Inline buttons carry callback_data/url (taps arrive as callback_query events). Reply keyboards show text buttons above the user's keyboard (mode markup/force/remove). On an Edit message, an empty inline keyboard (`{ \"inline\": true, \"rows\": [] }`) strips the tapped message's buttons.",
      },
      {
        type: "string",
        name: "editMessageId",
        displayName: "Edit message",
        bindable: true,
        placeholder: "Pick a messageId from an earlier block…",
        description: "Rewrite an already-sent Telegram message instead of sending a new one — the \"…✓\" pattern. Use the 🔗 picker to bind a Telegram Out node's returned messageId, or the tapped message's messageRef.messageId (so the tapped button's message itself is edited or cleared). A raw Telegram message id also works.",
      },
      {
        type: "boolean",
        name: "deleteMessage",
        displayName: "Delete message",
        defaultValue: false,
        description: "Remove the message instead of sending. Set Edit message (the target id) too.",
      },
      {
        type: "options",
        name: "kind",
        displayName: "Reply type",
        options: [
          { name: "Reply text", value: "text" },
          { name: "Send poll", value: "poll" },
          { name: "Send contact", value: "contact" },
          { name: "Send location", value: "location" },
          { name: "Send venue", value: "venue" },
        ],
        defaultValue: "text",
        description: "What this node delivers. Pick a type, then fill its config below — the matching config is sent instead of plain text (Telegram polls, contact cards, geo points, venues).",
      },
      {
        type: "string",
        name: "text",
        displayName: "Message text",
        bindable: true,
        placeholder: "Type the reply, or bind {{ step... }} with the link picker",
        description: "The message this node sends. Type a literal, or bind an earlier block's output (e.g. an agent's reply). Shown for Reply type \"text\" only.",
      },
      {
        type: "code",
        name: "pollConfig",
        displayName: "Poll",
        language: "json",
        description: 'The poll this node sends: question, options (2 to 10), plus optional quiz (with its 0-based correct_option_id), anonymous, multiple-answers and an open window in seconds. Votes arrive as poll_answer events.',
      },
      {
        type: "code",
        name: "contactConfig",
        displayName: "Contact",
        language: "json",
        description: "The contact card this node shares: phone number and first name, plus an optional last name.",
      },
      {
        type: "code",
        name: "locationConfig",
        displayName: "Location",
        language: "json",
        description: "The map point this node sends: latitude and longitude, plus an optional live window in seconds.",
      },
      {
        type: "code",
        name: "venueConfig",
        displayName: "Venue",
        language: "json",
        description: "The place this node shares: latitude, longitude, title and address.",
      },
      {
        type: "boolean",
        name: "pinMessage",
        displayName: "Pin message",
        defaultValue: false,
        description: "Pin the delivered message in the chat after sending it (pinChatMessage).",
      },
      {
        type: "string",
        name: "forwardTo",
        displayName: "Forward to",
        bindable: true,
        placeholder: "-1001234567890 or @mychannel",
        description: "After sending, forward the delivered message to another chat — a raw chat id or a public @username (handoff / notify target).",
      },
      {
        type: "string",
        name: "replyToMessageId",
        displayName: "Reply to message",
        bindable: true,
        placeholder: "A prior message id…",
        description: "Send as a reply to a specific earlier message (Telegram reply thread).",
      },
      {
        type: "boolean",
        name: "mediaGroup",
        displayName: "Send media as album",
        defaultValue: false,
        description: "Deliver multiple media attachments as one Telegram album (sendMediaGroup, 2–10 items) instead of separate messages.",
      },
    ],
    executor: "chat_output",
  },
};

/** Per-node retry — inspector-configurable, defaults per block (0 for pure logic, 1 for I/O). */
const RETRY_PROPS = [
  { type: "number" as const, name: "retryCount", displayName: "Retries on failure", defaultValue: 0, min: 0, max: 5, description: "How many times to retry this block if it fails before marking it as error." },
  { type: "options" as const, name: "retryBackoff", displayName: "Retry backoff", options: [{ name: "Fixed (1s)", value: "fixed" }, { name: "Exponential", value: "exponential" }], defaultValue: "fixed" as const, description: "Delay strategy between retries." },
];
const RETRY_IO_DEFAULT = 1;
for (const t of ["http_request", "data_store", "ai", "agent", "browser", "web_search", "media", "memory"] as const) {
  const b = (BLOCK_TYPES as Record<string, BlockType>)[t];
  if (b) {
    // Clone props to avoid mutating shared array reference, then set IO default.
    b.properties = [...b.properties, ...RETRY_PROPS.map(p => p.name === "retryCount" ? { ...p, defaultValue: RETRY_IO_DEFAULT } : p)];
  }
}

const DECLARED_PROP = {
  type: "code" as const,
  name: "declaredOutputs",
  displayName: "Declared outputs (for bindings)",
  language: "json" as const,
  placeholder: '["customField"] or [{"path":"headers.x-custom","label":"X-Custom"}]',
  description: "Declare extra output fields so downstream bindings can pick them before any test run. Live outputs appear automatically after Test/Run.",
};
for (const key of Object.keys(BLOCK_TYPES)) {
  const b = (BLOCK_TYPES as Record<string, BlockType>)[key];
  if (b) b.properties = [...b.properties, DECLARED_PROP];
}

/** Enumerate all catalog entries (stable order for the palette). */
export function listBlockTypes(): BlockType[] {
  return Object.values(BLOCK_TYPES);
}

export function getBlockType(type: string): BlockType | undefined {
  return BLOCK_TYPES[type];
}

// Reference aliases so catalog + schema share the same line.
export type { BlockType };
