import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { createScriptSchema, updateScriptSchema } from "./scripts.validator";
import * as repo from "./scripts.repo";
import { createApiDb } from "../../db/client";
import type { Env } from "../../env";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";

type Variables = { user?: AuthUser; rbac?: unknown; validated_json?: unknown };

export const scriptsRoute = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

const scriptSchema = z.object({
  id: z.string(),
  ownerId: z.string(),
  name: z.string(),
  code: z.string(),
  timeoutMs: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const listRoute = createRoute({
  method: "get",
  path: "/",
  tags: ["scripts"],
  summary: "List your saved custom scripts",
  responses: {
    200: { description: "Scripts", content: { "application/json": { schema: z.array(scriptSchema) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

scriptsRoute.openapi(listRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "functions:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const rows = await repo.listScripts(db, user.id);
  return c.json(rows as never, 200);
});

const getRoute = createRoute({
  method: "get",
  path: "/{id}",
  tags: ["scripts"],
  summary: "Get a script by id",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "Script", content: { "application/json": { schema: scriptSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

scriptsRoute.openapi(getRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "functions:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const { id } = c.req.valid("param");
  const row = await repo.getScript(db, user.id, id);
  if (!row) return c.json({ error: "Not found" } as never, 404);
  return c.json(row as never, 200);
});

const createRouteDef = createRoute({
  method: "post",
  path: "/",
  tags: ["scripts"],
  summary: "Create a saved custom script",
  request: { body: { content: { "application/json": { schema: createScriptSchema } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: scriptSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

scriptsRoute.openapi(createRouteDef, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "functions:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const body = c.req.valid("json");
  const row = await repo.createScript(db, user.id, {
    id: crypto.randomUUID(),
    name: body.name,
    code: body.code,
    timeoutMs: body.timeoutMs ?? 5000,
  });
  return c.json(row as never, 201);
});

const patchRoute = createRoute({
  method: "patch",
  path: "/{id}",
  tags: ["scripts"],
  summary: "Update a script",
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { "application/json": { schema: updateScriptSchema } } },
  },
  responses: {
    200: { description: "Updated", content: { "application/json": { schema: scriptSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

scriptsRoute.openapi(patchRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "functions:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const { id } = c.req.valid("param");
  const body = c.req.valid("json");
  const row = await repo.updateScript(db, user.id, id, body as never);
  if (!row) return c.json({ error: "Not found" } as never, 404);
  return c.json(row as never, 200);
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/{id}",
  tags: ["scripts"],
  summary: "Delete a script",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "Deleted" },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

scriptsRoute.openapi(deleteRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "functions:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const { id } = c.req.valid("param");
  const existing = await repo.getScript(db, user.id, id);
  if (!existing) return c.json({ error: "Not found" } as never, 404);
  await repo.deleteScript(db, user.id, id);
  return c.json({ ok: true } as never, 200);
});