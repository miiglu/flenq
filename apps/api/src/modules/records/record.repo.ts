import { eq, and } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { records } from "../../db/schema";

export async function createRecord(db: ApiDb, data: typeof records.$inferInsert) {
  const rows = await db.insert(records).values(data).returning();
  return rows[0]!;
}

export async function listRecords(db: ApiDb, ownerId: string, kind?: string) {
  if (kind) return db.select().from(records).where(and(eq(records.ownerId, ownerId), eq(records.kind, kind)));
  return db.select().from(records).where(eq(records.ownerId, ownerId));
}
