import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { createInstanceSchema, controlInstanceSchema } from "./instance.validator";
import * as service from "./instance.service";
import { createApiDb } from "../../db/client";
import type { Env } from "../../env";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";

type Variables = { user?: AuthUser; rbac?: unknown; validated_json?: unknown };

export const instancesRoute = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

const instanceSchema = z.object({
  id: z.string(),
  agentId: z.string(),
  ownerId: z.string(),
  status: z.string(),
  workflowStatus: z.string().nullable().optional(),
  config: z.record(z.unknown()).optional(),
  runId: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const listRoute = createRoute({
  method: "get",
  path: "/",
  tags: ["instances"],
  summary: "List instances",
  responses: {
    200: { description: "Instances", content: { "application/json": { schema: z.array(instanceSchema) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

instancesRoute.openapi(listRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "instances:read:own") && !hasPermission(user.role, "instances:read:all")) {
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const db = createApiDb(c.env.DB);
  const rows = await service.listInstancesService(db, c.env, user);
  return c.json(rows as never, 200);
});

const getOneRoute = createRoute({
  method: "get",
  path: "/{id}",
  tags: ["instances"],
  summary: "Get instance by id",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "Instance", content: { "application/json": { schema: instanceSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

instancesRoute.openapi(getOneRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "instances:read:own") && !hasPermission(user.role, "instances:read:all")) {
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const db = createApiDb(c.env.DB);
  const { id } = c.req.valid("param");
  const row = await service.getInstanceService(db, user, id);
  return c.json(row as never, 200);
});

const createRouteDef = createRoute({
  method: "post",
  path: "/",
  tags: ["instances"],
  summary: "Create instance (provisions engine Workflow)",
  request: { body: { content: { "application/json": { schema: createInstanceSchema } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: instanceSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

instancesRoute.openapi(createRouteDef, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "instances:create")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const body = c.req.valid("json");
  const row = await service.createInstanceService(db, c.env, user, body as never);
  return c.json(row as never, 201);
});

const controlRouteDef = createRoute({
  method: "patch",
  path: "/{id}",
  tags: ["instances"],
  summary: "Control instance (pause/resume/terminate/restart/deactivate/activate)",
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { "application/json": { schema: controlInstanceSchema } } },
  },
  responses: {
    200: { description: "Controlled", content: { "application/json": { schema: z.unknown() } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

instancesRoute.openapi(controlRouteDef, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  const db = createApiDb(c.env.DB);
  const { id } = c.req.valid("param");
  const { action } = c.req.valid("json");
  const result = await service.controlInstanceService(db, c.env, user, id, action);
  return c.json(result as never, 200);
});
