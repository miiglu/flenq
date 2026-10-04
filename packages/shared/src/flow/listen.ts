/**
 * Wait / Listen gate — decides whether an inbound event wakes a parked flow.
 *
 * A deployed flow with one or more `wait_for_inbound` blocks only runs a turn
 * when the inbound matches at least one block's filter. Non-matching events are
 * dropped at the park gate and the flow simply re-parks (keeps waiting).
 *
 * Config (per `wait_for_inbound` node):
 *   listen     event kind — "any" | "message" | "webhook" | "cron" | "approval" | "data_change"
 *   channel    channel — "any" | "telegram" | "web-chat" | … (default "any")
 *   conditions value filters (If grammar) evaluated against the inbound event
 *   hold       park-duration override (e.g. "2 hours") — wins over the engine
 *              default / binding when this block is the graph's first listener
 */
import { evaluateConditions } from "../conditions/evaluator";
import type { ConditionSchema } from "../conditions/schema";
import { resolveNodeConfig, deepGet } from "./bindings";

/** The subset of an inbound event the gate can see (the resume payload). */
export interface InboundEventView {
  event_id?: string;
  type?: string;
  channel?: string;
  message?: Record<string, unknown>;
  payload?: Record<string, unknown>;
  connectionId?: string;
  timestamp?: string;
}

/** Runtime config of a `wait_for_inbound` node (as stored in the graph). */
export interface WaitListenConfig {
  listen?: string;
  channel?: string;
  conditions?: ConditionSchema;
  hold?: string;
}

/**
 * Event kinds accepted by `listen` (matches `InboundEvent.type`). `callback_query`
 * is the inline-button tap kind the Telegram connector publishes (Tier 1);
 * `poll_answer` is a poll vote (Tier 2, §11.3).
 */
export const LISTEN_KINDS = ["any", "message", "webhook", "cron", "approval", "data_change", "callback_query", "poll_answer"] as const;
export type ListenKind = (typeof LISTEN_KINDS)[number];

/** Collect every `wait_for_inbound` node's id + config from a flow graph. */
export function waitListenNodes(graph: Record<string, unknown>): Array<{ nodeId: string; config: WaitListenConfig }> {
  const nodes = (graph as { nodes?: Array<{ id?: string; type?: string; config?: Record<string, unknown> }> })?.nodes ?? [];
  const out: Array<{ nodeId: string; config: WaitListenConfig }> = [];
  for (const n of nodes) {
    if (n?.type !== "wait_for_inbound") continue;
    out.push({ nodeId: n.id ?? "", config: (n.config ?? {}) as WaitListenConfig });
  }
  return out;
}

/**
 * Whether a single wait/listen block wants this event. Quick kind/channel checks
 * first; the value `conditions` are resolved against a synthetic outputs map in
 * which the block's own id yields the inbound event (so `{{step.<id>.message.*}}`
 * etc. resolve exactly as they would during a run). References to OTHER nodes'
 * outputs cannot be replayed at the gate (no prior-turn outputs persist), so
 * they resolve to `undefined` and fail the condition they appear in.
 */
export function inboundEventMatches(nodeConfig: WaitListenConfig, event: InboundEventView, nodeId?: string): boolean {
  const listen = nodeConfig.listen;
  if (listen && listen !== "any") {
    if (!event.type || event.type !== listen) return false;
  }
  const channel = nodeConfig.channel;
  if (channel && channel !== "any") {
    if (!event.channel || event.channel !== channel) return false;
  }
  const schema = nodeConfig.conditions;
  if (!schema || !Array.isArray(schema.conditions) || schema.conditions.length === 0) return true;
  // Resolve condition bindings against the inbound event as the block's own output.
  const syntheticOutputs = nodeId ? { [nodeId]: event as unknown as Record<string, unknown> } : {};
  const resolved = resolveNodeConfig({ conditions: schema as unknown as Record<string, unknown> }, {
    outputs: syntheticOutputs,
    globals: undefined,
    secrets: undefined,
  });
  const resolvedSchema = resolved.conditions as ConditionSchema | undefined;
  if (!resolvedSchema) return false;
  return evaluateConditions(resolvedSchema);
}

/**
 * Does ANY wait/listen block in the graph match this event? Empty result (no
 * listener blocks) means "pass everything" so the gate stays open for flows
 * that never added an explicit Wait / Listen block.
 */
export function eventPassesListenGate(
  graph: Record<string, unknown>,
  event: InboundEventView,
): { passes: boolean; listeners: number } {
  const nodes = waitListenNodes(graph);
  if (nodes.length === 0) return { passes: true, listeners: 0 };
  for (const { nodeId, config } of nodes) {
    if (inboundEventMatches(config, event, nodeId)) return { passes: true, listeners: nodes.length };
  }
  return { passes: false, listeners: nodes.length };
}

/**
 * Park-duration override declared by the graph's FIRST listener block that
 * sets `hold`. `undefined` keeps the engine default / binding in effect.
 */
export function waitListenHold(graph: Record<string, unknown>): string | undefined {
  for (const { config } of waitListenNodes(graph)) {
    if (typeof config.hold === "string" && config.hold.trim()) return config.hold.trim();
  }
  return undefined;
}

/**
 * Row-value equality filter for `trigger_data_change` ("Only when row matches").
 * `filter` is a JSON object of field → expected value; the changed row must match
 * every entry. Values are compared loosely after attempting JSON parse so a
 * `"amount": 100` filter matches a numeric 100 in the stored row. Field names may
 * be dot-paths (`a.b`) into nested objects. `undefined`/empty → no row gate.
 */
export function rowMatchesFilter(
  filter: unknown,
  row: Record<string, unknown> | null | undefined,
): boolean {
  if (!filter || !row) return !filter;
  let obj: Record<string, unknown>;
  if (typeof filter === "string") {
    try {
      const parsed = JSON.parse(filter);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return true;
      obj = parsed as Record<string, unknown>;
    } catch {
      return true;
    }
  } else if (typeof filter === "object" && !Array.isArray(filter)) {
    obj = filter as Record<string, unknown>;
  } else {
    return true;
  }
  const keys = Object.keys(obj);
  if (keys.length === 0) return true;
  for (const key of keys) {
    const expected = obj[key];
    if (expected === undefined || expected === null) continue;
    const actual = deepGet(row, key);
    if (actual === undefined) return false;
    if (typeof expected === "string") {
      const parsed = parseLoose(expected);
      if (!looseEqual(actual, parsed)) return false;
    } else if (!looseEqual(actual, expected)) {
      return false;
    }
  }
  return true;
}

function parseLoose(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed !== "" && trimmed === Number(trimmed).toString()) return Number(trimmed);
  return raw;
}

function looseEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "string") return a === Number(b);
  if (typeof b === "number" && typeof a === "string") return Number(a) === b;
  if (typeof a === "boolean" && typeof b === "string") return String(a) === b;
  if (typeof b === "boolean" && typeof a === "string") return a === String(b);
  if (typeof a === "object" && a !== null) {
    try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
  }
  return false;
}

/** Data-change kind gate — enforces the `trigger_data_change` block's "Row
 *  change" filter at the park gate, not just at the watchers that already filter
 *  (Platform watches + Poll only emit inserts). It exists so WEBHOOK pushes — which
 *  the block cannot filter at ingest time — respect `changeType` too: a flow with
 *  a specific filter (e.g. "delete") is not woken by a push that declares a
 *  different kind (or doesn't declare one at all).
 *
 *  Semantics:
 *  - non-`data_change` events always pass (this gate is not about them);
 *  - no `trigger_data_change` nodes → pass (nothing to filter);
 *  - a node with `changeType "any"` → kind passes;
 *  - otherwise kind passes iff at least one node's changeType equals the event kind.
 *  - a node with a `rowFilter` only passes when the row payload matches it
 *    (row missing + a filter declared → that node does not pass).
 *  The flow wakes iff at least one trigger node passes BOTH gates.
 *
 *  The event kind lives at `payload.kind` on the resume payload (what the trigger
 *  block outputs as `{{step.<id>.payload.kind}}`).
 */
export function eventPassesDataChangeGate(
  graph: Record<string, unknown>,
  event: InboundEventView,
): { passes: boolean; triggers: number } {
  if (event.type !== "data_change") return { passes: true, triggers: 0 };
  const nodes = (graph as { nodes?: Array<{ type?: string; config?: Record<string, unknown> }> })?.nodes ?? [];
  const trigs = nodes.filter((n) => n?.type === "trigger_data_change");
  if (trigs.length === 0) return { passes: true, triggers: 0 };
  const kind = event.payload?.kind as string | undefined;
  const row = event.payload?.row as Record<string, unknown> | null | undefined;
  let matchedAnyKind = false;
  for (const n of trigs) {
    const cfg = n.config ?? {};
    const ct = cfg.changeType as string | undefined;
    if (ct && ct !== "any" && ct !== kind) continue;
    if (!rowMatchesFilter(cfg.rowFilter, row)) continue;
    matchedAnyKind = true;
    break;
  }
  return { passes: matchedAnyKind, triggers: trigs.length };
}