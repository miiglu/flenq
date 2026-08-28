import { eq } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { agents } from "../../db/schema";

export async function listAgents(db: ApiDb, ownerId?: string) {
  if (ownerId) return db.select().from(agents).where(eq(agents.ownerId, ownerId));
  return db.select().from(agents);
}

export async function getAgent(db: ApiDb, id: string) {
  const rows = await db.select().from(agents).where(eq(agents.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function createAgent(db: ApiDb, data: typeof agents.$inferInsert) {
  const rows = await db.insert(agents).values(data).returning();
  return rows[0]!;
}

export async function updateAgent(db: ApiDb, id: string, data: Partial<typeof agents.$inferInsert>) {
  const rows = await db.update(agents).set({ ...data, updatedAt: new Date().toISOString() }).where(eq(agents.id, id)).returning();
  return rows[0] ?? null;
}

export async function deleteAgent(db: ApiDb, id: string) {
  await db.delete(agents).where(eq(agents.id, id));
}
