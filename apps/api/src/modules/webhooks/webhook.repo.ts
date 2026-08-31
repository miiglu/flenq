import { eq } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { webhookRoutes, instances } from "../../db/schema";

export async function getRouteByPath(db: ApiDb, path: string) {
  const rows = await db.select().from(webhookRoutes).where(eq(webhookRoutes.path, path)).limit(1);
  const route = rows[0];
  if (!route) return null;
  // Deactivated flows stop serving their webhook paths (flow-level "inactive").
  const inst = await db.select({ active: instances.active }).from(instances).where(eq(instances.id, route.instanceId)).limit(1);
  if (inst[0] && !inst[0].active) return null;
  return route;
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