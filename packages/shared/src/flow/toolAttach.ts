/**
 * Callable-function → agent tool attachment contract. When a user attaches a
 * callable function (`kind: "callable"`) to an agent, the editor snapshots its
 * declared inputs into the agent node's `tools` config so the model knows the
 * exact parameters to pass for a `TOOL:` call. The engine (`agent` executor)
 * reads this shape at run time.
 *
 * The tool key (`name`) must match the engine's `TOOL:` regex, which only
 * accepts `[a-zA-Z0-9_-]`. Display names like "Calculate Shipping" are slugified
 * here so the model can actually address the tool; the original name rides along
 * as `label` for readability in the model prompt.
 */

import type { InputFieldType } from "./functionInputs";
import { parseFunctionInputs, getDeclaredFields } from "./functionInputs";

/** Built-in block tools an agent can call; slug keys must not collide with these. */
export const AGENT_TOOL_BLOCK_KEYS = ["http_request", "browser", "data_store", "media", "web_search", "vision", "image_gen"] as const;

/** A single parameter the model should pass for a callable function. */
export interface FunctionToolParam {
  name: string;
  type: InputFieldType;
  description?: string;
}

/**
 * A built-in block attached to an AI Agent as a tool, with optional per-tool
 * config (connection, provider, table…) that pre-fills the tool at call time.
 * The model's call-time arguments always win over these defaults. A plain string
 * entry (`"web_search"`) is the legacy equivalent of `{ key: "web_search" }`.
 */
export interface BlockToolSpec {
  /** Catalog block type key (e.g. "web_search", "data_store"). */
  key: string;
  /** Original display name (optional). */
  label?: string;
  /** Pre-bound config merged under the model's call-time arguments. */
  config?: Record<string, unknown>;
}

/** Normalize a block tool entry (string or spec object) to `{ key, config }`. */
export function toBlockTool(
  key: string,
  config?: Record<string, unknown>,
): BlockToolSpec {
  return { key, ...(config && Object.keys(config).length ? { config } : {}) };
}

/** The stored agent-tool entry for a callable function. */
export interface CallableToolSpec {
  /** Slug key the model addresses in `TOOL: <name>` (always `[a-zA-Z0-9_-]+`). */
  name: string;
  /** Saved function id resolved via `callFlow`. */
  subFlow: string;
  /** Original display name, shown to the model alongside the key. */
  label: string;
  /** Declared input fields (name/type/description) from the function schema. */
  schema: FunctionToolParam[];
}

/** Slugify a display name into a `TOOL:`-safe key; falls back to the id. */
export function slugifyToolKey(name: string, fallback: string): string {
  const key = name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return key || fallback;
}

/** Resolve a callable function record to its attach spec (schema + safe key). */
export function toCallableTool(
  fn: { id: string; name: string; inputs?: unknown },
  taken?: Set<string>,
): CallableToolSpec {
  const label = fn.name || fn.id;
  let key = slugifyToolKey(label, fn.id);
  if (taken?.has(key)) {
    let n = 2;
    while (taken.has(`${key}_${n}`)) n += 1;
    key = `${key}_${n}`;
  }
  taken?.add(key);

  const parsed = parseFunctionInputs(fn.inputs);
  let schema: FunctionToolParam[];
  if (parsed.inputSource === "workflowInputs") {
    schema = parsed.workflowInputs.values.map((v) => ({
      name: v.name,
      type: v.type,
      ...(v.description ? { description: v.description } : {}),
    }));
  } else {
    schema = getDeclaredFields(parsed).map((f) => ({ name: f.name, type: f.type }));
  }

  return { name: key, subFlow: fn.id, label, schema };
}