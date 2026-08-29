import { and, eq } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { connections } from "../../db/schema";

export async function createConnection(db: ApiDb, data: typeof connections.$inferInsert) {
  const rows = await db.insert(connections).values(data).returning();
  return rows[0]!;
}

export async function listConnections(db: ApiDb, ownerId: string) {
  return db.select().from(connections).where(eq(connections.ownerId, ownerId));
}

export async function getConnection(db: ApiDb, ownerId: string, id: string) {
  const rows = await db.select().from(connections).where(and(eq(connections.ownerId, ownerId), eq(connections.id, id)));
  return rows[0] ?? null;
}

export async function deleteConnection(db: ApiDb, ownerId: string, id: string) {
  await db.delete(connections).where(and(eq(connections.ownerId, ownerId), eq(connections.id, id)));
}
