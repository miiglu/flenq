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
import { resolveNodeConfig } from "./bindings";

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

/** Event kinds accepted by `listen` (matches `InboundEvent.type`). */
export const LISTEN_KINDS = ["any", "message", "webhook", "cron", "approval", "data_change"] as const;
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