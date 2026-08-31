import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import { createApiDb } from "../../db/client";
import { instances } from "../../db/schema";
import type { Env } from "../../env";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";
import * as service from "./journal.service";

type Variables = { user?: AuthUser; rbac?: unknown; validated_json?: unknown };

export const journalsRoute = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

const journalSchema = z.object({
  id: z.number(),
  instanceId: z.string(),
  nodeId: z.string(),
  success: z.number(),
  error: z.string().nullable(),
  outputJson: z.string(),
  createdAt: z.string(),
});

const listRoute = createRoute({
  method: "get",
  path: "/",
  tags: ["journals"],
  summary: "List journals for an instance (read-only)",
  request: {
    query: z.object({
      instance_id: z.string().min(1),
      limit: z.coerce.number().int().min(1).max(100).default(20).optional(),
      offset: z.coerce.number().int().min(0).default(0).optional(),
    }),
  },
  responses: {
    200: { description: "Journals", content: { "application/json": { schema: z.array(journalSchema) } } },
    400: { description: "Bad request" },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

journalsRoute.openapi(listRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "journals:read:own") && !hasPermission(user.role, "journals:read:all")) {
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const { instance_id, limit = 20, offset = 0 } = c.req.valid("query");
  if (!instance_id) return c.json({ error: "instance_id required" } as never, 400);
  const db = createApiDb(c.env.DB);
  const rows = await service.listJournalsService(db, c.env, user, instance_id, limit, offset);
  return c.json(rows as never, 200);
});

// Live execution stream (SSE). Authz mirrors the list route: owner or read:all.
// Relays the engine's journal tail; browser closes the stream to stop polling.
journalsRoute.get("/stream", async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  const db = createApiDb(c.env.DB);
  const instanceId = c.req.query("instance_id") ?? "";
  if (!instanceId) return c.json({ error: "instance_id required" } as never, 400);
  const ownerRow = await db
    .select({ ownerId: instances.ownerId })
    .from(instances)
    .where(eq(instances.id, instanceId))
    .limit(1);
  const ownerId = ownerRow[0]?.ownerId ?? null;
  if (!ownerId) return c.json({ error: "Instance not found" } as never, 404);
  const isOwner = ownerId === user.id;
  const canAll = hasPermission(user.role, "journals:read:all");
  const canOwn = hasPermission(user.role, "journals:read:own") && isOwner;
  if (!canAll && !canOwn) return c.json({ error: "Forbidden" } as never, 403);
  const afterId = Math.max(0, Number(c.req.query("after_id")) || 0);
  return service.streamJournalsService(c.env, instanceId, afterId);
});
