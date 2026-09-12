import { HttpError } from "../../lib/errors";
import type { ApiDb } from "../../db/client";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";
import * as repo from "./version.repo";
import * as agentRepo from "../agents/agent.repo";

const MAX_VERSIONS = 30;

function assertAgentAuth(user: AuthUser, ownerId: string, manage: boolean) {
  const isOwner = ownerId === user.id;
  const readOk = hasPermission(user.role, "agents:read:all") || (hasPermission(user.role, "agents:read:own") && isOwner);
  const manageOk = hasPermission(user.role, "agents:manage:all") || (hasPermission(user.role, "agents:manage:own") && isOwner);
  if (manage && !manageOk) throw new HttpError(403, "Forbidden");
  if (!manage && !readOk && !manageOk) throw new HttpError(403, "Forbidden");
}

async function resolveAgentOwner(db: ApiDb, agentId: string): Promise<string> {
  const agent = await agentRepo.getAgent(db, agentId);
  if (!agent) throw new HttpError(404, "Agent not found");
  return agent.ownerId;
}

type GraphLike = { nodes?: Array<{ id?: string }>; edges?: Array<{ id?: string }> };

function graphOf(value: unknown): GraphLike {
  if (value && typeof value === "object") {
    const asRecord = value as Record<string, unknown>;
    if (Array.isArray(asRecord.nodes) || Array.isArray(asRecord.edges)) {
      return value as unknown as GraphLike;
    }
  }
  return {};
}

function idsOf(list: Array<{ id?: string }> | undefined): Set<string> {
  return new Set((list ?? []).map((n) => n.id).filter((n): n is string => !!n));
}

/** Human-readable "what changed" line vs the previous snapshot, so the history
 *  dropdown shows something meaningful without opening the graph. */
function summarizeDiff(prev: unknown, next: unknown): string {
  const p = graphOf(prev);
  const n = graphOf(next);
  const prevNodes = idsOf(p.nodes);
  const nextNodes = idsOf(n.nodes);
  const prevEdges = idsOf(p.edges);
  const nextEdges = idsOf(n.edges);
  if (prevNodes.size === 0 && prevEdges.size === 0) return "Initial version";
  const parts: string[] = [];
  const added = [...nextNodes].filter((id) => !prevNodes.has(id)).length;
  const removed = [...prevNodes].filter((id) => !nextNodes.has(id)).length;
  if (added) parts.push(`${added} block${added > 1 ? "s" : ""} added`);
  if (removed) parts.push(`${removed} block${removed > 1 ? "s" : ""} removed`);
  const eAdded = [...nextEdges].filter((id) => !prevEdges.has(id)).length;
  const eRemoved = [...prevEdges].filter((id) => !nextEdges.has(id)).length;
  if (eAdded) parts.push(`${eAdded} edge${eAdded > 1 ? "s" : ""} added`);
  if (eRemoved) parts.push(`${eRemoved} edge${eRemoved > 1 ? "s" : ""} removed`);
  return parts.length ? parts.join(", ") : "Canvas details changed";
}

export async function listVersionsService(db: ApiDb, user: AuthUser, agentId: string) {
  const ownerId = await resolveAgentOwner(db, agentId);
  assertAgentAuth(user, ownerId, false);
  return repo.listVersions(db, agentId);
}

export async function createVersionService(
  db: ApiDb,
  user: AuthUser,
  agentId: string,
  body: { snapshot?: unknown; summary?: string },
) {
  const ownerId = await resolveAgentOwner(db, agentId);
  assertAgentAuth(user, ownerId, true);
  const snapshot = body.snapshot ?? undefined;
  if (snapshot === undefined) throw new HttpError(400, "No snapshot to save");
  // No-op guard: re-saving the identical canvas (e.g. Save + Deploy back to
  // back) must not pile up duplicate rows — return the current latest version.
  const prev = await repo.getLatestVersion(db, agentId);
  if (prev && JSON.stringify(prev.snapshot) === JSON.stringify(snapshot)) {
    return { version: prev, pruned: 0, duplicate: true };
  }
  const created = await repo.insertVersion(db, {
    id: crypto.randomUUID(),
    agentId,
    snapshot,
    summary: (body.summary ?? "").trim() || summarizeDiff(prev?.snapshot, snapshot),
    pinned: false,
    createdBy: user.id,
  });
  const pruned = await repo.pruneVersions(db, agentId, MAX_VERSIONS);
  return { version: created, pruned, duplicate: false };
}

export async function getVersionService(db: ApiDb, user: AuthUser, agentId: string, id: string) {
  const ownerId = await resolveAgentOwner(db, agentId);
  assertAgentAuth(user, ownerId, false);
  const version = await repo.getVersion(db, agentId, id);
  if (!version) throw new HttpError(404, "Version not found");
  return version;
}

export async function updateVersionService(
  db: ApiDb,
  user: AuthUser,
  agentId: string,
  id: string,
  patch: { summary?: string | null; pinned?: boolean },
) {
  const ownerId = await resolveAgentOwner(db, agentId);
  assertAgentAuth(user, ownerId, true);
  const version = await repo.getVersion(db, agentId, id);
  if (!version) throw new HttpError(404, "Version not found");
  const updated = await repo.updateVersion(db, agentId, id, patch);
  return updated!;
}

export async function deleteVersionService(db: ApiDb, user: AuthUser, agentId: string, id: string) {
  const ownerId = await resolveAgentOwner(db, agentId);
  assertAgentAuth(user, ownerId, true);
  const version = await repo.getVersion(db, agentId, id);
  if (!version) throw new HttpError(404, "Version not found");
  await repo.deleteVersion(db, agentId, id);
}