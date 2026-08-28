import { eq, and } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { templates } from "../../db/schema";

export async function listTemplates(db: ApiDb, niche?: string) {
  if (niche) return db.select().from(templates).where(eq(templates.niche, niche));
  return db.select().from(templates);
}

export async function getTemplate(db: ApiDb, id: string) {
  const rows = await db.select().from(templates).where(eq(templates.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function findLiveByNiche(db: ApiDb, niche: string) {
  const rows = await db.select().from(templates).where(and(eq(templates.niche, niche), eq(templates.status, "live"))).limit(1);
  return rows[0] ?? null;
}

export async function createTemplate(db: ApiDb, data: typeof templates.$inferInsert) {
  const rows = await db.insert(templates).values(data).returning();
  return rows[0]!;
}

export async function updateTemplateStatus(db: ApiDb, id: string, status: typeof templates.$inferSelect.status) {
  const rows = await db.update(templates).set({ status }).where(eq(templates.id, id)).returning();
  return rows[0] ?? null;
}
