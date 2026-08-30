import { eq } from "drizzle-orm";
import { agents } from "../../db/schema";
import type { ApiDb } from "../../db/client";
import * as repo from "./instance.repo";
import { HttpError } from "../../lib/errors";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";
import type { Env } from "../../env";

export async function createInstanceService(
  db: ApiDb,
  env: Env,
  user: AuthUser,
  input: { agentId: string; config?: Record<string, unknown>; channel?: string | null; flowGraph?: unknown },
) {
  // lookup agent to get graph snapshot
  const agentRows = await db.select().from(agents).where(eq(agents.id, input.agentId)).limit(1);
  const agent = agentRows[0];
  if (!agent) throw new HttpError(404, "Agent not found");

  const instanceId = crypto.randomUUID();
  const graph = (input.flowGraph ?? agent.flowGraph) as unknown;

  // create DB row first (atomic with next step; if engine fails we still have row but inactive)
  const row = await repo.createInstance(db, {
    id: instanceId,
    agentId: input.agentId,
    ownerId: user.id,
    config: input.config ?? {},
    flowGraph: graph as never,
    channel: input.channel ?? null,
    active: true,
    workflowName: instanceId,
  });

  try {
    // provision Workflow via engine service binding
    const req = new Request("http://engine/instances", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: input.agentId, instanceId, graph, ownerId: user.id, initialInput: input.config ?? {} }),
    }) as unknown as never;
    const res = (await env.ENGINE.fetch(req as never)) as Response;
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new HttpError(502, `Engine failed to create instance: ${text}`);
    }
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, `Engine unreachable: ${String(e)}`);
  }

  return row;
}

export async function listInstancesService(db: ApiDb, user: AuthUser) {
  if (hasPermission(user.role, "instances:read:all")) return repo.listInstances(db);
  return repo.listInstances(db, user.id);
}

export async function getInstanceService(db: ApiDb, user: AuthUser, id: string) {
  const inst = await repo.getInstance(db, id);
  if (!inst) throw new HttpError(404, "Instance not found");
  const isOwner = inst.ownerId === user.id;
  if (!isOwner && !hasPermission(user.role, "instances:read:all")) throw new HttpError(403, "Forbidden");
  return inst;
}
