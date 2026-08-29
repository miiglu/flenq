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
      { type: "string", name: "timezone", displayName: "Timezone", defaultValue: "UTC" },
    ],
    executor: "trigger_scheduler",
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

  // ── Data ────────────────────────────────────────────────────────────────
  data_store: {
    type: "data_store",
    displayName: "Store / Query",
    group: CATALOG_GROUP.Data,
    inputs: ["main"],
    outputs: ["main"],
    properties: [
      { type: "options", name: "operation", displayName: "Operation", options: [
        { name: "Store", value: "store" },
        { name: "Query", value: "query" },
      ] },
      { type: "code", name: "query", displayName: "Query (JSON)", language: "json" },
    ],
    executor: "data_store",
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
      { type: "string", name: "url", displayName: "URL", placeholder: "https://api.example.com" },
      { type: "code", name: "headers", displayName: "Headers (JSON)", language: "json" },
      { type: "code", name: "body", displayName: "Body (JSON)", language: "json" },
    ],
    executor: "http_request",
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
      { type: "options", name: "provider", displayName: "Provider", loadOptionsMethod: "aiProviders", description: "Defaults to Workers AI; override with a BYOK provider." },
      { type: "options", name: "model", displayName: "Model", loadOptionsMethod: "aiModels" },
      { type: "code", name: "prompt", displayName: "Prompt (bindable)", language: "js" },
      { type: "number", name: "temperature", displayName: "Temperature", defaultValue: 0.7, min: 0, max: 2, step: 0.1 },
    ],
    executor: "ai",
  },

  // ── Memory (shareable, measurable conversation store) ─────────────────────
  memory: {
    type: "memory",
    displayName: "Memory",
    group: CATALOG_GROUP.Data,
    inputs: [],
    outputs: ["main"],
    properties: [
      { type: "options", name: "store", displayName: "Backing store", options: [
        { value: "session", name: "Session (fast, short-term)" },
        { value: "d1", name: "Database (durable)" },
        { value: "r2", name: "Blob storage (large transcripts)" },
      ], defaultValue: "session" },
      { type: "string", name: "sessionKey", displayName: "Session key (optional)", placeholder: "custom scope", description: "Defaults to the conversation/session id, so each chat keeps its own history. Set this to share one memory across conversations." },
      { type: "number", name: "maxTurns", displayName: "Max turns kept", defaultValue: 20, min: 1, max: 200, step: 1 },
      { type: "number", name: "retentionDays", displayName: "Retention (days)", defaultValue: 90, min: 1, max: 3650, step: 1 },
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
      { type: "options", name: "provider", displayName: "Provider", loadOptionsMethod: "aiProviders", description: "Defaults to Workers AI; override with a BYOK provider." },
      { type: "options", name: "model", displayName: "Model", loadOptionsMethod: "aiModels" },
      { type: "code", name: "systemPrompt", displayName: "System prompt (bindable)", language: "js" },
      { type: "code", name: "prompt", displayName: "User message (bindable)", language: "js" },
      { type: "collection", name: "tools", displayName: "Tools (block types it may call)" },
      { type: "number", name: "maxSteps", displayName: "Max tool steps", defaultValue: 5, min: 1, max: 10, step: 1 },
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
      { type: "string", name: "url", displayName: "URL", placeholder: "https://example.com" },
      { type: "options", name: "action", displayName: "Action", options: [
        { name: "Open page", value: "goto" },
        { name: "Extract", value: "extract" },
        { name: "Fill form", value: "fill" },
        { name: "Click", value: "click" },
        { name: "AI extraction", value: "ai_extract" },
        { name: "Agentic task", value: "agentic" },
      ], defaultValue: "goto" },
      { type: "string", name: "selector", displayName: "Selector/CSS", placeholder: ".result" },
      { type: "code", name: "prompt", displayName: "AI extraction prompt", language: "js" },
      { type: "number", name: "maxSeconds", displayName: "Wait (seconds)", defaultValue: 10 },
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
      { type: "options", name: "channel", displayName: "Channel", loadOptionsMethod: "channels", description: "Which channel the reply leaves through." },
      { type: "boolean", name: "stream", displayName: "Stream response", defaultValue: true },
    ],
    executor: "chat_output",
  },
};

/** Enumerate all catalog entries (stable order for the palette). */
export function listBlockTypes(): BlockType[] {
  return Object.values(BLOCK_TYPES);
}

export function getBlockType(type: string): BlockType | undefined {
  return BLOCK_TYPES[type];
}

// Reference aliases so catalog + schema share the same line.
export type { BlockType };
