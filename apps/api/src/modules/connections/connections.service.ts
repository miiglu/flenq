import type { ApiDb } from "../../db/client";
import * as repo from "./connections.repo";
import type { AuthUser } from "../../middleware/auth";

export async function createConnectionService(db: ApiDb, user: AuthUser, input: { name: string; type: string; config?: unknown; scope?: string }) {
  return repo.createConnection(db, {
    id: crypto.randomUUID(),
    ownerId: user.id,
    name: input.name,
    type: input.type,
    config: input.config ?? {},
    scope: input.scope ?? "generic",
  } as never);
}

export async function updateConnectionService(db: ApiDb, user: AuthUser, id: string, input: { name?: string; scope?: string; config?: unknown }) {
  const existing = await repo.getConnection(db, user.id, id);
  if (!existing) return null;
  return repo.updateConnection(db, existing.ownerId, id, {
    name: input.name ?? existing.name,
    scope: input.scope ?? (existing as { scope?: string }).scope ?? "generic",
    config: input.config ?? existing.config,
  } as never);
}

export async function listConnectionsService(db: ApiDb, user: AuthUser) {
  return repo.listConnections(db, user.id);
}

export async function getConnectionService(db: ApiDb, user: AuthUser, id: string) {
  return repo.getConnection(db, user.id, id);
}

export async function deleteConnectionService(db: ApiDb, user: AuthUser, id: string) {
  return repo.deleteConnection(db, user.id, id);
}
