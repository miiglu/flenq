import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { createTelegramSchema, connectTelegramSchema, testTelegramSchema } from "./telegram.validator";
import * as service from "./telegram.service";
import { createApiDb } from "../../db/client";
import type { Env } from "../../env";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";

type Variables = { user?: AuthUser; rbac?: unknown; validated_json?: unknown };

export const telegramRoute = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

const telegramViewSchema = z.object({
  id: z.string(),
  ownerId: z.string(),
  name: z.string(),
  type: z.literal("telegram"),
  scope: z.string(),
  bot: z.object({ id: z.number().nullable(), username: z.string().nullable(), name: z.string().nullable() }),
  linked: z.object({ agentId: z.string().nullable(), instanceId: z.string() }).nullable(),
  webhookUrl: z.string().nullable(),
  status: z.enum(["connected", "configured"]),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const ackSchema = z.object({ ok: z.literal(true) }).passthrough();

const createRouteDef = createRoute({
  method: "post",
  path: "/",
  tags: ["telegram"],
  summary: "Create Telegram integration (bot)",
  request: { body: { content: { "application/json": { schema: createTelegramSchema } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: telegramViewSchema } } },
    400: { description: "Invalid bot token" },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

telegramRoute.openapi(createRouteDef, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "connections:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const body = c.req.valid("json");
  const db = createApiDb(c.env.DB);
  const row = await service.createTelegramService(db, c.env as Env, user, body as never);
  return c.json(row as never, 201);
});

const listRoute = createRoute({
  method: "get",
  path: "/",
  tags: ["telegram"],
  summary: "List Telegram integrations",
  responses: {
    200: { description: "Integrations", content: { "application/json": { schema: z.array(telegramViewSchema) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

telegramRoute.openapi(listRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "connections:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const db = createApiDb(c.env.DB);
  const rows = await service.listTelegramService(db, c.env as Env, user);
  return c.json(rows as never, 200);
});

const connectRoute = createRoute({
  method: "post",
  path: "/{id}/connect",
  tags: ["telegram"],
  summary: "Connect a Telegram integration to a flow",
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { "application/json": { schema: connectTelegramSchema } } },
  },
  responses: {
    200: { description: "Connected", content: { "application/json": { schema: telegramViewSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

telegramRoute.openapi(connectRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "connections:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const { id } = c.req.valid("param");
  const body = c.req.valid("json");
  const db = createApiDb(c.env.DB);
  const row = await service.connectTelegramService(db, c.env as Env, user, id, body as never);
  return c.json(row as never, 200);
});

const installRoute = createRoute({
  method: "post",
  path: "/{id}/install-webhook",
  tags: ["telegram"],
  summary: "Install the Telegram webhook for an integration",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "Installed", content: { "application/json": { schema: ackSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

telegramRoute.openapi(installRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "connections:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const { id } = c.req.valid("param");
  const db = createApiDb(c.env.DB);
  const row = await service.installWebhookService(db, c.env as Env, user, id);
  return c.json(row as never, 200);
});

const webhookStatusRoute = createRoute({
  method: "get",
  path: "/{id}/webhook-status",
  tags: ["telegram"],
  summary: "Get the provider's current webhook registration for an integration",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "Status", content: { "application/json": { schema: ackSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

telegramRoute.openapi(webhookStatusRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "connections:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const { id } = c.req.valid("param");
  const db = createApiDb(c.env.DB);
  const row = await service.webhookStatusService(db, c.env as Env, user, id);
  return c.json(row as never, 200);
});

const testRoute = createRoute({
  method: "post",
  path: "/{id}/test",
  tags: ["telegram"],
  summary: "Send a test message through the integration",
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { "application/json": { schema: testTelegramSchema } } },
  },
  responses: {
    200: { description: "Sent", content: { "application/json": { schema: ackSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

telegramRoute.openapi(testRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "connections:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const { id } = c.req.valid("param");
  const body = c.req.valid("json");
  const db = createApiDb(c.env.DB);
  const row = await service.testTelegramService(db, c.env as Env, user, id, body as never);
  return c.json(row as never, 200);
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/{id}",
  tags: ["telegram"],
  summary: "Delete a Telegram integration",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "Deleted", content: { "application/json": { schema: z.object({ ok: z.boolean() }) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

telegramRoute.openapi(deleteRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "connections:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const { id } = c.req.valid("param");
  const db = createApiDb(c.env.DB);
  const row = await service.deleteTelegramService(db, c.env as Env, user, id);
  return c.json(row as never, 200);
});