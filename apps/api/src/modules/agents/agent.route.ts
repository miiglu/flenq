import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { createAgentSchema, updateAgentSchema } from "./agent.validator";
import { validateFlowRefs } from "./flow.validator";
import * as service from "./agent.service";
import { createApiDb } from "../../db/client";
import type { Env } from "../../env";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";

type Variables = { user?: AuthUser; rbac?: unknown; validated_json?: unknown };

export const agentsRoute = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

const agentSchema = z.object({
  id: z.string(),
  ownerId: z.string(),
  name: z.string(),
  description: z.string().nullable().optional(),
  flowGraph: z.unknown().nullable().optional(),
  defaultConfig: z.record(z.unknown()).optional(),
  published: z.boolean().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

// GET /agents
const listRoute = createRoute({
  method: "get",
  path: "/",
  tags: ["agents"],
  summary: "List agents",
  description: "RBAC: agents:read:own (own) or agents:read:all (admin).",
  security: [{ bearerAuth: [] }],
  responses: {
    200: { description: "Agents", content: { "application/json": { schema: z.array(agentSchema) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

agentsRoute.openapi(listRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "agents:read:own") && !hasPermission(user.role, "agents:read:all")) {
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const db = createApiDb(c.env.DB);
  const rows = await service.listAgentsService(db, user);
  return c.json(rows as never, 200);
});

const getOneRoute = createRoute({
  method: "get",
  path: "/{id}",
  tags: ["agents"],
  summary: "Get agent by id",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "Agent", content: { "application/json": { schema: agentSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

agentsRoute.openapi(getOneRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "agents:read:own") && !hasPermission(user.role, "agents:read:all")) {
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const db = createApiDb(c.env.DB);
  const { id } = c.req.valid("param");
  const row = await service.getAgentService(db, user, id);
  return c.json(row as never, 200);
});

const createRouteDef = createRoute({
  method: "post",
  path: "/",
  tags: ["agents"],
  summary: "Create agent",
  request: { body: { content: { "application/json": { schema: createAgentSchema } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: agentSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

agentsRoute.openapi(createRouteDef, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "agents:create")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const body = c.req.valid("json");
  if (body.flowGraph) {
    const missing = await validateFlowRefs(db, body.flowGraph, user.id);
    if (missing.length) return c.json({ error: "Unknown function(s) referenced", missing } as never, 400);
  }
  const row = await service.createAgentService(db, user, {
    id: crypto.randomUUID(),
    name: body.name,
    description: body.description ?? null,
    flowGraph: body.flowGraph as unknown as string | null,
    defaultConfig: body.defaultConfig ?? {},
    published: body.published ?? false,
    ownerId: user.id,
  } as never);
  return c.json(row as never, 201);
});

const patchRoute = createRoute({
  method: "patch",
  path: "/{id}",
  tags: ["agents"],
  summary: "Update agent",
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { "application/json": { schema: updateAgentSchema } } },
  },
  responses: {
    200: { description: "Updated", content: { "application/json": { schema: agentSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

agentsRoute.openapi(patchRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "agents:manage:own") && !hasPermission(user.role, "agents:manage:all")) {
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const db = createApiDb(c.env.DB);
  const { id } = c.req.valid("param");
  const body = c.req.valid("json");
  if (body.flowGraph) {
    const missing = await validateFlowRefs(db, body.flowGraph, user.id);
    if (missing.length) return c.json({ error: "Unknown function(s) referenced", missing } as never, 400);
  }
  const row = await service.updateAgentService(db, user, id, body as never);
  return c.json(row as never, 200);
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/{id}",
  tags: ["agents"],
  summary: "Delete agent",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "Deleted" },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

agentsRoute.openapi(deleteRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "agents:manage:own") && !hasPermission(user.role, "agents:manage:all")) {
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const db = createApiDb(c.env.DB);
  const { id } = c.req.valid("param");
  await service.deleteAgentService(db, c.env, user, id);
  return c.json({ ok: true } as never, 200);
});
