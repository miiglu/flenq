import { eq } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { agents, instances } from "../../db/schema";

/** Owner of a flow (agent) — for run-scope authorization. */
export async function getAgentOwner(db: ApiDb, agentId: string): Promise<string | null> {
  const rows = await db.select({ ownerId: agents.ownerId }).from(agents).where(eq(agents.id, agentId)).limit(1);
  return rows[0]?.ownerId ?? null;
}

/** Owner of an instance — same lookup the journals routes use. */
export async function getInstanceOwner(db: ApiDb, instanceId: string): Promise<string | null> {
  const rows = await db.select({ ownerId: instances.ownerId }).from(instances).where(eq(instances.id, instanceId)).limit(1);
  return rows[0]?.ownerId ?? null;
}
