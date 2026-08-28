import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { createTemplateSchema, updateTemplateStatusSchema } from "./template.validator";
import * as service from "./template.service";
import { createApiDb } from "../../db/client";
import type { Env } from "../../env";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";

type Variables = { user?: AuthUser; rbac?: unknown; validated_json?: unknown };

export const templatesRoute = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

const templateSchema = z.object({
  id: z.string(),
  ownerId: z.string(),
  name: z.string(),
  niche: z.string(),
  status: z.enum(["draft", "live", "suspended"]),
  flowGraph: z.unknown().nullable().optional(),
  pricing: z.number().int().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const listRoute = createRoute({
  method: "get",
  path: "/",
  tags: ["templates"],
  summary: "List live templates (public)",
  responses: {
    200: { description: "Templates", content: { "application/json": { schema: z.array(templateSchema) } } },
  },
});

templatesRoute.openapi(listRoute, async (c) => {
  const db = createApiDb(c.env.DB);
  const rows = await service.listTemplatesService(db);
  return c.json(rows as never, 200);
});

const createRouteDef = createRoute({
  method: "post",
  path: "/",
  tags: ["templates"],
  summary: "Publish template (FCFS per niche)",
  request: { body: { content: { "application/json": { schema: createTemplateSchema } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: templateSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

templatesRoute.openapi(createRouteDef, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "templates:publish")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const body = c.req.valid("json");
  const row = await service.createTemplateService(db, user, body as never);
  return c.json(row as never, 201);
});

const approveRoute = createRoute({
  method: "post",
  path: "/{id}/approve",
  tags: ["templates"],
  summary: "Approve/suspend template (admin)",
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { "application/json": { schema: updateTemplateStatusSchema } } },
  },
  responses: {
    200: { description: "Updated", content: { "application/json": { schema: templateSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

templatesRoute.openapi(approveRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "templates:approve")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const { id } = c.req.valid("param");
  const body = c.req.valid("json");
  const row = await service.approveTemplateService(db, user, id, body.status as never);
  return c.json(row as never, 200);
});
