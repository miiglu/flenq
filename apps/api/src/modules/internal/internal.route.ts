import { Hono } from "hono";
import { createLogger } from "@flenq/shared";
import type { Env } from "../../env";
import { createApiDb } from "../../db/client";
import { resolveConnectionSecret } from "../connections/connections.repo";
import { resolveUserFlow } from "../userflows/userflows.repo";
import { resolveScript } from "../scripts/scripts.repo";
import { resolveSecretValue } from "../secrets/secrets.service";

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
