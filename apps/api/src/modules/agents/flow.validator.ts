import { and, eq, inArray } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { userFlows } from "../../db/schema";

/**
 * Validates that every `subFlow` referenced by a flow graph resolves to a saved
 * sub-flow (custom block or agent callable) the user actually owns. Returns the
 * list of unknown/unauthorized ids (empty = all good). Guards both the `custom`
 * block (wired) and agent `tools` callable entries.
 */
export async function validateFlowRefs(
  db: ApiDb,
  flowGraph: unknown,
  ownerId: string,
): Promise<string[]> {
  const graph = flowGraph as
    | { nodes?: Array<{ type?: string; config?: Record<string, unknown> }> }
    | null
    | undefined;
  const nodes = graph?.nodes ?? [];
  const refs = new Set<string>();

  for (const n of nodes) {
    if (n.type === "custom") {
      const sub = n.config?.subFlow;
      if (typeof sub === "string" && sub) refs.add(sub);
    } else if (n.type === "agent") {
      const tools = n.config?.tools;
      if (Array.isArray(tools)) {
        for (const t of tools) {
          if (typeof t === "string") continue; // built-in block type, not a callable
          if (t && typeof t === "object") {
            const sub = (t as Record<string, unknown>).subFlow ?? (t as Record<string, unknown>).ref;
            if (typeof sub === "string" && sub) refs.add(sub);
          }
        }
      }
    }
  }

  if (refs.size === 0) return [];
  const rows = await db
    .select({ id: userFlows.id })
    .from(userFlows)
    .where(and(eq(userFlows.ownerId, ownerId), inArray(userFlows.id, [...refs])));
  const owned = new Set(rows.map((r) => r.id));
  return [...refs].filter((id) => !owned.has(id));
}
