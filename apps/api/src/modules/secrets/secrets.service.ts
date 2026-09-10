import type { ApiDb } from "../../db/client";
import * as repo from "./secrets.repo";
import type { AuthUser } from "../../middleware/auth";
import { encryptSecret, decryptSecret, isEncrypted } from "./crypto";

export async function createSecretService(
  db: ApiDb,
  user: AuthUser,
  input: { name: string; value: string; connectionId?: string | null; scope?: string | null },
  masterKey?: string,
) {
  const toStore = masterKey ? await encryptSecret(input.value, user.id, masterKey) : input.value;
  return repo.createSecret(db, {
    id: crypto.randomUUID(),
    ownerId: user.id,
    connectionId: input.connectionId ?? null,
    name: input.name,
    scope: input.scope ?? "generic",
    value: toStore,
  } as never);
}

export async function resolveSecretValue(
  db: ApiDb,
  ownerId: string,
  nameOrId: string,
  masterKey?: string,
): Promise<string | null> {
  const row = await repo.getSecretByNameOrId(db, ownerId, nameOrId);
  if (!row) return null;
  if (masterKey && isEncrypted(row.value)) {
    try {
      return await decryptSecret(row.value, ownerId, masterKey);
    } catch {
      return row.value;
    }
  }
  return row.value;
}

export async function resolveConnectionSecretValue(
  db: ApiDb,
  ownerId: string,
  connectionId: string,
  name: string,
  masterKey?: string,
): Promise<string | null> {
  const row = await repo.getSecretForConnection(db, ownerId, connectionId, name);
  if (!row) return null;
  if (masterKey && isEncrypted(row.value)) {
    try {
      return await decryptSecret(row.value, ownerId, masterKey);
    } catch {
      return row.value;
    }
  }
  return row.value;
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

export async function updateSecretService(
  db: ApiDb,
  user: AuthUser,
  id: string,
  input: { name?: string; scope?: string; value?: string },
  masterKey?: string,
) {
  const existing = await repo.getSecret(db, user.id, id);
  if (!existing) return null;
  let toStore = existing.value;
  if (input.value !== undefined && input.value !== "") {
    toStore = masterKey ? await encryptSecret(input.value, user.id, masterKey) : input.value;
  }
  return repo.updateSecret(db, existing.ownerId, id, {
    name: input.name ?? existing.name,
    scope: input.scope ?? existing.scope,
    value: toStore,
  } as never);
}
