import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { createUserFlowSchema, updateUserFlowSchema } from "./userflows.validator";
import * as repo from "./userflows.repo";
import { createApiDb } from "../../db/client";
import type { Env } from "../../env";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";

type Variables = { user?: AuthUser; rbac?: unknown; validated_json?: unknown };

export const userFlowsRoute = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

const userFlowSchema = z.object({
  id: z.string(),
  ownerId: z.string(),
  kind: z.string(),
  name: z.string(),
  description: z.unknown().nullable().optional(),
  icon: z.unknown().nullable().optional(),
  graph: z.unknown().nullable().optional(),
  inputs: z.unknown().optional(),
  outputs: z.unknown().optional(),
  params: z.unknown().optional(),
  published: z.boolean().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const listRoute = createRoute({
  method: "get",
  path: "/",
  tags: ["functions"],
  summary: "List your saved functions (custom blocks + agent callables)",
  request: { query: z.object({ kind: z.enum(["custom_block", "callable"]).optional() }) },
  responses: {
    200: { description: "Functions", content: { "application/json": { schema: z.array(userFlowSchema) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

userFlowsRoute.openapi(listRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "functions:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const kind = c.req.query("kind") as "custom_block" | "callable" | undefined;
  const rows = await repo.listUserFlows(db, user.id, kind);
  return c.json(rows as never, 200);
});

const getRoute = createRoute({
  method: "get",
  path: "/{id}",
  tags: ["functions"],
  summary: "Get a function by id",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "Function", content: { "application/json": { schema: userFlowSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

userFlowsRoute.openapi(getRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "functions:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const { id } = c.req.valid("param");
  const row = await repo.getUserFlow(db, user.id, id);
  if (!row) return c.json({ error: "Not found" } as never, 404);
  return c.json(row as never, 200);
});

const createRouteDef = createRoute({
  method: "post",
  path: "/",
  tags: ["functions"],
  summary: "Create a function (saved sub-flow)",
  request: { body: { content: { "application/json": { schema: createUserFlowSchema } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: userFlowSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

userFlowsRoute.openapi(createRouteDef, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "functions:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const body = c.req.valid("json");
  const row = await repo.createUserFlow(db, user.id, {
    id: crypto.randomUUID(),
    name: body.name,
    kind: body.kind,
    description: body.description ?? null,
    icon: body.icon ?? null,
    graph: (body.graph as unknown) ?? {},
    inputs: (body.inputs as unknown) ?? [],
    outputs: (body.outputs as unknown) ?? [],
    params: (body.params as unknown) ?? [],
    published: body.published ?? false,
  });
  return c.json(row as never, 201);
});

const patchRoute = createRoute({
  method: "patch",
  path: "/{id}",
  tags: ["functions"],
  summary: "Update a function",
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { "application/json": { schema: updateUserFlowSchema } } },
  },
  responses: {
    200: { description: "Updated", content: { "application/json": { schema: userFlowSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

userFlowsRoute.openapi(patchRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "functions:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const { id } = c.req.valid("param");
  const body = c.req.valid("json");
  const row = await repo.updateUserFlow(db, user.id, id, body as never);
  if (!row) return c.json({ error: "Not found" } as never, 404);
  return c.json(row as never, 200);
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/{id}",
  tags: ["functions"],
  summary: "Delete a function",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "Deleted" },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

userFlowsRoute.openapi(deleteRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "functions:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const { id } = c.req.valid("param");
  const existing = await repo.getUserFlow(db, user.id, id);
  if (!existing) return c.json({ error: "Not found" } as never, 404);
  await repo.deleteUserFlow(db, user.id, id);
  return c.json({ ok: true } as never, 200);
});
