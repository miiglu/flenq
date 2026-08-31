/**
 * Trigger wiring — scans a flow graph for trigger nodes and produces the
 * normalized provisioning configs the engine (`/instances`) and the API's
 * public webhook surface consume (docs/events-and-wait-v1.md §7).
 *
 * Single source of truth for "what does this trigger block want at runtime":
 *  - `trigger_data_change` + `watchMode: "poll"`     → a per-trigger `PollTrigger`
 *    Durable Object (watermark + alarm), addressed by `triggerKey`.
 *  - `trigger_data_change` + `watchMode: "platform"` → a platform data watch:
 *    the owner's `DataStore` DO fires a `data_change` event on writes to that
 *    table (respecting `changeType`).
 *  - `trigger_data_change` + `watchMode: "webhook"`  → a public webhook route
 *    that pushes change payloads in as `data_change` events.
 *  - `trigger_http_webhook`                          → a public webhook route that
 *    pushes request payloads in as `webhook` events.
 *  - `trigger_scheduler`                             → a per-trigger `SchedulerTrigger`
 *    Durable Object — cron (recurring) or fireAt (one-shot) → `cron` events.
 *
 * Entries are derived from block `config` values with v1 defaults; malformed
 * nodes (missing required fields) are skipped rather than failing the install.
 */
import type { FlowGraph } from "./graph";

export type ChangeType = "any" | "insert" | "update" | "delete";
export const CHANGE_TYPES: ChangeType[] = ["any", "insert", "update", "delete"];

export interface PollTriggerConfig {
  /** Key addressing the PollTrigger DO (uniquely identifies this trigger). */
  triggerKey: string;
  ownerId?: string;
  /** BYOD connection id (postgres/mysql). Platform is not pollable. */
  connection: string;
  table: string;
  watermark?: string;
  intervalSeconds: number;
  instanceId: string;
  changeType: ChangeType;
}

export interface PlatformWatchConfig {
  ownerId: string;
  table: string;
  instanceId: string;
  changeType: ChangeType;
}

export interface WebhookRouteConfig {
  /** Public path (leading slashes stripped) — registered on the API worker. */
  path: string;
  instanceId: string;
  agentId: string;
  ownerId: string;
  /** Which InboundEvent type the route produces. */
  eventType: "webhook" | "data_change";
  /** data_change only: the watched table surfaced in the event payload. */
  table?: string;
}

export interface SchedulerTriggerConfig {
  /** Key addressing the SchedulerTrigger DO (uniquely identifies this trigger). */
  triggerKey: string;
  instanceId: string;
  agentId: string;
  ownerId: string;
  /** "cron" (recurring) | "fireAt" (one-shot at an exact epoch-ms instant). */
  mode: "cron" | "fireAt";
  /** 5-field cron expression — required when mode === "cron". */
  cron?: string;
  /** IANA timezone used for cron field matching (default UTC). */
  timezone?: string;
  /** Absolute fire instant (epoch ms) — required when mode === "fireAt". */
  fireAt?: number;
}

export interface TriggerWiring {
  polls: PollTriggerConfig[];
  platformWatches: PlatformWatchConfig[];
  webhooks: WebhookRouteConfig[];
  schedules: SchedulerTriggerConfig[];
}

export interface TriggerWiringContext {
  instanceId: string;
  agentId: string;
  ownerId: string;
}

const MIN_POLL_INTERVAL = 10;

function asString(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function asChangeType(v: unknown): ChangeType {
  return CHANGE_TYPES.includes(v as ChangeType) ? (v as ChangeType) : "any";
}

function asInterval(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= MIN_POLL_INTERVAL ? Math.floor(n) : 60;
}

/** "/hook" | "hook" | "" → "hook"; null/undefined → undefined. */
export function stripPath(v: unknown): string | undefined {
  const s = asString(v);
  if (!s) return undefined;
  return s.replace(/^\/+/, "").replace(/\/+$/, "");
}

export function collectTriggerWiring(graph: FlowGraph, ctx: TriggerWiringContext): TriggerWiring {
  const wiring: TriggerWiring = { polls: [], platformWatches: [], webhooks: [], schedules: [] };
  for (const node of graph.nodes) {
    const cfg = node.config ?? {};
    if (node.type === "trigger_data_change") {
      const table = asString(cfg.table);
      if (!table) continue;
      const changeType = asChangeType(cfg.changeType);
      const connection = asString(cfg.connection);
      const mode = asString(cfg.watchMode) ?? "platform";

      if (mode === "poll") {
        if (!connection || connection === "platform") continue; // poll needs BYOD
        wiring.polls.push({
          triggerKey: `${ctx.instanceId}:${node.id}`,
          ownerId: ctx.ownerId,
          connection,
          table,
          watermark: asString(cfg.watermark) ?? undefined,
          intervalSeconds: asInterval(cfg.pollInterval),
          instanceId: ctx.instanceId,
          changeType,
        });
      } else if (mode === "webhook") {
        const path = stripPath(cfg.path) ?? `${ctx.instanceId}-${node.id}`;
        wiring.webhooks.push({
          path,
          instanceId: ctx.instanceId,
          agentId: ctx.agentId,
          ownerId: ctx.ownerId,
          eventType: "data_change",
          table,
        });
      } else {
        wiring.platformWatches.push({
          ownerId: ctx.ownerId,
          table,
          instanceId: ctx.instanceId,
          changeType,
        });
      }
    } else if (node.type === "trigger_http_webhook") {
      const path = stripPath(cfg.path);
      if (!path) continue;
      wiring.webhooks.push({
        path,
        instanceId: ctx.instanceId,
        agentId: ctx.agentId,
        ownerId: ctx.ownerId,
        eventType: "webhook",
      });
    } else if (node.type === "trigger_scheduler") {
      const mode = cfg.mode === "fireAt" ? "fireAt" : "cron";
      const cron = asString(cfg.cron);
      const fireAt = typeof cfg.fireAt === "number" ? cfg.fireAt : undefined;
      if (mode === "cron" && !cron) continue; // nothing to schedule
      if (mode === "fireAt" && !fireAt) continue;
      wiring.schedules.push({
        triggerKey: `${ctx.instanceId}:${node.id}`,
        instanceId: ctx.instanceId,
        agentId: ctx.agentId,
        ownerId: ctx.ownerId,
        mode,
        cron,
        timezone: asString(cfg.timezone) ?? undefined,
        fireAt,
      });
    }
  }
  return wiring;
}