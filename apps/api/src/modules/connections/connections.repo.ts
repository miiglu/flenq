import { and, eq } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { connections, secrets } from "../../db/schema";

export type ResolvedConnectionSecret = {
  id: string;
  type: string;
  config: unknown;
  credentials?: Record<string, unknown>;
};

/**
 * Resolver-bridge lookup: given a connection id, return its type + non-secret
 * `config` + the resolved `credentials` (parsed from the linked secret `value`).
 * Used by the engine's `API` service binding (engine DB ≠ api D1). `ownerId` is
 * an optional ownership scope enforced when supplied.
 */
export async function resolveConnectionSecret(
  db: ApiDb,
  connectionId: string,
  ownerId?: string,
): Promise<ResolvedConnectionSecret | null> {
  const rows = await db
    .select({ id: connections.id, type: connections.type, config: connections.config, ownerId: connections.ownerId })
    .from(connections)
    .where(eq(connections.id, connectionId))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  if (ownerId && row.ownerId !== ownerId) return null;

  const sec = await db
    .select({ value: secrets.value })
    .from(secrets)
    .where(and(eq(secrets.connectionId, connectionId), eq(secrets.ownerId, row.ownerId)))
    .limit(1);

  let credentials: Record<string, unknown> | undefined;
  const raw = sec[0]?.value;
  if (raw) {
    try {
      credentials = JSON.parse(raw as string);
    } catch {
      credentials = { token: raw as string };
    }
  }
  return { id: row.id, type: row.type, config: row.config, credentials };
}

export async function createConnection(db: ApiDb, data: typeof connections.$inferInsert) {
  const rows = await db.insert(connections).values(data).returning();
  return rows[0]!;
}

export async function listConnections(db: ApiDb, ownerId: string) {
  return db.select().from(connections).where(eq(connections.ownerId, ownerId));
}

export async function getConnection(db: ApiDb, ownerId: string, id: string) {
  const rows = await db.select().from(connections).where(and(eq(connections.ownerId, ownerId), eq(connections.id, id)));
  return rows[0] ?? null;
}

export async function deleteConnection(db: ApiDb, ownerId: string, id: string) {
  await db.delete(connections).where(and(eq(connections.ownerId, ownerId), eq(connections.id, id)));
}

export async function updateConnection(db: ApiDb, ownerId: string, id: string, data: Partial<typeof connections.$inferInsert>) {
  const rows = await db.update(connections).set(data).where(and(eq(connections.ownerId, ownerId), eq(connections.id, id))).returning();
  return rows[0] ?? null;
}
