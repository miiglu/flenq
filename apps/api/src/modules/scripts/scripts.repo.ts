import { and, eq, desc } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { scripts } from "../../db/schema";

export type ResolvedScript = {
  id: string;
  name: string;
  code: string;
  timeoutMs: number;
};

/**
 * Resolver-bridge lookup used by the engine's `API` service binding (engine DB
 * ≠ api D1; the api owns the `scripts` table, spec §3.15). Returns the saved
 * custom-script code + timeout, scoped to the owner. `ownerId` is enforced when
 * supplied so one user cannot resolve another's script even over the internal
 * channel.
 */
export async function resolveScript(db: ApiDb, id: string, ownerId?: string): Promise<ResolvedScript | null> {
  const rows = await db
    .select({
      id: scripts.id,
      ownerId: scripts.ownerId,
      name: scripts.name,
      code: scripts.code,
      timeoutMs: scripts.timeoutMs,
    })
    .from(scripts)
    .where(eq(scripts.id, id))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  if (ownerId && row.ownerId !== ownerId) return null;
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    timeoutMs: row.timeoutMs,
  };
}

export async function listScripts(db: ApiDb, ownerId: string) {
  return db.select().from(scripts).where(eq(scripts.ownerId, ownerId)).orderBy(desc(scripts.updatedAt));
}

export async function getScript(db: ApiDb, ownerId: string, id: string) {
  const rows = await db
    .select()
    .from(scripts)
    .where(and(eq(scripts.ownerId, ownerId), eq(scripts.id, id)))
    .limit(1);
  return rows[0] ?? null;
}

export async function createScript(
  db: ApiDb,
  ownerId: string,
  data: Omit<typeof scripts.$inferInsert, "ownerId">,
) {
  const [row] = await db.insert(scripts).values({ ...data, ownerId }).returning();
  return row;
}

export async function updateScript(
  db: ApiDb,
  ownerId: string,
  id: string,
  data: Partial<typeof scripts.$inferInsert>,
) {
  const [row] = await db
    .update(scripts)
    .set({ ...data, updatedAt: new Date().toISOString() })
    .where(and(eq(scripts.ownerId, ownerId), eq(scripts.id, id)))
    .returning();
  return row ?? null;
}

export async function deleteScript(db: ApiDb, ownerId: string, id: string) {
  await db.delete(scripts).where(and(eq(scripts.ownerId, ownerId), eq(scripts.id, id)));
}