const env = import.meta.env as Record<string, string | undefined>;
const API_URL = env["VITE_API_URL"] ?? "http://localhost:8789";

import { currentUser } from "./auth";

async function apiFetch<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const user = currentUser();
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");
  headers.set("x-user-id", user.id);
  headers.set("x-user-role", user.role);

  const res = await fetch(`${API_URL}${path}`, { ...init, headers });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`API ${res.status}: ${text || res.statusText}`);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export interface UserRecord {
  id: string;
  email: string;
  name?: string | null;
  role: string;
  niche?: string | null;
  createdAt: string;
  updatedAt: string;
}

export function createUser(payload: { email: string; name?: string | null; role?: "user" | "developer" | "admin" }) {
  return apiFetch<UserRecord>(`/users`, { method: "POST", body: JSON.stringify(payload) });
}

export function getCurrentUser(id: string) {
  return apiFetch<UserRecord>(`/users/${id}`);
}

export interface AgentPayload {
  name: string;
  description?: string | null;
  flowGraph: unknown;
  defaultConfig?: Record<string, unknown>;
  published?: boolean;
}

export interface AgentRecord {
  id: string;
  ownerId: string;
  name: string;
  description?: string | null;
  flowGraph?: unknown;
  defaultConfig?: Record<string, unknown>;
  published?: boolean;
  createdAt: string;
  updatedAt: string;
}

export function getAgent(id: string) {
  return apiFetch<AgentRecord>(`/agents/${id}`);
}
export function createAgent(payload: AgentPayload) {
  return apiFetch<AgentRecord>(`/agents`, { method: "POST", body: JSON.stringify(payload) });
}
export function updateAgent(id: string, payload: Partial<AgentPayload>) {
  return apiFetch<AgentRecord>(`/agents/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
}
export function listAgents() {
  return apiFetch<AgentRecord[]>(`/agents`);
}

export function deleteAgent(id: string) {
  return apiFetch<void>(`/agents/${id}`, { method: "DELETE" });
}

export interface FlowVersionMeta {
  id: string;
  agentId: string;
  summary: string | null;
  pinned: boolean;
  createdBy: string | null;
  createdAt: string;
}

export interface FlowVersion extends FlowVersionMeta {
  snapshot: unknown;
}

export function listVersions(agentId: string) {
  return apiFetch<FlowVersionMeta[]>(`/agents/${encodeURIComponent(agentId)}/versions`);
}

export function getVersion(agentId: string, versionId: string) {
  return apiFetch<FlowVersion>(`/agents/${encodeURIComponent(agentId)}/versions/${encodeURIComponent(versionId)}`);
}

export function createVersion(agentId: string, body: { snapshot?: unknown; summary?: string } = {}) {
  return apiFetch<{ version: FlowVersionMeta; pruned: number; duplicate: boolean }>(
    `/agents/${encodeURIComponent(agentId)}/versions`,
    { method: "POST", body: JSON.stringify(body) },
  );
}

export function updateVersion(agentId: string, versionId: string, payload: { summary?: string | null; pinned?: boolean }) {
  return apiFetch<FlowVersionMeta>(`/agents/${encodeURIComponent(agentId)}/versions/${encodeURIComponent(versionId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteVersion(agentId: string, versionId: string) {
  return apiFetch<{ ok: boolean }>(`/agents/${encodeURIComponent(agentId)}/versions/${encodeURIComponent(versionId)}`, {
    method: "DELETE",
  });
}

export interface ConnectionRecord {
  id: string;
  ownerId: string;
  name: string;
  type: string;
  config?: unknown;
  createdAt: string;
  updatedAt: string;
}

export function listConnections() {
  return apiFetch<ConnectionRecord[]>(`/connections`);
}

export function createConnection(payload: { name: string; type: string; config?: unknown }) {
  return apiFetch<ConnectionRecord>(`/connections`, { method: "POST", body: JSON.stringify(payload) });
}

export function deleteConnection(id: string) {
  return apiFetch<void>(`/connections/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function listConnectionTables(id: string) {
  return apiFetch<{ tables: string[] }>(`/connections/${encodeURIComponent(id)}/tables`);
}

export type TableColumnType = "text" | "number" | "boolean" | "datetime" | "json";

export interface TableColumn {
  name: string;
  type: TableColumnType;
  required?: boolean;
  primary?: boolean;
  unique?: boolean;
  default?: unknown;
  indexed?: boolean;
}

export interface DatabaseTableInfo {
  name: string;
  defined: boolean;
  columns: TableColumn[];
  rowCount: number;
}

export interface TableRowRecord {
  id: string;
  data: Record<string, unknown>;
  createdAt?: string;
}

export interface TableRowPage {
  rows: TableRowRecord[];
  total: number;
}

export function listDatabaseTables(connectionId: string) {
  return apiFetch<{ tables: DatabaseTableInfo[] }>(`/database/${encodeURIComponent(connectionId)}/tables`);
}

export function getDatabaseTable(connectionId: string, table: string) {
  return apiFetch<DatabaseTableInfo>(`/database/${encodeURIComponent(connectionId)}/tables/${encodeURIComponent(table)}`);
}

export function createDatabaseTable(connectionId: string, payload: { name: string; columns: TableColumn[] }) {
  return apiFetch<DatabaseTableInfo>(`/database/${encodeURIComponent(connectionId)}/tables`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function dropDatabaseTable(connectionId: string, table: string) {
  return apiFetch<{ ok: boolean; removed: number }>(
    `/database/${encodeURIComponent(connectionId)}/tables/${encodeURIComponent(table)}`,
    { method: "DELETE" },
  );
}

export function listTableRows(connectionId: string, table: string, limit = 20, offset = 0) {
  return apiFetch<TableRowPage>(
    `/database/${encodeURIComponent(connectionId)}/tables/${encodeURIComponent(table)}/rows?limit=${limit}&offset=${offset}`,
  );
}

export function insertTableRow(connectionId: string, table: string, values: Record<string, unknown>) {
  return apiFetch<{ id?: string; affected?: number }>(
    `/database/${encodeURIComponent(connectionId)}/tables/${encodeURIComponent(table)}/rows`,
    { method: "POST", body: JSON.stringify({ values }) },
  );
}

export function deleteTableRow(connectionId: string, table: string, rowId: string) {
  return apiFetch<{ affected: number }>(
    `/database/${encodeURIComponent(connectionId)}/tables/${encodeURIComponent(table)}/rows/${encodeURIComponent(rowId)}`,
    { method: "DELETE" },
  );
}

export function queryDatabaseTable(
  connectionId: string,
  payload: { table: string; where?: string; columns?: string; limit?: number },
) {
  return apiFetch<{ rows: unknown[] }>(`/database/${encodeURIComponent(connectionId)}/query`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function sqlConsole(
  connectionId: string,
  sql: string,
) {
  return apiFetch<{ ok: boolean; rows?: unknown[]; result?: unknown; error?: string }>(`/database/${encodeURIComponent(connectionId)}/sql`, {
    method: "POST",
    body: JSON.stringify({ sql }),
  });
}

export interface CreateInstanceInput {
  agentId: string;
  config?: Record<string, unknown>;
  channel?: string | null;
  flowGraph?: unknown;
  mode?: "create" | "resume_or_create";
  sessionId?: string | null;
}

export interface InstanceRecord {
  id: string;
  agentId: string;
  ownerId: string;
  status?: string;
  workflowStatus?: string | null;
  config?: unknown;
  flowGraph?: unknown;
  active?: boolean;
  workflowName?: string | null;
  channel?: string | null;
  createdAt: string;
  updatedAt: string;
}

export function createInstance(payload: CreateInstanceInput) {
  return apiFetch<InstanceRecord>(`/instances`, { method: "POST", body: JSON.stringify(payload) });
}

export function listInstances() {
  return apiFetch<InstanceRecord[]>(`/instances`);
}

export type InstanceControlAction = "pause" | "resume" | "terminate" | "restart" | "deactivate" | "activate";

export function controlInstance(id: string, action: InstanceControlAction) {
  return apiFetch<InstanceRecord>(`/instances/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ action }) });
}

export function getInstance(id: string) {
  return apiFetch<InstanceRecord>(`/instances/${encodeURIComponent(id)}`);
}

export function testNode(payload: { type: string; config?: Record<string, unknown>; nodeId?: string }) {
  return apiFetch<{ ok: boolean; output?: unknown; error?: string }>(`/test-node`, { method: "POST", body: JSON.stringify(payload) });
}

export interface JournalRecord {
  id: number;
  instanceId: string;
  nodeId: string;
  success: number;
  error: string | null;
  outputJson: string;
  status: "running" | "success" | "error";
  startedAt: string | null;
  fromEdge: string | null;
  turn: number;
  createdAt: string;
}

export function listJournals(instanceId: string, limit = 100) {
  return apiFetch<JournalRecord[]>(`/journals?instance_id=${encodeURIComponent(instanceId)}&limit=${limit}`);
}

export interface RunRecord {
  id: number;
  instanceId: string;
  agentId: string | null;
  status: "success" | "error" | "running";
  error: string | null;
  failedNode: string | null;
  /** Failed attempts that were retried (finished runs). */
  retries: number;
  turn: number;
  durationMs: number;
  startedAt: string;
  createdAt: string;
  /** Running rows only: latest journal node state (id/status/output). */
  currentStatus?: string | null;
  currentOutput?: string | null;
}

export function listRuns(params: { agentId?: string; instanceId?: string; status?: "error" | "success"; limit?: number; offset?: number } = {}) {
  const q = new URLSearchParams();
  if (params.agentId) q.set("agent_id", params.agentId);
  if (params.instanceId) q.set("instance_id", params.instanceId);
  if (params.status) q.set("status", params.status);
  if (params.limit) q.set("limit", String(params.limit));
  if (params.offset) q.set("offset", String(params.offset));
  const qs = q.toString();
  return apiFetch<RunRecord[]>(`/runs${qs ? `?${qs}` : ""}`);
}

/** In-flight runs (started, not finished) with current node state — realtime. */
export function listRunningRuns() {
  return apiFetch<RunRecord[]>(`/runs/running`);
}

/** One platform database's quota snapshot (built-in or a Settings connection). */
export interface DatabaseUsage {
  id: string;
  name: string;
  bytesUsed: number;
  quotaBytes: number;
  tables: number;
  rows: number;
}

/** One database-trail action (query / sql / create / drop / insert / delete). */
export interface DatabaseEvent {
  id: number;
  connection: string;
  action: string;
  tableName?: string | null;
  ok: number;
  error?: string | null;
  at: string;
}

export interface DatabaseTrail {
  databases: DatabaseUsage[];
  /** Latest 40 events (7-day window, newest first). */
  events: DatabaseEvent[];
  summary: { today: number; failedToday: number; days: { d: string; n: number }[] };
}

/** Per-database usage + 7-day activity trail (rail Database card). */
export function getDatabaseTrail() {
  return apiFetch<DatabaseTrail>(`/database/trail`);
}

export type JournalStreamEvent = { kind: "journal"; journal: JournalRecord } | { kind: "end"; reason: string };

/**
 * SSE execution stream. Resolves once the stream closes; onJournal is called
 * per `journal` event. The API relays the engine's token-gated SSE tail.
 */
export async function streamJournals(
  instanceId: string,
  onJournal: (j: JournalRecord) => void,
  afterId = 0,
  signal?: AbortSignal,
): Promise<void> {
  const user = currentUser();
  const headers = new Headers();
  headers.set("x-user-id", user.id);
  headers.set("x-user-role", user.role);
  if (signal) signal.addEventListener("abort", () => controller.abort());
  const controller = new AbortController();

  const res = await fetch(`${API_URL}/journals/stream?instance_id=${encodeURIComponent(instanceId)}&after_id=${afterId}`, {
    headers,
    signal: controller.signal,
  });
  if (!res.ok || !res.body) {
    throw new Error(`Stream failed: ${res.status}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      // Parse SSE frames: event: <name>\ndata: <json>\n\n
      let idx;
      while ((idx = buffer.indexOf("\n\n")) >= 0) {
        const frame = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const eventLine = frame.split("\n").find((l) => l.startsWith("event: "));
        const dataLine = frame.split("\n").find((l) => l.startsWith("data: "));
        if (!dataLine) continue;
        const data = JSON.parse(dataLine.slice(6));
        if (eventLine?.includes("journal")) onJournal(data as JournalRecord);
        // "end" → the stream is done; keep draining until close.
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export interface UserFlow {
  id: string;
  ownerId: string;
  name: string;
  kind: "custom_block" | "callable";
  description?: string | null;
  icon?: string | null;
  graph?: unknown;
  inputs?: unknown;
  outputs?: unknown;
  params?: unknown;
  published?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserFlowInput {
  name: string;
  kind: "custom_block" | "callable";
  description?: string;
  graph?: unknown;
  inputs?: unknown;
  outputs?: unknown;
  params?: Record<string, unknown>;
  published?: boolean;
}

export function listFunctions(kind?: "custom_block" | "callable") {
  const qs = kind ? `?kind=${kind}` : "";
  return apiFetch<UserFlow[]>(`/functions${qs}`);
}

export function createFunction(payload: UserFlowInput) {
  return apiFetch<UserFlow>(`/functions`, { method: "POST", body: JSON.stringify(payload) });
}

export function getFunction(id: string) {
  return apiFetch<UserFlow>(`/functions/${id}`);
}

export function updateFunction(id: string, payload: Partial<UserFlowInput>) {
  return apiFetch<UserFlow>(`/functions/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
}

export function deleteFunction(id: string) {
  return apiFetch<void>(`/functions/${id}`, { method: "DELETE" });
}

export interface Script {
  id: string;
  ownerId: string;
  name: string;
  code: string;
  timeoutMs: number;
  createdAt: string;
  updatedAt: string;
}

export interface ScriptInput {
  name: string;
  code: string;
  timeoutMs?: number;
}

export function listScripts() {
  return apiFetch<Script[]>(`/scripts`);
}

export function createScript(payload: ScriptInput) {
  return apiFetch<Script>(`/scripts`, { method: "POST", body: JSON.stringify(payload) });
}

export function updateScript(id: string, payload: Partial<ScriptInput>) {
  return apiFetch<Script>(`/scripts/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
}

export function deleteScript(id: string) {
  return apiFetch<void>(`/scripts/${id}`, { method: "DELETE" });
}

export function createSecret(payload: { name: string; value: string; connectionId?: string | null }) {
  return apiFetch<{ id: string; name: string }>(`/secrets`, { method: "POST", body: JSON.stringify(payload) });
}

export interface TelegramBotView {
  id: string;
  ownerId: string;
  name: string;
  type: "telegram";
  scope: string;
  bot: { id: number | null; username: string | null; name: string | null };
  linked: { agentId: string | null; instanceId: string } | null;
  webhookUrl: string | null;
  status: "connected" | "configured";
  createdAt: string;
  updatedAt: string;
}

export function listTelegramIntegrations() {
  return apiFetch<TelegramBotView[]>(`/telegram`);
}

export function createTelegramIntegration(payload: { name: string; botToken: string; agentId?: string }) {
  return apiFetch<TelegramBotView>(`/telegram`, { method: "POST", body: JSON.stringify(payload) });
}

export function connectTelegramIntegration(id: string, agentId: string) {
  return apiFetch<TelegramBotView>(`/telegram/${encodeURIComponent(id)}/connect`, {
    method: "POST",
    body: JSON.stringify({ agentId }),
  });
}

export function installTelegramWebhook(id: string) {
  return apiFetch<{ ok: boolean }>(`/telegram/${encodeURIComponent(id)}/install-webhook`, { method: "POST" });
}

export interface TelegramWebhookStatus {
  ok: boolean;
  info?: {
    url: string;
    has_custom_certificate: boolean;
    pending_update_count?: number;
    last_error_message?: string;
    last_error_date?: number;
    last_successful_date?: number;
  };
  error?: string;
}

export function getTelegramWebhookStatus(id: string) {
  return apiFetch<TelegramWebhookStatus>(`/telegram/${encodeURIComponent(id)}/webhook-status`);
}

export function testTelegramIntegration(id: string, chat: { sessionId: string }, text?: string) {
  return apiFetch<{ ok: boolean }>(`/telegram/${encodeURIComponent(id)}/test`, {
    method: "POST",
    body: JSON.stringify({ chat, ...(text ? { text } : {}) }),
  });
}

export function deleteTelegramIntegration(id: string) {
  return apiFetch<{ ok: boolean }>(`/telegram/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export interface ChatPageRecord {
  id: string;
  agentId: string;
  published: boolean;
  instanceId: string | null;
  visibility?: string;
  domain?: string | null;
  name?: string;
  updatedAt: string;
}

/** One web-chat page per agent; deterministic `page-<agentId>` keeps Deploy idempotent. */
export function pageIdFor(agentId: string): string {
  return `page-${agentId}`;
}

export function listChatPages() {
  return apiFetch<ChatPageRecord[]>(`/chat/pages`);
}

/** Save/attach a draft page for an agent (attach ≠ live). */
export function ensureChatPage(agentId: string) {
  return apiFetch<{ page: ChatPageRecord; published: boolean }>(`/chat/pages`, {
    method: "POST",
    body: JSON.stringify({ id: pageIdFor(agentId), agentId }),
  });
}

/** Deploy = provision the base instance + flip the page live. */
export function publishChatPage(id: string) {
  return apiFetch<{ published: true; instanceId: string }>(`/chat/pages/${encodeURIComponent(id)}/publish`, { method: "POST" });
}

/** Stop = take the page offline, keep attachment + config. */
export function unpublishChatPage(id: string) {
  return apiFetch<{ published: false }>(`/chat/pages/${encodeURIComponent(id)}/unpublish`, { method: "POST" });
}
