import { eq } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { subscriptions } from "../../db/schema";

export async function listSubscriptions(db: ApiDb, userId?: string) {
  if (userId) return db.select().from(subscriptions).where(eq(subscriptions.userId, userId));
  return db.select().from(subscriptions);
}

export async function createSubscription(db: ApiDb, data: typeof subscriptions.$inferInsert) {
  const rows = await db.insert(subscriptions).values(data).returning();
  return rows[0]!;
}
