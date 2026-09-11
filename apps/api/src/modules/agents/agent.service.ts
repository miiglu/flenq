import { eq } from "drizzle-orm";
import { createLogger } from "@flenq/shared";
import type { ApiDb } from "../../db/client";
import { instances, webhookRoutes } from "../../db/schema";
import * as repo from "./agent.repo";
import { HttpError } from "../../lib/errors";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";
import type { Env } from "../../env";
import { controlInstanceService } from "../instances/instance.service";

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
  // Take the live bots down with the flow: terminate each parked Workflow (which
  // also disposes its SchedulerTriggers) and clear the engine's deploy-snapshot
  // + rotation caches so the queue consumer can never revive a deleted agent.
  const rows = await db.select({ id: instances.id }).from(instances).where(eq(instances.agentId, id));
  for (const row of rows) {
    try {
      await controlInstanceService(db, env, user, row.id, "terminate");
    } catch (e) {
      log.warn("agent.delete.terminate.failed", undefined, { agentId: id, instanceId: row.id, error: String(e) });
    }
    try {
      const req = new Request(`http://engine/instances/${encodeURIComponent(row.id)}`, { method: "DELETE" }) as unknown as never;
      const res = (await env.ENGINE.fetch(req as never)) as Response;
      if (!res.ok) log.warn("agent.delete.cache.failed", undefined, { agentId: id, instanceId: row.id, status: res.status });
    } catch (e) {
      log.warn("agent.delete.cache.error", undefined, { agentId: id, instanceId: row.id, error: String(e) });
    }
  }
  // FK: instances.agent_id -> agents.id. Delete child rows first so the
  // agent delete doesn't fail with `Failed query: delete from "agents"...`.
  await db.delete(webhookRoutes).where(eq(webhookRoutes.agentId, id));
  await db.delete(instances).where(eq(instances.agentId, id));
  await repo.deleteAgent(db, id);
}
