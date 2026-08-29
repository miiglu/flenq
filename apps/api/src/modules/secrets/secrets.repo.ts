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

export async function deleteSecret(db: ApiDb, ownerId: string, id: string) {
  await db.delete(secrets).where(and(eq(secrets.ownerId, ownerId), eq(secrets.id, id)));
}
