/**
 * The deployable Worker's bindings (spec §5). Each binding corresponds to an
 * entry in apps/engine/wrangler.jsonc.
 *
 *   AGENT_WORKFLOW  — the installed-agent Workflow (one instance per agent)
 *   CHAT_QUEUE      — inbound chat/message events (interactive class)
 *   TRIGGER_QUEUE   — cron + data_change trigger events (noisy class)
 *   WEBHOOK_QUEUE   — webhook/approval events
 *   AI              — Workers AI / AI Gateway binding for AI blocks (§5.6)
 *   BROWSER         — Browser Run binding backing the Browser block via Stagehand
 *   DB              — D1 relational store (journals, agent instances)
 *   SESSION_STATE   — KV cache for lightweight session/route lookups
 *   ROOT_STORAGE    — R2 blob store backing the Media adapter (screenshots,
 *                     bot-chat attachments). Storage is also a connector domain:
 *                     R2 is the built-in default MediaAdapter implementation.
 */
import type { Fetcher, DurableObjectId } from "@cloudflare/workers-types";
import type { AgentParams } from "./params";
import type { PollConfig } from "./poll/poll-core";
import type { SchedulerTriggerConfig } from "./schedule/schedule-core";
import type { StoreReq as DataStoreStoreReq, QueryReq as DataStoreQueryReq } from "./adapters/platform-store";
import type {
  MemoryListEntry,
  MemoryListReq,
  MemoryMirrorReq,
  MemoryMirrorResult,
  MemoryRecallReq,
  MemoryRecallResult,
  MemoryRememberReq,
  MemoryRemoveReq,
} from "./adapters/memory-core";
import type { DataWatch } from "./adapters/platform-store";

/**
 * Cloudflare Agent Memory binding (managed, semantic memory). Private beta: the
 * binding is optional, so the engine degrades to KV-only transcript storage when
 * it is absent (local dev / pre-beta accounts). Architecture §7.10, spec §3.8.
 */
export interface AgentMemoryMessage {
  role: "system" | "user" | "assistant";
  content: string;
  timestamp?: Date;
}
export interface AgentMemoryProfile {
  ingest(messages: AgentMemoryMessage[], options?: { sessionId?: string | null }): Promise<void>;
  remember(memory: { content: string; sessionId?: string | null }): Promise<{ id: string }>;
  recall(
    query: string,
    options?: { thinkingLevel?: "low" | "medium" | "high"; responseLength?: "short" | "medium" | "long" },
  ): Promise<{ count: number; answer: string; candidates: Array<{ id: string; summary: string; sessionId: string | null; score: number }> }>;
  list(options?: { limit?: number; cursor?: string; sessionId?: string; type?: string }): Promise<{
    memories: Array<{ id: string; type: string; summary: string; sessionId: string | null }>;
    cursor?: string;
  }>;
  get(id: string): Promise<unknown>;
  delete(id: string): Promise<unknown>;
  deleteSession(sessionId: string): Promise<void>;
}
export interface AgentMemoryBinding {
  getProfile(name: string): Promise<AgentMemoryProfile>;
  deleteProfile(name: string): Promise<void>;
}

/** Chat session Durable Object — real-time web-chat delivery (WebSocket + history buffer). */
export interface ChatSessionStub {
  send(msg: {
    type?: string;
    text?: string;
    media?: Array<{ url: string; key?: string; contentType?: string }>;
    messageId?: string;
    [k: string]: unknown;
  }): Promise<void>;
  /** Human-in-the-loop decision mailbox: a chat-side Approve/Deny writes here so
   *  a running browser handoff can read it while it also waits on the native
   *  `Cloudflare.handoffComplete` event. Read-and-clear semantics. */
  setHandoffDecision(action: "approve" | "deny", source?: string): Promise<void>;
  getHandoffDecision(): Promise<{ action: "approve" | "deny"; at: number; source?: string } | undefined>;
  clearHandoffDecision(): Promise<void>;
  /** Send→Stop (spec §8): true once the user cancelled the running turn. The
   *  executing engine polls this between iterations to stop cooperatively. */
  cancelRequested(): Promise<boolean>;
  clearCancelRequested(): Promise<void>;
  fetch(request: Request): Promise<Response>;
}
export interface ChatSessionBinding {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): ChatSessionStub;
}

/** Per-owner platform data store Durable Object (architecture §7.10). */
export interface DataStoreStub {
  store(req: DataStoreStoreReq): Promise<{ id?: string; affected?: number }>;
  query(req: DataStoreQueryReq): Promise<{ rows: unknown[] }>;
  listTables(req: { ownerId: string }): Promise<{ tables: string[] }>;
  listTableInfos(req: { ownerId: string }): Promise<{ tables: ImportTableInfo[] }>;
  usage(req: { ownerId: string }): Promise<{ bytesUsed: number; quotaBytes: number; tables: number; rows: number }>;
  getTableInfo(req: { ownerId: string; tableName: string }): Promise<ImportTableInfo | null>;
  createTable(req: { ownerId: string; tableName: string; columns: unknown }): Promise<ImportTableInfo>;
  dropTable(req: { ownerId: string; tableName: string }): Promise<{ ok: true; removed: number }>;
  listRows(req: { ownerId: string; tableName: string; limit?: number; offset?: number }): Promise<ImportTableRowPage>;
  deleteRow(req: { ownerId: string; tableName: string; rowId: string | number }): Promise<{ affected: number }>;
  addWatch(watch: DataWatch): Promise<{ ok: true }>;
  removeInstanceWatches(instanceId: string): Promise<{ removed: number }>;
}

type ImportTableInfo = import("./adapters/platform-store").TableInfo;
type ImportTableRowPage = import("./adapters/platform-store").TableRowPage;
export interface DataStoreBinding {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): DataStoreStub;
}

/** Per-trigger poll Durable Object (docs/events-and-wait-v1.md §7). */
export interface PollTriggerStub {
  provision(cfg: PollConfig): Promise<{ ok: true }>;
  dispose(): Promise<{ ok: true }>;
}
export interface PollTriggerBinding {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): PollTriggerStub;
}

/** Per-trigger scheduler Durable Object (`trigger_scheduler`, docs §7/§9). */
export interface SchedulerTriggerStub {
  provision(cfg: SchedulerTriggerConfig & { instanceMode?: "test" | "deploy" }): Promise<{ ok: boolean; reason?: string }>;
  pause(): Promise<{ ok: true }>;
  start(): Promise<{ ok: true; nextFireAt: number | null }>;
  dispose(): Promise<{ ok: true }>;
}
export interface SchedulerTriggerBinding {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): SchedulerTriggerStub;
}

/** Per-installed-agent durable memory Durable Object (architecture §7.10, spec §3.8). */
export interface MemoryDoStub {
  remember(req: MemoryRememberReq): Promise<{ id: number; inserted: boolean }>;
  mirrorTurns(req: MemoryMirrorReq): Promise<MemoryMirrorResult>;
  recall(req: MemoryRecallReq): Promise<MemoryRecallResult>;
  list(req: MemoryListReq): Promise<{ rows: MemoryListEntry[] }>;
  remove(req: MemoryRemoveReq): Promise<{ removed: number }>;
}
export interface MemoryDoBinding {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): MemoryDoStub;
}

export interface Env {
  AGENT_WORKFLOW: Workflow<AgentParams>;
  /** Chat/message inbound events — isolated so trigger floods can't starve chat. */
  CHAT_QUEUE: Queue<unknown>;
  /** Cron + data_change trigger events (the noisy class). */
  TRIGGER_QUEUE: Queue<unknown>;
  /** Webhook/approval events. */
  WEBHOOK_QUEUE: Queue<unknown>;
  AI: Ai;
  BROWSER: BrowserRun;
  DB: D1Database;
  SESSION_STATE: KVNamespace;
  /** R2 blob store for engine-produced media (browser screenshots, chat attachments). */
  ROOT_STORAGE: R2Bucket;
  /** Managed web-search credentials for the `platform` web_search provider
   *  (Google Programmable Search). Optional — without these the platform
   *  provider falls back to a keyless DuckDuckGo scrape. */
  SEARCH_API_KEY?: string;
  SEARCH_CX?: string;
  /** Platform failure alerting (operator-owned: `wrangler secret put`, no UI).
   *  ALERT_WEBHOOK_URL = generic JSON POST target (Slack/Discord/any endpoint);
   *  ALERT_TELEGRAM_BOT_TOKEN + ALERT_TELEGRAM_CHAT_ID = telegram sendMessage mode.
   *  Absent = alerting silently disabled. See docs/observability-v1.md. */
  ALERT_WEBHOOK_URL?: string;
  ALERT_TELEGRAM_BOT_TOKEN?: string;
  ALERT_TELEGRAM_CHAT_ID?: string;
  /** Platform alert delivery queue (at-least-once): fireAlert enqueues here,
   *  the worker's queue consumer delivers with retry + dead-letter queue.
   *  Absent (tests/local) = direct best-effort fetch fallback. */
  ALERT_QUEUE?: Queue<unknown>;
  /** Fault-injection demo flag: set to "1" (wrangler secret) to make the
   *  scheduler's queue write throw once per fire, exercising the
   *  cron alert path (schedule.queue.failed). Absent/other = normal. */
  SIMULATE_CRON_FAILURE?: string;
  /** Cloudflare Agent Memory binding (optional — private beta). Durable semantic memory. */
  MEMORY?: AgentMemoryBinding;
  /** Per-installed-agent durable memory Durable Object (SQLite source of truth). */
  MEMORY_DO?: MemoryDoBinding;
  /** Vectorize retrieval index backing `MemoryDO` semantic recall (768-dim). */
  VECTORIZE?: Vectorize;
  /** Chat session Durable Object binding (web-chat real-time delivery). */
  CHAT_SESSION?: ChatSessionBinding;
  /** Service binding to the API Worker — runtime connection-resolver bridge
   *  (engine DB ≠ api D1). Used by `apiSecretsResolver` to fetch BYOD credentials. */
  API?: Fetcher;
  /** Shared secret authenticating the engine → API internal bridge (must match the
   *  API's `INTERNAL_TOKEN`). Sent as `x-flenq-internal-token`. Absent only in local
   *  dev against a shared D1 (direct fallback reads, no HTTP bridge used). */
  INTERNAL_TOKEN?: string;
  /** Per-owner platform data store Durable Object (managed `data_store` records). */
  DATA_STORE?: DataStoreBinding;
  /** Per-trigger poll Durable Object (data_change poll watching). */
  POLL_TRIGGER?: PollTriggerBinding;
  /** Per-trigger scheduler Durable Object (cron / fireAt scheduling). */
  SCHEDULER_TRIGGER?: SchedulerTriggerBinding;
  /** Deployment target: development | staging | production. */
  FLENQ_ENV: string;
  /** Default park duration for deployed instances (a Cloudflare duration string
   *  like "24 hours"). Per-instance `parkTimeout` overrides this. */
  PARK_TIMEOUT?: string;
  /** Optional AI Gateway id (dashboard-provisioned). Omit to call Workers AI directly. */
  FLENQ_AI_GATEWAY?: string;
  /** Builder voice STT backend: "nova3" (default) or "flux". Flux has been
   *  intermittently failing on Workers AI (AiError 5030) while nova-3 upgrades
   *  cleanly, so Nova 3 is the safer default. "flux" switches back. */
  FLENQ_BUILDER_STT?: string;
  /** Service binding to the code-runner Worker — executes Custom Script (`run_code`)
   *  bodies (spec §3.15). The dedicated isolate is the sandbox. */
  CODE_RUNNER?: Fetcher;
  /**
   * Service binding to the Telegram connector Worker — egress for telegram
   * `chat_output` replies (its `/send` enqueues TG_OUT). Only present in
   * environments that provision the connector, so the adapter degrades to a
   * no-op when it is absent.
   */
  TELEGRAM_CONNECTOR?: Fetcher;
}
