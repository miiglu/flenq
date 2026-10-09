import { eq } from "drizzle-orm";
import { createLogger } from "@flenq/shared";
import type { ApiDb } from "../../db/client";
import { instances, webhookRoutes } from "../../db/schema";
import * as repo from "./agent.repo";
import { HttpError } from "../../lib/errors";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";
import type { Env } from "../../env";

const log = createLogger({ service: "api" });

export async function listAgentsService(db: ApiDb, user: AuthUser) {
  if (hasPermission(user.role, "agents:read:all")) return repo.listAgents(db);
  return repo.listAgents(db, user.id);
}

export async function getAgentService(db: ApiDb, user: AuthUser, id: string) {
  const agent = await repo.getAgent(db, id);
  if (!agent) throw new HttpError(404, "Agent not found");
  const isOwner = agent.ownerId === user.id;
  const canReadAll = hasPermission(user.role, "agents:read:all");
  const canReadOwn = hasPermission(user.role, "agents:read:own") && isOwner;
  if (!canReadAll && !canReadOwn) throw new HttpError(403, "Forbidden");
  return agent;
}

export async function createAgentService(db: ApiDb, user: AuthUser, data: Parameters<typeof repo.createAgent>[1]) {
  // agents:create is already checked by route middleware; service enforces owner = caller unless admin
  const ownerId = hasPermission(user.role, "agents:manage:all") && (data as { ownerId?: string }).ownerId ? (data as { ownerId?: string }).ownerId! : user.id;
  return repo.createAgent(db, { ...data, ownerId, id: data.id ?? crypto.randomUUID() });
}

export async function updateAgentService(db: ApiDb, user: AuthUser, id: string, patch: Parameters<typeof repo.updateAgent>[2]) {
  const agent = await repo.getAgent(db, id);
  if (!agent) throw new HttpError(404, "Agent not found");
  const isOwner = agent.ownerId === user.id;
  const canManageAll = hasPermission(user.role, "agents:manage:all");
  const canManageOwn = hasPermission(user.role, "agents:manage:own") && isOwner;
  if (!canManageAll && !canManageOwn) throw new HttpError(403, "Forbidden");
  const updated = await repo.updateAgent(db, id, patch);
  return updated!;
}

export async function deleteAgentService(db: ApiDb, env: Env, user: AuthUser, id: string) {
  const agent = await repo.getAgent(db, id);
  if (!agent) throw new HttpError(404, "Agent not found");
  const isOwner = agent.ownerId === user.id;
  const canManageAll = hasPermission(user.role, "agents:manage:all");
  const canManageOwn = hasPermission(user.role, "agents:manage:own") && isOwner;
  if (!canManageAll && !canManageOwn) throw new HttpError(403, "Forbidden");
  // Mass decommission: terminate every live instance + clear the engine's
  // deploy-snapshot/rotation caches in ONE batched call (chunked parallel on
  // the engine side). The old per-instance loop was O(instances) sequential
  // round trips — it timed out partway on large flows, leaving half-deleted
  // state. Orphan SchedulerTriggers self-dispose on their next alarm once the
  // workflow is gone.
  const rows = await db.select({ id: instances.id }).from(instances).where(eq(instances.agentId, id));
  if (rows.length > 0 && env.ENGINE) {
    try {
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (env.INTERNAL_TOKEN) headers["x-flenq-internal-token"] = env.INTERNAL_TOKEN;
      const req = new Request("http://engine/internal/instances/terminate-batch", {
        method: "POST",
        headers,
        body: JSON.stringify({ ids: rows.map((r) => r.id) }),
      }) as unknown as never;
      const res = (await env.ENGINE.fetch(req as never)) as Response;
      if (!res.ok) {
        log.warn("agent.delete.batch.failed", undefined, { agentId: id, count: rows.length, status: res.status });
      } else {
        const out = (await res.json().catch(() => null)) as { failed?: string[] } | null;
        if (out?.failed?.length) log.warn("agent.delete.batch.partial", undefined, { agentId: id, failed: out.failed.length });
      }
    } catch (e) {
      log.warn("agent.delete.batch.error", undefined, { agentId: id, count: rows.length, error: String(e) });
    }
  }
  // FK: instances.agent_id -> agents.id. Delete child rows first so the
  // agent delete doesn't fail with `Failed query: delete from "agents"...`.
  await db.delete(webhookRoutes).where(eq(webhookRoutes.agentId, id));
  await db.delete(instances).where(eq(instances.agentId, id));
  await repo.deleteAgent(db, id);
}
