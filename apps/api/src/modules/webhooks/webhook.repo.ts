import { eq } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { webhookRoutes } from "../../db/schema";

export async function getRouteByPath(db: ApiDb, path: string) {
  const rows = await db.select().from(webhookRoutes).where(eq(webhookRoutes.path, path)).limit(1);
  return rows[0] ?? null;
}

export async function upsertRoute(
  db: ApiDb,
  route: {
    path: string;
    ownerId: string;
    agentId: string;
    instanceId: string;
    eventType: "webhook" | "data_change";
    tableName?: string | null;
  },
) {
  await db
    .insert(webhookRoutes)
    .values({ ...route, tableName: route.tableName ?? null })
    .onConflictDoUpdate({
      target: webhookRoutes.path,
      set: {
        ownerId: route.ownerId,
        agentId: route.agentId,
        instanceId: route.instanceId,
        eventType: route.eventType,
        tableName: route.tableName ?? null,
      },
    });
}