import { and, eq } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { secrets } from "../../db/schema";

export async function createSecret(db: ApiDb, data: typeof secrets.$inferInsert) {
  const rows = await db.insert(secrets).values(data).returning();
  return rows[0]!;
}

export async function listSecrets(db: ApiDb, ownerId: string) {
  return db.select().from(secrets).where(eq(secrets.ownerId, ownerId));
}

export async function getSecret(db: ApiDb, ownerId: string, id: string) {
  const rows = await db.select().from(secrets).where(and(eq(secrets.ownerId, ownerId), eq(secrets.id, id)));
  return rows[0] ?? null;
}

export async function getSecretByNameOrId(db: ApiDb, ownerId: string, nameOrId: string) {
  const byId = await db.select().from(secrets).where(and(eq(secrets.ownerId, ownerId), eq(secrets.id, nameOrId))).limit(1);
  if (byId[0]) return byId[0];
  const byName = await db.select().from(secrets).where(and(eq(secrets.ownerId, ownerId), eq(secrets.name, nameOrId))).limit(1);
  return byName[0] ?? null;
}

export async function getSecretForConnection(db: ApiDb, ownerId: string, connectionId: string, name: string) {
  const rows = await db
    .select()
    .from(secrets)
    .where(and(eq(secrets.ownerId, ownerId), eq(secrets.connectionId, connectionId), eq(secrets.name, name)))
    .limit(1);
  return rows[0] ?? null;
}

export async function deleteSecret(db: ApiDb, ownerId: string, id: string) {
  await db.delete(secrets).where(and(eq(secrets.ownerId, ownerId), eq(secrets.id, id)));
}

export async function updateSecret(
  db: ApiDb,
  ownerId: string,
  id: string,
  data: { name?: string; scope?: string; value?: string },
) {
  const rows = await db.update(secrets).set(data).where(and(eq(secrets.ownerId, ownerId), eq(secrets.id, id))).returning();
  return rows[0] ?? null;
}
