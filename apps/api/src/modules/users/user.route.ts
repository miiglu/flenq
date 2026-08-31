import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { createUserSchema, updateUserSchema } from "./user.validator";
import * as service from "./user.service";
import * as repo from "./user.repo";
import { createApiDb } from "../../db/client";
import type { Env } from "../../env";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";

type Variables = { user?: AuthUser; rbac?: unknown; validated_json?: unknown };

export const usersRoute = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

const userSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string().nullable().optional(),
  role: z.string(),
  niche: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const listRoute = createRoute({
  method: "get",
  path: "/",
  tags: ["users"],
  summary: "List users (admin)",
  responses: {
    200: { description: "Users", content: { "application/json": { schema: z.array(userSchema) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

usersRoute.openapi(listRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "users:list")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const rows = await service.listUsersService(db, user);
  return c.json(rows as never, 200);
});

const getOneRoute = createRoute({
  method: "get",
  path: "/{id}",
  tags: ["users"],
  summary: "Get user by id",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "User", content: { "application/json": { schema: userSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

usersRoute.openapi(getOneRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "users:read:self") && !hasPermission(user.role, "users:read:all")) {
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const db = createApiDb(c.env.DB);
  const { id } = c.req.valid("param");
  const row = await service.getUserService(db, user, id);
  return c.json(row as never, 200);
});

const createRouteDef = createRoute({
  method: "post",
  path: "/",
  tags: ["users"],
  summary: "Create user",
  request: { body: { content: { "application/json": { schema: createUserSchema } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: userSchema } } },
  },
});

usersRoute.openapi(createRouteDef, async (c) => {
  const db = createApiDb(c.env.DB);
  const body = c.req.valid("json");
  const id = body.id ?? crypto.randomUUID();
  const row = await repo.upsertUserByEmail(db, { id, email: body.email, name: body.name ?? null, role: (body.role as never) ?? "user", niche: body.niche ?? null } as never);
  return c.json(row as never, 201);
});

const patchRoute = createRoute({
  method: "patch",
  path: "/{id}",
  tags: ["users"],
  summary: "Update user",
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { "application/json": { schema: updateUserSchema } } },
  },
  responses: {
    200: { description: "Updated", content: { "application/json": { schema: userSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

usersRoute.openapi(patchRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "users:read:self") && !hasPermission(user.role, "users:read:all")) {
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const db = createApiDb(c.env.DB);
  const { id } = c.req.valid("param");
  const body = c.req.valid("json");
  const row = await service.updateUserService(db, user, id, body as never);
  return c.json(row as never, 200);
});
