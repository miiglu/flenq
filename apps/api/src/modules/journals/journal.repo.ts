import { eq, desc } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { journals, instances } from "../../db/schema";

export async function listJournals(db: ApiDb, instanceId: string, limit = 20, offset = 0) {
  return db.select().from(journals).where(eq(journals.instanceId, instanceId)).orderBy(desc(journals.createdAt)).limit(limit).offset(offset);
}

export async function getInstanceOwner(db: ApiDb, instanceId: string): Promise<string | null> {
  const rows = await db.select({ ownerId: instances.ownerId }).from(instances).where(eq(instances.id, instanceId)).limit(1);
  return rows[0]?.ownerId ?? null;
}
