import { eq } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { users } from "../../db/schema";

export async function listUsers(db: ApiDb) {
  return db.select().from(users);
}

export async function getUser(db: ApiDb, id: string) {
  const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function createUser(db: ApiDb, data: typeof users.$inferInsert) {
  const rows = await db.insert(users).values(data).returning();
  return rows[0]!;
}

export async function updateUser(db: ApiDb, id: string, patch: Partial<typeof users.$inferInsert>) {
  const rows = await db.update(users).set({ ...patch, updatedAt: new Date().toISOString() }).where(eq(users.id, id)).returning();
  return rows[0] ?? null;
}
