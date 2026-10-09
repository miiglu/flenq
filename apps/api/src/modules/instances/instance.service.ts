import { eq } from "drizzle-orm";
import { FlowGraph, collectTriggerWiring, createLogger, errorFields, deployInstanceId } from "@flenq/shared";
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
  input: { agentId: string; config?: Record<string, unknown>; channel?: string | null; flowGraph?: unknown; mode?: "create" | "resume_or_create"; sessionId?: string },
) {
  // lookup agent to get graph snapshot
  const agentRows = await db.select().from(agents).where(eq(agents.id, input.agentId)).limit(1);
  const agent = agentRows[0];
  if (!agent) throw new HttpError(404, "Agent not found");

  const graph = (input.flowGraph ?? agent.flowGraph) as unknown;

  // Instance identity: editor Run (`mode: "create"`, default) always gets a
  // fresh id for clean test isolation. Deploy (`mode: "resume_or_create"`) uses
  // a deterministic id — per flow (`flow:<agentId>`) or per chat session
  // (`flow:<agentId>:<sessionId>`) — so the same instance is reused across
  // events and multiple users get isolated conversations.
  const mode = input.mode ?? "create";
  let instanceId: string;
  if (mode === "resume_or_create") {
    instanceId = deployInstanceId(input.agentId, input.sessionId);
  } else {
    instanceId = crypto.randomUUID();
  }

  // Resume path: an existing active instance for this identity is reused — the
  // engine re-provisions triggers idempotently and delivers the input as an
  // event; no new row, no duplicate workflow.
  const existing = await repo.getInstance(db, instanceId);
  if (existing) {
    if (existing.active) {
      try {
        const req = new Request("http://engine/instances", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ agentId: input.agentId, instanceId, graph, ownerId: user.id, initialInput: input.config ?? {}, mode: "resume_or_create", instanceMode: "deploy" }),
        }) as unknown as never;
        const res = (await env.ENGINE.fetch(req as never)) as Response;
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          throw new HttpError(502, `Engine failed to resume instance: ${text}`);
        }
        return { ...existing, resumed: true } as never;
      } catch (e) {
        if (e instanceof HttpError) throw e;
        throw new HttpError(502, `Engine unreachable: ${String(e)}`);
      }
    } else {
      // Instance ended/terminated — was noisy error before; now just warn and reuse id.
      log.warn("instance.ended", "instance ended — reactivating", { instanceId, agentId: input.agentId });
      const updated = await repo.updateInstance(db, instanceId, { active: true, flowGraph: graph as never });
      // Reactivated row will be used below; skip fresh create.
      // Fall through to engine provision with existing row.
      const row = updated ?? (await repo.getInstance(db, instanceId))!;
      try {
        const req = new Request("http://engine/instances", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ agentId: input.agentId, instanceId, graph, ownerId: user.id, initialInput: input.config ?? {}, mode: "resume_or_create", instanceMode: "deploy" }),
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
  }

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
          body: JSON.stringify({
            agentId: input.agentId,
            instanceId,
            graph,
            ownerId: user.id,
            initialInput: input.config ?? {},
            mode: "resume_or_create",
            instanceMode: mode === "create" ? "test" : "deploy",
          }),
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

export async function listInstancesService(db: ApiDb, env: Env, user: AuthUser) {
  const rows = hasPermission(user.role, "instances:read:all") ? await repo.listInstances(db) : await repo.listInstances(db, user.id);
  if (rows.length === 0) return rows;
  // Live workflow status (queued/running/waiting/paused/terminated/…) from
  // the engine. Best effort — on any failure the list still renders with the
  // active flag alone.
  try {
    const headers: Record<string, string> = {};
    if (env.INTERNAL_TOKEN) headers["x-flenq-internal-token"] = env.INTERNAL_TOKEN;
    const req = new Request(
      `http://engine/internal/instances/status?ids=${encodeURIComponent(rows.map((r) => r.id).join(","))}`,
      { headers },
    ) as unknown as never;
    const res = (await env.ENGINE.fetch(req as never)) as Response;
    if (res.ok) {
      const statuses = (await res.json()) as Array<{ id: string; status: string | null }>;
      const byId = new Map(statuses.map((s) => [s.id, s.status]));
      return rows.map((r) => ({ ...r, workflowStatus: byId.get(r.id) ?? null }));
    }
  } catch {
    // engine unreachable — fall through to rows without live status
  }
  return rows;
}

export async function getInstanceService(db: ApiDb, user: AuthUser, id: string) {
  const inst = await repo.getInstance(db, id);
  if (!inst) throw new HttpError(404, "Instance not found");
  const isOwner = inst.ownerId === user.id;
  if (!isOwner && !hasPermission(user.role, "instances:read:all")) throw new HttpError(403, "Forbidden");
  return inst;
}

/**
 * Instance control-plane actions:
 *  - pause / resume / terminate / restart → the engine's Workflow binding
 *    (instance-level execution control, 1:1 with the Workflow API).
 *  - deactivate / activate → flow-level "inactive" flag (the instance row stays,
 *    but event ingestion gates on `active`; deploy/trigger wiring is skipped).
 */
export async function controlInstanceService(
  db: ApiDb,
  env: Env,
  user: AuthUser,
  id: string,
  action: "pause" | "resume" | "terminate" | "restart" | "deactivate" | "activate",
) {
  const inst = await repo.getInstance(db, id);
  if (!inst) throw new HttpError(404, "Instance not found");
  const isOwner = inst.ownerId === user.id;
  const canManage = hasPermission(user.role, "instances:manage:own") && isOwner;
  const canAll = hasPermission(user.role, "instances:read:all");
  if (!canManage && !canAll) throw new HttpError(403, "Forbidden");

  if (action === "deactivate") {
    return repo.updateInstance(db, id, { active: false });
  }
  if (action === "activate") {
    return repo.updateInstance(db, id, { active: true });
  }

  // Keep per-trigger scheduler DOs in lock-step with instance lifecycle:
  //   pause     → pause each SchedulerTrigger (drop alarm, keep config)
  //   resume    → start each SchedulerTrigger (re-arm)
  //   terminate → dispose each SchedulerTrigger (destroy alarm + config)
  const graph = inst.flowGraph as unknown;
  const parsed = FlowGraph.safeParse(graph);
  const schedulerAction = action === "pause" ? "pause" : action === "resume" ? "start" : action === "terminate" ? "dispose" : undefined;
  const controlSchedulers = async () => {
    if (schedulerAction === undefined || !parsed.success) return;
    const wiring = collectTriggerWiring(parsed.data, { instanceId: id, agentId: inst.agentId, ownerId: inst.ownerId });
    if (!wiring.schedules.length) return;
    for (const schedule of wiring.schedules) {
      try {
        const ctrl = new Request(
          `http://engine/scheduler-triggers?id=${encodeURIComponent(schedule.triggerKey)}${schedulerAction === "start" || schedulerAction === "pause" ? `&action=${schedulerAction}` : ""}`,
          schedulerAction === "dispose" ? { method: "DELETE" } : { method: "PATCH" },
        ) as unknown as never;
        const sres = (await env.ENGINE.fetch(ctrl as never)) as Response;
        if (!sres.ok) {
          log.warn("instance.scheduler.control.failed", undefined, {
            trace: id, instanceId: id, action, triggerKey: schedule.triggerKey, status: sres.status,
          });
        }
      } catch (e) {
        log.warn("instance.scheduler.control.error", undefined, {
          trace: id, instanceId: id, action, triggerKey: schedule.triggerKey, error: String(e),
        });
      }
    }
  };

  // On terminate we must dispose scheduler DOs even if the engine 409s (the
  // instance already finished, so there is nothing left to control) — otherwise
  // the SchedulerTriggers survive and keep firing a dead instance.
  if (action === "terminate") await controlSchedulers();

  const req = new Request(`http://engine/instances/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action }),
  }) as unknown as never;
  const res = (await env.ENGINE.fetch(req as never)) as Response;
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    // A 409 on terminate means the instance already completed — it is terminal,
    // so treat the request as idempotent success rather than an error.
    if (action === "terminate" && res.status === 409) return { ok: true, alreadyComplete: true };
    throw new HttpError(502, `Engine instance ${action} failed: ${res.status} ${text}`);
  }

  if (action !== "terminate") await controlSchedulers();

  return res.json();
}
