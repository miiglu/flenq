import type { FieldRule } from "./types";

/**
 * Required (or effectively-required) fields per block. Verified against the
 * engine executors: an error rule fires where the executor throws or the step
 * provably no-ops; a warning rule fires where the step runs but does the wrong
 * thing (waits 0s, stores an empty file).
 */
export const FIELD_RULES: FieldRule[] = [
  {
    types: ["trigger_http_webhook"],
    path: "path",
    message: "Webhook has no path, so it can never receive a request",
    fix: "set Path, e.g. /hook",
  },
  {
    types: ["trigger_scheduler"],
    path: "cron",
    when: (c) => (c.mode ?? "cron") === "cron",
    message: "Recurring schedule has no cron expression",
    fix: "set a cron, e.g. 0 9 * * *",
  },
  {
    types: ["trigger_scheduler"],
    path: "fireAt",
    when: (c) => c.mode === "fireAt",
    message: "One-shot schedule has no fire time",
    fix: "set the Fire at time",
  },
  {
    types: ["trigger_data_change"],
    path: "table",
    message: "Data change trigger has no table to watch",
    fix: "set the table name, e.g. users",
  },
  {
    types: ["http_request"],
    path: "url",
    message: "HTTP Request has no URL",
    fix: "set a full URL, e.g. https://api.example.com/hook",
  },
  {
    types: ["run_code"],
    path: "code",
    message: "Custom Script has no code body",
    fix: "write the JS body, e.g. return { ok: true }",
  },
  {
    types: ["custom"],
    path: "subFlow",
    when: (c) => c.flow === undefined || c.flow === null,
    message: "Function block has no saved Function to run",
    fix: "pick the Function in the inspector",
  },
  {
    types: ["delay"],
    path: "amount",
    level: "warning",
    message: "Wait has no amount, so it waits 0 seconds",
    fix: "set how long to wait",
  },
  {
    types: ["ai"],
    path: "prompt",
    message: "AI block has no prompt",
    fix: "type a prompt or bind one from an earlier block",
  },
  {
    types: ["web_search"],
    path: "query",
    message: "Web Search has no query",
    fix: "type what to search for, or bind it from an earlier block",
  },
  {
    types: ["vision"],
    path: "imageUrl",
    message: "Vision has no image to analyze",
    fix: "set an image URL, e.g. {{ step.<chat_input>.media[0].url }}",
  },
  {
    types: ["image_gen"],
    path: "prompt",
    message: "Image Generator has no prompt",
    fix: "describe the image to create, or bind a prompt",
  },
  {
    types: ["browser"],
    path: "url",
    when: (c) => {
      const a = String(c.action ?? "goto");
      return a !== "live_view" && a !== "handoff";
    },
    message: "Browser has no URL to open",
    fix: "set the page URL, e.g. https://example.com",
  },
  {
    types: ["media"],
    path: "key",
    when: (c) => {
      const op = String(c.operation ?? "put");
      return op === "get" || op === "delete";
    },
    message: "Storage has no object name",
    fix: "set Name, or bind the key from an earlier block",
  },
  {
    types: ["media"],
    path: "data",
    level: "warning",
    when: (c) => (c.operation ?? "put") === "put",
    message: "Storage has no content, so an empty file is stored",
    fix: "bind content into Content, e.g. from an AI or HTTP block",
  },
];
