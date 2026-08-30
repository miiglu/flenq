import { and, eq, desc } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { userFlows } from "../../db/schema";

export type ResolvedUserFlow = {
  id: string;
  kind: string;
  name: string;
  graph: unknown;
  inputs: unknown;
  outputs: unknown;
  params: unknown;
};

/**
 * Resolver-bridge lookup used by the engine's `API` service binding (engine DB
 * ≠ api D1; the api owns the `userFlows` table). Returns the saved sub-flow
 * graph + metadata, scoped to the owner. `ownerId` is enforced when supplied so
 * one user cannot resolve another's function even over the internal channel.
 */
export async function resolveUserFlow(
  db: ApiDb,
  id: string,
  ownerId?: string,
): Promise<ResolvedUserFlow | null> {
  const rows = await db
    .select({
      id: userFlows.id,
      kind: userFlows.kind,
      name: userFlows.name,
      ownerId: userFlows.ownerId,
      graph: userFlows.graph,
      inputs: userFlows.inputs,
      outputs: userFlows.outputs,
      params: userFlows.params,
    })
    .from(userFlows)
    .where(eq(userFlows.id, id))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  if (ownerId && row.ownerId !== ownerId) return null;
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    graph: row.graph,
    inputs: row.inputs,
    outputs: row.outputs,
    params: row.params,
  };
}

export async function listUserFlows(
  db: ApiDb,
  ownerId: string,
  kind?: "custom_block" | "callable",
) {
  const q = kind
    ? db
        .select()
        .from(userFlows)
        .where(and(eq(userFlows.ownerId, ownerId), eq(userFlows.kind, kind)))
    : db.select().from(userFlows).where(eq(userFlows.ownerId, ownerId));
  return q.orderBy(desc(userFlows.updatedAt));
}

export async function getUserFlow(db: ApiDb, ownerId: string, id: string) {
  const rows = await db
    .select()
    .from(userFlows)
    .where(and(eq(userFlows.ownerId, ownerId), eq(userFlows.id, id)))
    .limit(1);
  return rows[0] ?? null;
}

export async function createUserFlow(
  db: ApiDb,
  ownerId: string,
  data: Omit<typeof userFlows.$inferInsert, "ownerId">,
) {
  const [row] = await db.insert(userFlows).values({ ...data, ownerId }).returning();
  return row;
}

export async function updateUserFlow(
  db: ApiDb,
  ownerId: string,
  id: string,
  data: Partial<typeof userFlows.$inferInsert>,
) {
  const [row] = await db
    .update(userFlows)
    .set({ ...data, updatedAt: new Date().toISOString() })
    .where(and(eq(userFlows.ownerId, ownerId), eq(userFlows.id, id)))
    .returning();
  return row ?? null;
}

export async function deleteUserFlow(db: ApiDb, ownerId: string, id: string) {
  await db.delete(userFlows).where(and(eq(userFlows.ownerId, ownerId), eq(userFlows.id, id)));
}
