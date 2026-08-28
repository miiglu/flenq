import { eq } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { instances } from "../../db/schema";

export async function getInstance(db: ApiDb, id: string) {
  const rows = await db.select().from(instances).where(eq(instances.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function listInstances(db: ApiDb, ownerId?: string) {
  if (ownerId) return db.select().from(instances).where(eq(instances.ownerId, ownerId));
  return db.select().from(instances);
}

export async function createInstance(db: ApiDb, data: typeof instances.$inferInsert) {
  const rows = await db.insert(instances).values(data).returning();
  return rows[0]!;
}

export async function updateInstance(db: ApiDb, id: string, patch: Partial<typeof instances.$inferInsert>) {
  const rows = await db.update(instances).set({ ...patch, updatedAt: new Date().toISOString() }).where(eq(instances.id, id)).returning();
  return rows[0] ?? null;
}
