import { Hono } from "hono";
import type { Env } from "../../env";
import { createApiDb } from "../../db/client";
import { resolveConnectionSecret } from "../connections/connections.repo";
import { resolveUserFlow } from "../userflows/userflows.repo";

export const internalRoute = new Hono<{ Bindings: Env }>();

/**
 * Resolver bridge — the engine calls this over its `API` service binding to
 * resolve a BYOD connection's type + config + credentials at runtime
 * (engine DB ≠ api D1; the api owns the `connections`/`secrets` tables).
 *
 * Internal-only: requests that arrive through Cloudflare's public edge carry a
 * `CF-Connecting-IP` header; service-binding requests do not. We reject anything
 * that has it, so this endpoint is unreachable from the public internet even
 * though it lives on the same Worker.
 */
internalRoute.get("/connections/:id", async (c) => {
  if (c.req.header("cf-connecting-ip")) {
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const id = c.req.param("id");
  const ownerId = c.req.header("x-owner-id") ?? undefined;
  const resolved = await resolveConnectionSecret(createApiDb(c.env.DB), id, ownerId);
  if (!resolved) return c.json({ error: "Not found" } as never, 404);
  return c.json(resolved as never);
});

/**
 * Resolver bridge for saved sub-flows (custom blocks + agent callables). The
 * engine's `callFlow` seam resolves a `subFlow` id here at runtime; the api owns
 * the `userFlows` table. Ownership is enforced when `x-owner-id` is supplied.
 */
internalRoute.get("/flows/:id", async (c) => {
  if (c.req.header("cf-connecting-ip")) {
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const id = c.req.param("id");
  const ownerId = c.req.header("x-owner-id") ?? undefined;
  const resolved = await resolveUserFlow(createApiDb(c.env.DB), id, ownerId);
  if (!resolved) return c.json({ error: "Not found" } as never, 404);
  return c.json(resolved as never);
});
