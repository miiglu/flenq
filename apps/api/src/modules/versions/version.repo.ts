import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { flowVersions } from "../../db/schema";

/** Newest-first metadata for the history dropdown (snapshot excluded). */
export async function listVersions(db: ApiDb, agentId: string, limit = 50) {
  return db
    .select({
      id: flowVersions.id,
      agentId: flowVersions.agentId,
      summary: flowVersions.summary,
      pinned: flowVersions.pinned,
      createdBy: flowVersions.createdBy,
      createdAt: flowVersions.createdAt,
    })
    .from(flowVersions)
    .where(eq(flowVersions.agentId, agentId))
    .orderBy(desc(flowVersions.createdAt), desc(flowVersions.id))
    .limit(limit);
}

export async function getVersion(db: ApiDb, agentId: string, id: string) {
  const rows = await db
    .select()
    .from(flowVersions)
    .where(and(eq(flowVersions.agentId, agentId), eq(flowVersions.id, id)))
    .limit(1);
  return rows[0] ?? null;
}

/** The most recent version for an agent (used for no-op dedupe + diff summary). */
export async function getLatestVersion(db: ApiDb, agentId: string) {
  const rows = await db
    .select()
    .from(flowVersions)
    .where(eq(flowVersions.agentId, agentId))
    .orderBy(desc(flowVersions.createdAt), desc(flowVersions.id))
    .limit(1);
  return rows[0] ?? null;
}

export async function insertVersion(
  db: ApiDb,
  data: { id: string; agentId: string; snapshot: unknown; summary: string | null; pinned: boolean; createdBy: string | null },
) {
  const rows = await db.insert(flowVersions).values(data).returning();
  return rows[0]!;
}

export async function updateVersion(
  db: ApiDb,
  agentId: string,
  id: string,
  patch: { summary?: string | null; pinned?: boolean },
) {
  const rows = await db
    .update(flowVersions)
    .set(patch)
    .where(and(eq(flowVersions.agentId, agentId), eq(flowVersions.id, id)))
    .returning();
  return rows[0] ?? null;
}

export async function deleteVersion(db: ApiDb, agentId: string, id: string) {
  await db.delete(flowVersions).where(and(eq(flowVersions.agentId, agentId), eq(flowVersions.id, id)));
}

/** Prune non-pinned versions to the `keep` newest (retention cap). */
export async function pruneVersions(db: ApiDb, agentId: string, keep = 30) {
  const rows = await db
    .select({ id: flowVersions.id })
    .from(flowVersions)
    .where(and(eq(flowVersions.agentId, agentId), sql`${flowVersions.pinned} = 0`))
    .orderBy(asc(flowVersions.createdAt), asc(flowVersions.id))
    .offset(keep);
  if (!rows.length) return 0;
  const ids = rows.map((r) => r.id);
  await db.delete(flowVersions).where(and(eq(flowVersions.agentId, agentId), sql`${flowVersions.id} IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`));
  return ids.length;
}