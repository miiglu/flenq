import { eq } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { instances, webhookRoutes } from "../../db/schema";
import * as repo from "./agent.repo";
import { HttpError } from "../../lib/errors";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";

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

export async function deleteAgentService(db: ApiDb, user: AuthUser, id: string) {
  const agent = await repo.getAgent(db, id);
  if (!agent) throw new HttpError(404, "Agent not found");
  const isOwner = agent.ownerId === user.id;
  const canManageAll = hasPermission(user.role, "agents:manage:all");
  const canManageOwn = hasPermission(user.role, "agents:manage:own") && isOwner;
  if (!canManageAll && !canManageOwn) throw new HttpError(403, "Forbidden");
  // FK: instances.agent_id -> agents.id. Delete child rows first so the
  // agent delete doesn't fail with `Failed query: delete from "agents"...`.
  await db.delete(webhookRoutes).where(eq(webhookRoutes.agentId, id));
  await db.delete(instances).where(eq(instances.agentId, id));
  await repo.deleteAgent(db, id);
}
