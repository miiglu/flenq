/**
 * Binding resolution contract — the `{{step.<id>.<field>}}` mechanism (spec
 * §5, §6). A config value may be a literal OR an expression that references a
 * prior node's output. This module resolves expressions against a value map at
 * runtime.
 *
 * Value map shape at runtime: `{ [nodeId]: { [field]: unknown } }` — i.e. the
 * outputs of each executed block, keyed by node id.
 */

/** Expression placeholder, e.g. `{{step.abcdef1234.body}}` or `{{step.abcdef1234.rows[0].id}}`. */
export const BINDING_RE = /^\s*\{\{\s*(?:step|globals|secret)\.[\[\]\w.-]+\s*\}\}\s*$/;
/** Prior-block output reference: `{{step.<id>.<path>}}`. */
export const STEP_BINDING_RE = /^\s*\{\{\s*step\.([\w-]+)(?:\.([\[\]\w.-]+))?\s*\}\}\s*$/;
/** Run-global reference: `{{globals.<path>}}` (e.g. `{{globals.runId}}`, `{{globals._input.x}}`). */
export const GLOBALS_BINDING_RE = /^\s*\{\{\s*globals\.([\[\]\w.-]+)\s*\}\}\s*$/;
/** Vault secret reference: `{{secret.<name>}}` (dot) or `{{secret:<name>}}`
 *  (colon — the form the inspector's secret picker writes). */
export const SECRET_BINDING_RE = /^\s*\{\{\s*secret[:.]([\w.-]+)\s*\}\}\s*$/;

export type ValueMap = Record<string, Record<string, unknown>>;

export interface ResolveOptions {
  /** Per-node cached outputs keyed by node id. */
  outputs: ValueMap;
  /** Fallback lookup for unbound names (e.g. run globals). */
  globals?: Record<string, unknown>;
  /** Vault secrets resolved for this run (name → value). */
  secrets?: Record<string, unknown>;
}

/**
 * Walk a dotted/bracketed path into an object, e.g. `a.b` and `rows[0].id`
 * (both bracket and numeric-dot array indexing are supported). Returns the
 * value at the path, or `undefined` when any segment is missing/unreachable.
 */
export function deepGet(obj: unknown, path: string): unknown {
  const segments = path
    // Separate `foo[0]` into `foo` and `0`
    .replaceAll("[", ".[")
    .split(".")
    .flatMap((s) => (s.endsWith("]") ? [s.slice(0, s.indexOf("[")), s.slice(s.indexOf("[") + 1, -1)] : [s]))
    .filter((s) => s.length > 0);

  return segments.reduce<unknown>((acc, key) => {
    if (acc === null || acc === undefined) return undefined;
    if (typeof acc !== "object") return undefined;
    if (Array.isArray(acc) && /^\d+$/.test(key)) return acc[Number(key)];
    return (acc as Record<string, unknown>)[key];
  }, obj);
}

/**
 * Resolve a single value: if it matches `{{step.<id>.<field>}}` return the
 * referenced output, or `{{globals.<path>}}` return the run-global, or `{{secret.<name>}}`
 * return the vault value, or else return it as-is. Non-matching expressions are unevaluated and returned verbatim.
 */
export function resolveBinding(value: unknown, opts: ResolveOptions): unknown {
  if (typeof value !== "string") return value;
  const stepMatch = value.match(STEP_BINDING_RE);
  if (stepMatch) {
    const nodeId = stepMatch[1]!;
    const field = stepMatch[2];
    const nodeOutputs = opts.outputs[nodeId];
    if (!nodeOutputs) return undefined;
    if (field === undefined) return nodeOutputs;
    return deepGet(nodeOutputs, field);
  }
  const globalsMatch = value.match(GLOBALS_BINDING_RE);
  if (globalsMatch) {
    if (!opts.globals) return undefined;
    return deepGet(opts.globals, globalsMatch[1]!);
  }
  const secretMatch = value.match(SECRET_BINDING_RE);
  if (secretMatch) {
    if (!opts.secrets) return undefined;
    return opts.secrets[secretMatch[1]!];
  }
  return value;
}

const EMBEDDED_STEP_RE = /\{\{\s*step\.([\w-]+)(?:\.([\[\]\w.-]+))?\s*\}\}/g;
const EMBEDDED_GLOBALS_RE = /\{\{\s*globals\.([\[\]\w.-]+)\s*\}\}/g;
const EMBEDDED_SECRET_RE = /\{\{\s*secret[:.]([\w.-]+)\s*\}\}/g;

/** Embedded-binding regexes, exported so executors (run_code) reuse the same
 *  placeholder syntax while choosing their own interpolation formatting. */
export { EMBEDDED_STEP_RE, EMBEDDED_GLOBALS_RE, EMBEDDED_SECRET_RE };

/** Resolve every value in a node config against the outputs map. Handles both exact `{{ }}` and embedded `hello {{ step... }}` bindings. */
export function resolveNodeConfig(
  config: Record<string, unknown>,
  opts: ResolveOptions,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    out[key] = resolveDeep(value, opts);
  }
  return out;
}

/**
 * Resolve a single config value, recursing into nested objects/arrays so
 * bindings inside structured fields (e.g. `values: { status: "{{ step.x.status }}" }`)
 * are substituted before execution — the same way top-level prompt strings are.
 */
function resolveDeep(value: unknown, opts: ResolveOptions): unknown {
  if (typeof value === "string" && value.includes("{{")) {
    // Exact binding -> return typed value (number/boolean/object) for condition leftValue
    const exact = resolveBinding(value, opts);
    if (exact !== value) return exact;
    // Embedded bindings -> string interpolation
    let str = value;
    str = str.replace(EMBEDDED_STEP_RE, (_m, nodeId: string, field: string | undefined) => {
      const nodeOutputs = opts.outputs[nodeId];
      if (!nodeOutputs) return _m;
      const v = field === undefined ? nodeOutputs : deepGet(nodeOutputs, field);
      return v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v);
    });
    str = str.replace(EMBEDDED_GLOBALS_RE, (_m, path: string) => {
      if (!opts.globals) return _m;
      const v = deepGet(opts.globals, path);
      return v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v);
    });
    str = str.replace(EMBEDDED_SECRET_RE, (_m, name: string) => {
      if (!opts.secrets) return _m;
      const v = opts.secrets[name];
      return v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v);
    });
    return str;
  }
  if (Array.isArray(value)) return value.map((v) => resolveDeep(v, opts));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = resolveDeep(v, opts);
    return out;
  }
  return resolveBinding(value, opts);
}

export function isBinding(value: unknown): value is string {
  return typeof value === "string" && BINDING_RE.test(value);
}

export function collectSecretNames(graph: { nodes: Array<{ config?: Record<string, unknown> }> }): string[] {
  const out = new Set<string>();
  const scan = (v: unknown) => {
    if (typeof v === "string" && v.includes("{{")) {
      const em = v.match(SECRET_BINDING_RE);
      if (em) out.add(em[1]!);
      for (const m of v.matchAll(EMBEDDED_SECRET_RE)) out.add(m[1]!);
    } else if (Array.isArray(v)) v.forEach(scan);
    else if (v && typeof v === "object") Object.values(v as Record<string, unknown>).forEach(scan);
  };
  for (const n of graph.nodes) if (n.config) scan(n.config);
  return [...out];
}
