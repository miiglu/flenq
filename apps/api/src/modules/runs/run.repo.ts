import { eq, inArray } from "drizzle-orm";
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

/** All instance ids owned by a user — tenant allowlist for the engine's running-run read. */
export async function listInstanceIdsByOwner(db: ApiDb, ownerId: string): Promise<string[]> {
  const rows = await db.select({ id: instances.id }).from(instances).where(eq(instances.ownerId, ownerId));
  return rows.map((r) => r.id);
}

/** All instance ids of one flow — tenant/scoping allowlist for runs reads. */
export async function listInstanceIdsByAgent(db: ApiDb, agentId: string): Promise<string[]> {
  const rows = await db.select({ id: instances.id }).from(instances).where(eq(instances.agentId, agentId));
  return rows.map((r) => r.id);
}

/** instanceId → agentId, chunked (D1 caps bound params at 100 per query). */
export async function mapInstanceAgents(db: ApiDb, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const rows = await db.select({ id: instances.id, agentId: instances.agentId }).from(instances).where(inArray(instances.id, chunk));
    for (const r of rows) out.set(r.id, r.agentId);
  }
  return out;
}
