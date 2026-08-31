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

export async function findUserByEmail(db: ApiDb, email: string) {
  const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
  return rows[0] ?? null;
}

/**
 * Idempotent sign-up: return the existing user when the email already exists,
 * otherwise create a new one. This makes the auth page repeatable — signing in
 * with the same email resolves to the same identity.
 */
export async function upsertUserByEmail(db: ApiDb, data: typeof users.$inferInsert) {
  const existing = await findUserByEmail(db, data.email);
  if (existing) return existing;
  const rows = await db.insert(users).values(data).returning();
  return rows[0]!;
}

export async function updateUser(db: ApiDb, id: string, patch: Partial<typeof users.$inferInsert>) {
  const rows = await db.update(users).set({ ...patch, updatedAt: new Date().toISOString() }).where(eq(users.id, id)).returning();
  return rows[0] ?? null;
}
