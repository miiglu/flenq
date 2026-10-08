import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { createApiDb } from "../../db/client";
import type { Env } from "../../env";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";
import * as service from "./run.service";

type Variables = { user?: AuthUser; rbac?: unknown; validated_json?: unknown };

export const runsRoute = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

const runSchema = z.object({
  id: z.number(),
  instanceId: z.string(),
  agentId: z.string().nullable(),
  status: z.string(),
  error: z.string().nullable(),
  failedNode: z.string().nullable(),
  retries: z.number(),
  turn: z.number(),
  durationMs: z.number(),
  startedAt: z.string(),
  createdAt: z.string(),
  currentStatus: z.string().nullable().optional(),
  currentOutput: z.string().nullable().optional(),
});

const listRoute = createRoute({
  method: "get",
  path: "/",
  tags: ["runs"],
  summary: "List finished runs (read-only)",
  request: {
    query: z.object({
      agent_id: z.string().min(1).optional(),
      instance_id: z.string().min(1).optional(),
      status: z.enum(["error", "success"]).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50).optional(),
      offset: z.coerce.number().int().min(0).default(0).optional(),
    }),
  },
  responses: {
    200: { description: "Runs", content: { "application/json": { schema: z.array(runSchema) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

runsRoute.openapi(listRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "journals:read:own") && !hasPermission(user.role, "journals:read:all")) {
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const q = c.req.valid("query");
  const db = createApiDb(c.env.DB);
  const rows = await service.listRunsService(
    db,
    c.env,
    user,
    {
      agentId: q.agent_id,
      instanceId: q.instance_id,
      status: q.status,
      limit: q.limit ?? 50,
      offset: q.offset ?? 0,
    },
  );
  return c.json(rows as never, 200);
});

const runningRoute = createRoute({
  method: "get",
  path: "/running",
  tags: ["runs"],
  summary: "In-flight runs with current node state (realtime)",
  responses: {
    200: { description: "Running runs", content: { "application/json": { schema: z.array(runSchema) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

runsRoute.openapi(runningRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "journals:read:own") && !hasPermission(user.role, "journals:read:all")) {
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const db = createApiDb(c.env.DB);
  const rows = await service.listRunningService(db, c.env, user);
  return c.json(rows as never, 200);
});
