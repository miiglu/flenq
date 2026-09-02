import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { createSecretSchema } from "./secrets.validator";
import * as service from "./secrets.service";
import { createApiDb } from "../../db/client";
import type { Env } from "../../env";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";

type Variables = { user?: AuthUser; rbac?: unknown; validated_json?: unknown };

export const secretsRoute = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

const secretSchema = z.object({
  id: z.string(),
  ownerId: z.string(),
  connectionId: z.string().nullable().optional(),
  name: z.string(),
  scope: z.string().optional(),
  createdAt: z.string(),
});

function publicSecret(row: { id: string; ownerId: string; connectionId: string | null; name: string; scope?: string | null; createdAt: string }) {
  return { id: row.id, ownerId: row.ownerId, connectionId: row.connectionId, name: row.name, scope: (row as { scope?: string }).scope ?? "generic", createdAt: row.createdAt };
}

const createRouteDef = createRoute({
  method: "post",
  path: "/",
  tags: ["secrets"],
  summary: "Create secret (value is never returned)",
  request: { body: { content: { "application/json": { schema: createSecretSchema } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: secretSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

secretsRoute.openapi(createRouteDef, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "secrets:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const body = c.req.valid("json");
  const db = createApiDb(c.env.DB);
  const row = await service.createSecretService(db, user, body as never, c.env.SECRETS_KEY);
  return c.json(publicSecret(row) as never, 201);
});

const listRoute = createRoute({
  method: "get",
  path: "/",
  tags: ["secrets"],
  summary: "List secrets (values hidden)",
  responses: {
    200: { description: "Secrets", content: { "application/json": { schema: z.array(secretSchema) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

secretsRoute.openapi(listRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "secrets:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const rows = await service.listSecretsService(db, user);
  return c.json(rows.map(publicSecret) as never, 200);
});

const getRoute = createRoute({
  method: "get",
  path: "/{id}",
  tags: ["secrets"],
  summary: "Get secret (value hidden)",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "Secret", content: { "application/json": { schema: secretSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

secretsRoute.openapi(getRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "secrets:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const { id } = c.req.valid("param");
  const row = await service.getSecretService(db, user, id);
  if (!row) return c.json({ error: "Not found" } as never, 404);
  return c.json(publicSecret(row) as never, 200);
});

const patchRoute = createRoute({
  method: "patch",
  path: "/{id}",
  tags: ["secrets"],
  summary: "Update secret (name, scope, optional value)",
  request: {
    params: z.object({ id: z.string() }),
    body: {
      content: {
        "application/json": {
          schema: z.object({ name: z.string().optional(), scope: z.string().optional(), value: z.string().optional() }),
        },
      },
    },
  },
  responses: {
    200: { description: "Updated", content: { "application/json": { schema: secretSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

secretsRoute.openapi(patchRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "secrets:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const { id } = c.req.valid("param");
  const body = c.req.valid("json");
  const row = await service.updateSecretService(db, user, id, body as never, c.env.SECRETS_KEY);
  if (!row) return c.json({ error: "Not found" } as never, 404);
  return c.json(publicSecret(row) as never, 200);
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/{id}",
  tags: ["secrets"],
  summary: "Delete secret",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "Deleted" },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

secretsRoute.openapi(deleteRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "secrets:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const { id } = c.req.valid("param");
  await service.deleteSecretService(db, user, id);
  return c.json({ ok: true } as never, 200);
});
