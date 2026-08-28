import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { createSubscriptionSchema } from "./subscription.validator";
import * as service from "./subscription.service";
import { createApiDb } from "../../db/client";
import type { Env } from "../../env";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";

type Variables = { user?: AuthUser; rbac?: unknown; validated_json?: unknown };

export const subscriptionsRoute = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

const subscriptionSchema = z.object({
  id: z.string(),
  ownerId: z.string(),
  plan: z.string(),
  status: z.string(),
  periodStart: z.string(),
  periodEnd: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const listRoute = createRoute({
  method: "get",
  path: "/",
  tags: ["subscriptions"],
  summary: "List subscriptions",
  responses: {
    200: { description: "Subscriptions", content: { "application/json": { schema: z.array(subscriptionSchema) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

subscriptionsRoute.openapi(listRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "subscriptions:manage:own") && !hasPermission(user.role, "subscriptions:read:all")) {
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const db = createApiDb(c.env.DB);
  const rows = await service.listSubscriptionsService(db, user);
  return c.json(rows as never, 200);
});

const createRouteDef = createRoute({
  method: "post",
  path: "/",
  tags: ["subscriptions"],
  summary: "Create subscription",
  request: { body: { content: { "application/json": { schema: createSubscriptionSchema } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: subscriptionSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

subscriptionsRoute.openapi(createRouteDef, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "subscriptions:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const body = c.req.valid("json");
  const row = await service.createSubscriptionService(db, user, body as never);
  return c.json(row as never, 201);
});
