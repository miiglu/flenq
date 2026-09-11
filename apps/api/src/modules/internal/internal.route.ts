import { Hono } from "hono";
import { createLogger } from "@flenq/shared";
import type { Env } from "../../env";
import { createApiDb } from "../../db/client";
import { resolveConnectionSecret } from "../connections/connections.repo";
import { resolveUserFlow } from "../userflows/userflows.repo";
import { resolveScript } from "../scripts/scripts.repo";
import { resolveSecretValue } from "../secrets/secrets.service";
import { resolveTelegramConnectionService } from "../telegram/telegram.service";
import { createAgent, getAgent, updateAgent } from "../agents/agent.repo";
import { getUser } from "../users/user.repo";
import { validateFlowRefs } from "../agents/flow.validator";

const log = createLogger({ service: "api" });

export const internalRoute = new Hono<{ Bindings: Env }>();

/**
 * Resolver bridge — the engine calls this over its `API` service binding to
 * resolve a BYOD connection's type + config + credentials at runtime
 * (engine DB ≠ api D1; the api owns the `connections`/`secrets` tables).
 *
 * Auth: the engine attaches `x-flenq-internal-token` matching `INTERNAL_TOKEN`.
 * This replaces the old CF-Connecting-IP guard which was unreliable for
 * service-bound traffic in local dev and in Cloudflare's production inter-worker
 * routing.
 */
internalRoute.get("/connections/:id", async (c) => {
  const token = c.req.header("x-flenq-internal-token");
  const expected = c.env.INTERNAL_TOKEN;
  if (!expected) {
    log.warn("internal.token.missing", "INTERNAL_TOKEN not configured on the API — rejecting until it is set", { connection: c.req.param("id") });
    return c.json({ error: "Forbidden" } as never, 403);
  }
  if (token !== expected) {
    log.warn("internal.token.invalid", "x-flenq-internal-token mismatch", { connection: c.req.param("id") });
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const id = c.req.param("id");
  const ownerId = c.req.header("x-owner-id") ?? undefined;
  const resolved = await resolveConnectionSecret(createApiDb(c.env.DB), id, ownerId);
  if (!resolved) {
    log.info("internal.connections.miss", "no secret for connection", { connection: id, ownerId });
    return c.json({ error: "Not found" } as never, 404);
  }
  log.debug("internal.connections.ok", undefined, { connection: id, ownerId });
  return c.json(resolved as never);
});

/**
 * Resolver bridge for saved sub-flows (custom blocks + agent callables). The
 * engine's `callFlow` seam resolves a `subFlow` id here at runtime; the api owns
 * the `userFlows` table. Ownership is enforced when `x-owner-id` is supplied.
 */
internalRoute.get("/flows/:id", async (c) => {
  const token = c.req.header("x-flenq-internal-token");
  const expected = c.env.INTERNAL_TOKEN;
  if (!expected || token !== expected) {
    log.warn("internal.token.invalid", "x-flenq-internal-token missing or mismatched", { flow: c.req.param("id") });
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const id = c.req.param("id");
  const ownerId = c.req.header("x-owner-id") ?? undefined;
  const resolved = await resolveUserFlow(createApiDb(c.env.DB), id, ownerId);
  if (!resolved) {
    log.info("internal.flows.miss", "no flow for id", { flow: id, ownerId });
    return c.json({ error: "Not found" } as never, 404);
  }
  return c.json(resolved as never);
});

/**
 * Resolver bridge for saved custom scripts (`run_code`, spec §3.15). The
 * engine's `run_code` executor resolves a `scriptId` here at runtime; the api
 * owns the `scripts` table. Ownership is enforced when `x-owner-id` is supplied.
 */
internalRoute.get("/scripts/:id", async (c) => {
  const token = c.req.header("x-flenq-internal-token");
  const expected = c.env.INTERNAL_TOKEN;
  if (!expected || token !== expected) {
    log.warn("internal.token.invalid", "x-flenq-internal-token missing or mismatched", { script: c.req.param("id") });
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const id = c.req.param("id");
  const ownerId = c.req.header("x-owner-id") ?? undefined;
  const resolved = await resolveScript(createApiDb(c.env.DB), id, ownerId);
  if (!resolved) {
    log.info("internal.scripts.miss", "no script for id", { script: id, ownerId });
    return c.json({ error: "Not found" } as never, 404);
  }
  return c.json(resolved as never);
});

internalRoute.get("/secrets/:key", async (c) => {
  const token = c.req.header("x-flenq-internal-token");
  const expected = c.env.INTERNAL_TOKEN;
  if (!expected || token !== expected) {
    log.warn("internal.token.invalid", "x-flenq-internal-token missing or mismatched", { key: c.req.param("key") });
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const key = c.req.param("key");
  const ownerId = c.req.header("x-owner-id") ?? undefined;
  if (!ownerId) return c.json({ error: "x-owner-id required" } as never, 400);
  const value = await resolveSecretValue(createApiDb(c.env.DB), ownerId, key, c.env.SECRETS_KEY);
  if (value === null) {
    log.info("internal.secrets.miss", "no secret for key", { key, ownerId });
    return c.json({ error: "Not found" } as never, 404);
  }
  return c.json({ value } as never);
});

internalRoute.post("/connectors/telegram/resolve", async (c) => {
  const token = c.req.header("x-flenq-internal-token");
  const expected = c.env.INTERNAL_TOKEN;
  if (!expected || token !== expected) {
    log.warn("internal.telegram.token.invalid", "x-flenq-internal-token missing or mismatched on telegram resolve");
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const body = (await c.req.json().catch(() => ({}))) as { connectionId?: unknown; sessionId?: unknown };
  const connectionId = body.connectionId;
  if (typeof connectionId !== "string" || !connectionId) return c.json({ error: "connectionId required" } as never, 400);
  const sessionId = typeof body.sessionId === "string" && body.sessionId ? body.sessionId : undefined;
  const resolved = await resolveTelegramConnectionService(createApiDb(c.env.DB), c.env as Env, connectionId, sessionId);
  if (!resolved) {
    log.info("internal.telegram.miss", "no telegram connection for id", { connectionId });
    return c.json({ error: "Not found" } as never, 404);
  }
  log.debug("internal.telegram.ok", undefined, { connectionId, sessionId });
  return c.json(resolved as never);
});

/**
 * Voice-builder bridge — the engine's `BuilderVoiceSession` DO edits the open
 * flow draft (docs/voice-builder-v1.md §2/§3.2). Reads/writes the same `agents`
 * row the editor's Save uses (D1 write-through, not a second copy). Ownership is
 * enforced via `x-owner-id` matching the row owner. Both routes are token-gated
 * like the resolver bridges above.
 */
internalRoute.get("/agents/:id", async (c) => {
  const token = c.req.header("x-flenq-internal-token");
  const expected = c.env.INTERNAL_TOKEN;
  if (!expected || token !== expected) {
    log.warn("internal.agents.token.invalid", "x-flenq-internal-token missing or mismatched", { agent: c.req.param("id") });
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const id = c.req.param("id");
  const ownerId = c.req.header("x-owner-id") ?? undefined;
  const row = await getAgent(createApiDb(c.env.DB), id);
  if (!row) return c.json({ error: "Not found" } as never, 404);
  if (ownerId && row.ownerId !== ownerId) {
    log.warn("internal.agents.owner", "flow owner mismatch on internal read", { agent: id, ownerId });
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const owner = await getUser(createApiDb(c.env.DB), row.ownerId);
  return c.json(
    {
      id: row.id,
      ownerId: row.ownerId,
      ownerName: owner?.name ?? null,
      name: row.name,
      flowGraph: row.flowGraph ?? null,
      builderPrompt: row.builderPrompt ?? null,
    } as never,
    200,
  );
});

internalRoute.patch("/agents/:id", async (c) => {
  const token = c.req.header("x-flenq-internal-token");
  const expected = c.env.INTERNAL_TOKEN;
  if (!expected || token !== expected) {
    log.warn("internal.agents.token.invalid", "x-flenq-internal-token missing or mismatched", { agent: c.req.param("id") });
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const id = c.req.param("id");
  const ownerId = c.req.header("x-owner-id") ?? undefined;
  const db = createApiDb(c.env.DB);
  const row = await getAgent(db, id);
  if (!row) return c.json({ error: "Not found" } as never, 404);
  if (ownerId && row.ownerId !== ownerId) {
    log.warn("internal.agents.owner", "flow owner mismatch on internal write", { agent: id, ownerId });
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const body = (await c.req.json().catch(() => ({}))) as { flowGraph?: unknown; builderPrompt?: string | null };
  if (body.flowGraph !== undefined) {
    const missing = await validateFlowRefs(db, body.flowGraph as never, row.ownerId);
    if (missing.length) return c.json({ error: "Unknown function(s) referenced", missing } as never, 400);
  }
  const patch: Partial<typeof row> = {};
  if (body.flowGraph !== undefined) patch.flowGraph = body.flowGraph as never;
  if (body.builderPrompt !== undefined) patch.builderPrompt = body.builderPrompt;
  const updated = await updateAgent(db, id, patch as never);
  return c.json({ ok: true, id, updatedAt: updated?.updatedAt } as never, 200);
});

/**
 * Voice-builder flow creation — the engine calls this when the user gives it an
 * idea with NO flow open yet; it spins up a fresh `agents` row (blank canvas)
 * that the builder then edits via the GET/PATCH routes above.
 */
internalRoute.post("/agents", async (c) => {
  const token = c.req.header("x-flenq-internal-token");
  const expected = c.env.INTERNAL_TOKEN;
  if (!expected || token !== expected) {
    log.warn("internal.agents.token.invalid", "x-flenq-internal-token missing or mismatched (create)");
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const ownerId = c.req.header("x-owner-id");
  if (!ownerId) {
    log.warn("internal.agents.no-owner", "create refused: missing x-owner-id");
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const body = (await c.req.json().catch(() => ({}))) as { name?: unknown; builderPrompt?: unknown };
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
  if (!name) return c.json({ error: "A flow name is required" } as never, 400);
  const row = await createAgent(createApiDb(c.env.DB), {
    id: crypto.randomUUID(),
    ownerId,
    name,
    flowGraph: { nodes: [], edges: [] },
    builderPrompt: typeof body.builderPrompt === "string" ? body.builderPrompt.slice(0, 2000) || null : null,
  } as never);
  return c.json({ id: row.id, ownerId, name: row.name, flowGraph: row.flowGraph, builderPrompt: row.builderPrompt } as never, 201);
});
