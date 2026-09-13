import { and, desc, eq } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { chatConversations, pageConfigs } from "../../db/schema";

export async function getPage(db: ApiDb, id: string) {
  const rows = await db.select().from(pageConfigs).where(eq(pageConfigs.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function listPages(db: ApiDb, ownerId: string) {
  return db.select().from(pageConfigs).where(eq(pageConfigs.ownerId, ownerId));
}

/** Create or full-overwrite (save-as-draft). NEVER touches `published`/`instanceId`. */
export async function upsertPage(db: ApiDb, data: typeof pageConfigs.$inferInsert) {
  const { id, ownerId, agentId, published, visibility, domain, config } = data;
  await db
    .insert(pageConfigs)
    .values({ id, ownerId, agentId, visibility, domain, config, published: published ?? false })
    .onConflictDoUpdate({
      target: pageConfigs.id,
      set: {
        ownerId,
        agentId,
        visibility,
        domain,
        config,
        updatedAt: new Date().toISOString(),
      },
    });
  return getPage(db, id);
}

export async function updatePage(db: ApiDb, id: string, patch: Partial<typeof pageConfigs.$inferInsert>) {
  const { published, instanceId, visibility, domain, config } = patch;
  const rows = await db
    .update(pageConfigs)
    .set({ published, instanceId, visibility, domain, config, updatedAt: new Date().toISOString() })
    .where(eq(pageConfigs.id, id))
    .returning();
  return rows[0] ?? null;
}

/** A visitor's conversation threads for a page, most recent first (the sidebar). */
export async function listConversations(db: ApiDb, pageId: string, visitorId: string) {
  return db
    .select()
    .from(chatConversations)
    .where(and(eq(chatConversations.pageId, pageId), eq(chatConversations.visitorId, visitorId)))
    .orderBy(desc(chatConversations.updatedAt))
    .limit(100);
}

export async function getConversation(db: ApiDb, id: string) {
  const rows = await db.select().from(chatConversations).where(eq(chatConversations.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function createConversation(db: ApiDb, pageId: string, visitorId: string, id: string) {
  const rows = await db
    .insert(chatConversations)
    .values({ id, pageId, visitorId })
    .returning();
  return rows[0] ?? null;
}

/** Record an AI title + bump `updated_at` so the sidebar re-orders to this thread. */
export async function updateConversationTitle(db: ApiDb, id: string, title: string) {
  const rows = await db
    .update(chatConversations)
    .set({ title, updatedAt: new Date().toISOString() })
    .where(eq(chatConversations.id, id))
    .returning();
  return rows[0] ?? null;
}