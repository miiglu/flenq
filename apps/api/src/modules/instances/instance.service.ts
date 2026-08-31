import { eq } from "drizzle-orm";
import { FlowGraph, collectTriggerWiring, createLogger, errorFields } from "@flenq/shared";
import { agents } from "../../db/schema";
import type { ApiDb } from "../../db/client";
import * as repo from "./instance.repo";
import * as webhookRepo from "../webhooks/webhook.repo";
import { HttpError } from "../../lib/errors";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";
import type { Env } from "../../env";

const log = createLogger({ service: "api" });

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

  // Trigger → instance wiring (webhook half): register the public webhook routes
  // declared by trigger blocks before returning so the surface is live the moment
  // the instance exists. Poll/platform provisioning is engine-owned (it holds the
  // POLL_TRIGGER + DATA_STORE bindings). Duplicate paths re-point to the latest
  // instance (last create wins — v1).
  const parsed = FlowGraph.safeParse(graph);
  if (parsed.success) {
    const wiring = collectTriggerWiring(parsed.data, { instanceId, agentId: input.agentId, ownerId: user.id });
    for (const route of wiring.webhooks) {
      await webhookRepo.upsertRoute(db, {
        path: route.path,
        ownerId: user.id,
        agentId: input.agentId,
        instanceId,
        eventType: route.eventType,
        tableName: route.table ?? null,
      });
    }
    log.info("instance.registered", undefined, {
      trace: instanceId,
      instanceId,
      agentId: input.agentId,
      ownerId: user.id,
      webhooks: wiring.webhooks.length,
      polls: wiring.polls.length,
      schedules: wiring.schedules.length,
      platformWatches: wiring.platformWatches.length,
    });
  } else {
    log.warn("instance.wiring.invalid", "flow graph failed validation; webhook routes skipped", {
      trace: instanceId,
      instanceId,
      ...errorFields(parsed.error),
    });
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
