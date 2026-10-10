/** Blocks that FIRE a flow (B2). memory is deliberately absent — it is an
 *  entry node by shape (inputs: []) but never triggers anything. */
const TRIGGER_TYPES = new Set([
  "wait_for_inbound",
  "chat_input",
  "telegram_input",
]);

export function isTriggerType(type: string): boolean {
  return type.startsWith("trigger_") || TRIGGER_TYPES.has(type);
}

/** Empty = unset, null, or blank string. 0 / false count as set. */
export function isEmpty(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (typeof v === "string") return v.trim() === "";
  return false;
}

/** A value the engine will treat as a `{{ … }}` expression, not a literal. */
export function isBinding(v: unknown): boolean {
  return typeof v === "string" && v.includes("{{");
}

/** Embedded or whole-string `{{ step.<id>… }}` refs (inner captures the id). */
export const STEP_REF_RE = /\{\{\s*step\.([\w-]+)(?:\.([\[\]\w.-]+))?\s*\}\}/g;
/** Any `{{ … }}` token, for malformed-syntax detection. */
export const ANY_TOKEN_RE = /\{\{\s*([^}]*?)\s*\}\}/g;
export const BINDING_PREFIX_RE = /^(step|globals|secret)[.:]/;
