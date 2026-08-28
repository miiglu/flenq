/**
 * The deployable Worker's bindings (spec §5). Each binding corresponds to an
 * entry in apps/engine/wrangler.jsonc.
 *
 *   AGENT_WORKFLOW  — the installed-agent Workflow (one instance per agent)
 *   INBOUND_QUEUE   — Connectors' inbound buffer; consumed by `queue()` here
 *   AI              — Workers AI / AI Gateway binding for AI blocks (§5.6)
 *   BROWSER         — Browser Run binding backing the Browser block via Stagehand
 *   DB              — D1 relational store (journals, agent instances)
 *   SESSION_STATE   — KV cache for lightweight session/route lookups
 */
import type { AgentParams } from "./params";

export interface Env {
  AGENT_WORKFLOW: Workflow<AgentParams>;
  INBOUND_QUEUE: Queue<unknown>;
  AI: Ai;
  BROWSER: BrowserRun;
  DB: D1Database;
  SESSION_STATE: KVNamespace;
  /** Deployment target: development | staging | production. */
  FLENQ_ENV: string;
  /** Optional AI Gateway id (dashboard-provisioned). Omit to call Workers AI directly. */
  FLENQ_AI_GATEWAY?: string;
}
