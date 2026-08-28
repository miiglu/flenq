import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { adminUpdateUserRoleSchema, adminTemplateDecisionSchema, adminPayoutSchema } from "./admin.validator";
import * as service from "./admin.service";
import { createApiDb } from "../../db/client";
import type { Env } from "../../env";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";

type Variables = { user?: AuthUser; rbac?: unknown; validated_json?: unknown };

export const adminRoute = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

const userRoleSchema = z.object({
  id: z.string(),
  email: z.string(),
  role: z.string(),
  updatedAt: z.string(),
});

const templateSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: z.string(),
  updatedAt: z.string(),
});

const payoutSchema = z.object({
  developerId: z.string(),
  period: z.string(),
  transferRef: z.string(),
  status: z.string(),
});

const pendingRoute = createRoute({
  method: "get",
  path: "/templates/pending",
  tags: ["admin"],
  summary: "List pending templates (admin:access)",
  responses: {
    200: { description: "Pending templates", content: { "application/json": { schema: z.array(templateSchema) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

adminRoute.openapi(pendingRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "admin:access")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const rows = await service.listPendingTemplatesService(db, user);
  return c.json(rows as never, 200);
});

const roleRoute = createRoute({
  method: "patch",
  path: "/users/{id}/role",
  tags: ["admin"],
  summary: "Set user role (admin)",
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { "application/json": { schema: adminUpdateUserRoleSchema } } },
  },
  responses: {
    200: { description: "Updated", content: { "application/json": { schema: userRoleSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

adminRoute.openapi(roleRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "admin:access")) return c.json({ error: "Forbidden" } as never, 403);
  const { id } = c.req.valid("param");
  const body = c.req.valid("json");
  const db = createApiDb(c.env.DB);
  const row = await service.setUserRoleService(db, user, id, body.role as never);
  return c.json(row as never, 200);
});

const decisionRoute = createRoute({
  method: "post",
  path: "/templates/{id}/decision",
  tags: ["admin"],
  summary: "Decide template (approve/suspend)",
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { "application/json": { schema: adminTemplateDecisionSchema } } },
  },
  responses: {
    200: { description: "Updated", content: { "application/json": { schema: templateSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

adminRoute.openapi(decisionRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "admin:access")) return c.json({ error: "Forbidden" } as never, 403);
  const { id } = c.req.valid("param");
  const body = c.req.valid("json");
  const db = createApiDb(c.env.DB);
  const row = await service.decideTemplateService(db, user, id, body.status as never);
  return c.json(row as never, 200);
});

const payoutRoute = createRoute({
  method: "post",
  path: "/payouts/trigger",
  tags: ["admin"],
  summary: "Trigger developer payout",
  request: { body: { content: { "application/json": { schema: adminPayoutSchema } } } },
  responses: {
    200: { description: "Payout initiated", content: { "application/json": { schema: payoutSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

adminRoute.openapi(payoutRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "admin:access")) return c.json({ error: "Forbidden" } as never, 403);
  const body = c.req.valid("json");
  const db = createApiDb(c.env.DB);
  const row = await service.triggerPayoutService(db, user, body.developerId, body.period, crypto.randomUUID());
  return c.json(row as never, 200);
});
