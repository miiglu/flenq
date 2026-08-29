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
 *   ROOT_STORAGE    — R2 blob store backing the Media adapter (screenshots,
 *                     bot-chat attachments). Storage is also a connector domain:
 *                     R2 is the built-in default MediaAdapter implementation.
 */
import type { AgentParams } from "./params";

export interface Env {
  AGENT_WORKFLOW: Workflow<AgentParams>;
  INBOUND_QUEUE: Queue<unknown>;
  AI: Ai;
  BROWSER: BrowserRun;
  DB: D1Database;
  SESSION_STATE: KVNamespace;
  /** R2 blob store for engine-produced media (browser screenshots, chat attachments). */
  ROOT_STORAGE: R2Bucket;
  /** Deployment target: development | staging | production. */
  FLENQ_ENV: string;
  /** Optional AI Gateway id (dashboard-provisioned). Omit to call Workers AI directly. */
  FLENQ_AI_GATEWAY?: string;
}
