import type { ApiDb } from "../../db/client";
import * as repo from "./connections.repo";
import type { AuthUser } from "../../middleware/auth";

export async function createConnectionService(db: ApiDb, user: AuthUser, input: { name: string; type: string; config?: unknown }) {
  return repo.createConnection(db, {
    id: crypto.randomUUID(),
    ownerId: user.id,
    name: input.name,
    type: input.type,
    config: input.config ?? {},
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
