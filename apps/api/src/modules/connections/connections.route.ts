import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { createConnectionSchema } from "./connections.validator";
import * as service from "./connections.service";
import { createApiDb } from "../../db/client";
import type { Env } from "../../env";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";

type Variables = { user?: AuthUser; rbac?: unknown; validated_json?: unknown };

export const connectionsRoute = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

const connectionSchema = z.object({
  id: z.string(),
  ownerId: z.string(),
  name: z.string(),
  type: z.string(),
  config: z.unknown().optional(),
  scope: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const createRouteDef = createRoute({
  method: "post",
  path: "/",
  tags: ["connections"],
  summary: "Create connection",
  request: { body: { content: { "application/json": { schema: createConnectionSchema } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: connectionSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

connectionsRoute.openapi(createRouteDef, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "connections:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const body = c.req.valid("json");
  const db = createApiDb(c.env.DB);
  const row = await service.createConnectionService(db, user, body as never);
  return c.json(row as never, 201);
});

const listRoute = createRoute({
  method: "get",
  path: "/",
  tags: ["connections"],
  summary: "List connections",
  responses: {
    200: { description: "Connections", content: { "application/json": { schema: z.array(connectionSchema) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

connectionsRoute.openapi(listRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "connections:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const rows = await service.listConnectionsService(db, user);
  return c.json(rows as never, 200);
});

const getRoute = createRoute({
  method: "get",
  path: "/{id}",
  tags: ["connections"],
  summary: "Get connection",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "Connection", content: { "application/json": { schema: connectionSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

connectionsRoute.openapi(getRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "connections:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const { id } = c.req.valid("param");
  const row = await service.getConnectionService(db, user, id);
  if (!row) return c.json({ error: "Not found" } as never, 404);
  return c.json(row as never, 200);
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/{id}",
  tags: ["connections"],
  summary: "Delete connection",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "Deleted" },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

connectionsRoute.openapi(deleteRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "connections:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const { id } = c.req.valid("param");
  await service.deleteConnectionService(db, user, id);
  return c.json({ ok: true } as never, 200);
});

const patchRoute = createRoute({
  method: "patch",
  path: "/{id}",
  tags: ["connections"],
  summary: "Update connection scope/name",
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { "application/json": { schema: z.object({ name: z.string().optional(), scope: z.string().optional(), config: z.unknown().optional() }) } } },
  },
  responses: {
    200: { description: "Updated", content: { "application/json": { schema: connectionSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

connectionsRoute.openapi(patchRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "connections:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const { id } = c.req.valid("param");
  const body = c.req.valid("json");
  const row = await service.updateConnectionService(db, user, id, body as never);
  if (!row) return c.json({ error: "Not found" } as never, 404);
  return c.json(row as never, 200);
});

const tablesRoute = createRoute({
  method: "get",
  path: "/{id}/tables",
  tags: ["connections"],
  summary: "List tables for a platform connection",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "Tables", content: { "application/json": { schema: z.object({ tables: z.array(z.string()) }) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

connectionsRoute.openapi(tablesRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "connections:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const { id } = c.req.valid("param");
  const conn = await service.getConnectionService(db, user, id);
  if (!conn) return c.json({ error: "Not found" } as never, 404);
  if (conn.type !== "platform") return c.json({ tables: [] } as never, 200);
  const url = `https://api/internal/tables?owner_id=${encodeURIComponent(user.id)}&connection=${encodeURIComponent(id)}`;
  const res = await c.env.ENGINE.fetch(url, { headers: { "x-flenq-internal-token": c.env.INTERNAL_TOKEN ?? "" } });
  if (!res.ok) return c.json({ tables: [] } as never, 200);
  const data = (await res.json()) as { tables: string[] };
  return c.json(data as never, 200);
});
