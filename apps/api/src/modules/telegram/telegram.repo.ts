import { and, eq } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { connections, secrets } from "../../db/schema";

export async function createTelegramConnection(db: ApiDb, data: typeof connections.$inferInsert) {
  const rows = await db.insert(connections).values(data).returning();
  return rows[0]!;
}

export async function listTelegramConnections(db: ApiDb, ownerId: string) {
  return db.select().from(connections).where(and(eq(connections.ownerId, ownerId), eq(connections.type, "telegram")));
}

/** Get a telegram connection by id. Pass `ownerId` to enforce ownership (undefined = platform-internal lookup). */
export async function getTelegramConnection(db: ApiDb, ownerId: string | undefined, id: string) {
  const query = [eq(connections.id, id)];
  if (ownerId !== undefined) query.push(eq(connections.ownerId, ownerId));
  const rows = await db.select().from(connections).where(and(...query)).limit(1);
  const row = rows[0];
  if (row && row.type !== "telegram") return null;
  return row ?? null;
}

export async function updateTelegramConnection(db: ApiDb, ownerId: string, id: string, patch: Partial<typeof connections.$inferInsert>) {
  const rows = await db
    .update(connections)
    .set({ ...patch, updatedAt: new Date().toISOString() })
    .where(and(eq(connections.ownerId, ownerId), eq(connections.id, id)))
    .returning();
  return rows[0] ?? null;
}

export async function deleteTelegramConnection(db: ApiDb, ownerId: string, id: string) {
  await db.delete(secrets).where(and(eq(secrets.ownerId, ownerId), eq(secrets.connectionId, id)));
  await db.delete(connections).where(and(eq(connections.ownerId, ownerId), eq(connections.id, id)));
}