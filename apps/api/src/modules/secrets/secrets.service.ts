import type { ApiDb } from "../../db/client";
import * as repo from "./secrets.repo";
import type { AuthUser } from "../../middleware/auth";

export async function createSecretService(db: ApiDb, user: AuthUser, input: { name: string; value: string; connectionId?: string | null }) {
  return repo.createSecret(db, {
    id: crypto.randomUUID(),
    ownerId: user.id,
    connectionId: input.connectionId ?? null,
    name: input.name,
    value: input.value,
  } as never);
}

export async function listSecretsService(db: ApiDb, user: AuthUser) {
  return repo.listSecrets(db, user.id);
}

export async function getSecretService(db: ApiDb, user: AuthUser, id: string) {
  return repo.getSecret(db, user.id, id);
}

export async function deleteSecretService(db: ApiDb, user: AuthUser, id: string) {
  return repo.deleteSecret(db, user.id, id);
}
