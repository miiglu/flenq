import type { ApiDb } from "../../db/client";
import { HttpError } from "../../lib/errors";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";
import type { Env } from "../../env";
import * as repo from "./run.repo";

export interface RunRow {
  id: number;
  instanceId: string;
  agentId: string | null;
  status: string;
  error: string | null;
  failedNode: string | null;
  retries: number;
  turn: number;
  durationMs: number;
  startedAt: string;
  createdAt: string;
}

export interface RunsQuery {
  agentId?: string;
  instanceId?: string;
  status?: "error" | "success";
  limit?: number;
  offset?: number;
}

/**
 * List finished runs from the engine's `runs` spine. The API decides the owner
 * scope here (owner check against its own D1) and passes `owner_id` to the
 * engine, which force-applies it WHERE-side — the two D1s are never joined and
 * one tenant can never read another's runs. Authz mirrors the journals routes
 * (`journals:read:own` / `journals:read:all`).
 */
export async function listRunsService(
  db: ApiDb,
  env: Env,
  user: AuthUser,
  query: RunsQuery,
): Promise<RunRow[]> {
  const canAll = hasPermission(user.role, "journals:read:all");
  const canOwn = hasPermission(user.role, "journals:read:own");
  if (!canAll && !canOwn) throw new HttpError(403, "Forbidden");

  // Scope: admin/read:all sees every run; everyone else is forced to their own.
  let ownerId: string | undefined = canAll ? undefined : user.id;

  if (query.agentId) {
    const agentOwner = await repo.getAgentOwner(db, query.agentId);
    if (!agentOwner) throw new HttpError(404, "Flow not found");
    if (!canAll && agentOwner !== user.id) throw new HttpError(403, "Forbidden");
  } else if (query.instanceId) {
    const instanceOwner = await repo.getInstanceOwner(db, query.instanceId);
    if (!instanceOwner) throw new HttpError(404, "Instance not found");
    if (!canAll && instanceOwner !== user.id) throw new HttpError(403, "Forbidden");
  }

  if (!env.ENGINE) throw new HttpError(502, "Engine binding not configured");
  const headers: Record<string, string> = {};
  if (env.INTERNAL_TOKEN) headers["x-flenq-internal-token"] = env.INTERNAL_TOKEN;
  const params = new URLSearchParams();
  if (query.agentId) params.set("agent_id", query.agentId);
  if (query.instanceId) params.set("instance_id", query.instanceId);
  if (ownerId) params.set("owner_id", ownerId);
  if (query.status) params.set("status", query.status);
  params.set("limit", String(query.limit ?? 50));
  params.set("offset", String(query.offset ?? 0));

  const res = await env.ENGINE.fetch(`https://engine/internal/runs?${params.toString()}`, { headers });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new HttpError(502, `Engine runs read failed: ${res.status} ${text}`);
  }
  const rows = (await res.json()) as Array<RunRow & { ownerId?: string | null }>;
  // Strip the engine's owner column — clients never see it.
  return rows.map(({ ownerId: _owner, ...rest }) => rest);
}

/** An in-flight run, shaped like a RunRecord with live node state attached. */
export interface RunningRunRow {
  id: number;
  instanceId: string;
  agentId: string | null;
  status: "running";
  error: null;
  failedNode: string | null;
  retries: number;
  turn: number;
  durationMs: number;
  startedAt: string;
  createdAt: string;
  currentStatus: string | null;
  currentOutput: string | null;
}

interface EngineRunning {
  runId: number;
  instanceId: string;
  turn: number;
  startedAt: string;
  currentNode: string | null;
  currentStatus: string | null;
  currentOutput: string | null;
}

/**
 * In-flight runs (realtime): the engine has no owner column on `journals`, so
 * tenant scoping is an explicit instance allowlist — non-admins pass their own
 * instance ids, admins pass none (all tenants). Rows are then enriched with
 * agentId from the API's own D1 (the two databases are never joined).
 */
export async function listRunningService(db: ApiDb, env: Env, user: AuthUser): Promise<RunningRunRow[]> {
  const canAll = hasPermission(user.role, "journals:read:all");
  const canOwn = hasPermission(user.role, "journals:read:own");
  if (!canAll && !canOwn) throw new HttpError(403, "Forbidden");

  let allowIds: string[] | undefined;
  if (!canAll) {
    allowIds = await repo.listInstanceIdsByOwner(db, user.id);
    if (allowIds.length === 0) return [];
  }

  if (!env.ENGINE) throw new HttpError(502, "Engine binding not configured");
  const headers: Record<string, string> = {};
  if (env.INTERNAL_TOKEN) headers["x-flenq-internal-token"] = env.INTERNAL_TOKEN;
  const params = new URLSearchParams();
  if (allowIds) params.set("instance_ids", allowIds.join(","));
  const suffix = params.toString() ? `?${params.toString()}` : "";
  const res = await env.ENGINE.fetch(`https://engine/internal/journals/running${suffix}`, { headers });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new HttpError(502, `Engine running-runs read failed: ${res.status} ${text}`);
  }
  const rows = (await res.json()) as EngineRunning[];
  if (rows.length === 0) return [];

  const agentByInstance = await repo.mapInstanceAgents(
    db,
    rows.map((r) => r.instanceId),
  );
  return rows.map((r) => ({
    // Negative synthetic ids keep the Runs table keys unique against runs.id.
    id: -r.runId,
    instanceId: r.instanceId,
    agentId: agentByInstance.get(r.instanceId) ?? null,
    status: "running" as const,
    error: null,
    failedNode: r.currentNode,
    retries: 0,
    turn: r.turn,
    durationMs: 0,
    startedAt: r.startedAt,
    createdAt: r.startedAt,
    currentStatus: r.currentStatus,
    currentOutput: r.currentOutput,
  }));
}
