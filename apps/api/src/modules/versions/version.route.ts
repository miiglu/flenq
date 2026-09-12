import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { z } from "zod";
import type { Env } from "../../env";
import type { AuthUser } from "../../middleware/auth";
import { createApiDb } from "../../db/client";
import * as service from "./version.service";
import { createVersionSchema, updateVersionSchema } from "./version.validator";

type Variables = { user?: AuthUser; rbac?: unknown; validated_json?: unknown };

export const versionsRoute = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

const versionMetaSchema = z.object({
  id: z.string(),
  agentId: z.string(),
  summary: z.string().nullable(),
  pinned: z.boolean(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
});

const versionFullSchema = versionMetaSchema.extend({ snapshot: z.unknown() });

const listRoute = createRoute({
  method: "get",
  path: "/",
  tags: ["versions"],
  summary: "List agent flow versions",
  security: [{ bearerAuth: [] }],
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: "Versions (newest first)", content: { "application/json": { schema: z.array(versionMetaSchema) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

versionsRoute.openapi(listRoute, async (c) => {
  const user = c.get("user")!;
  const { id } = c.req.valid("param");
  const db = createApiDb(c.env.DB);
  const rows = await service.listVersionsService(db, user, id);
  return c.json(rows as never, 200);
});

const createRouteDef = createRoute({
  method: "post",
  path: "/",
  tags: ["versions"],
  summary: "Snapshot a flow version",
  security: [{ bearerAuth: [] }],
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { "application/json": { schema: createVersionSchema } } },
  },
  responses: {
    201: {
      description: "Created",
      content: {
        "application/json": {
          schema: z.object({
            version: versionMetaSchema,
            pruned: z.number(),
            duplicate: z.boolean(),
          }),
        },
      },
    },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Agent not found" },
    400: { description: "No snapshot to save" },
  },
});

versionsRoute.openapi(createRouteDef, async (c) => {
  const user = c.get("user")!;
  const { id } = c.req.valid("param");
  const body = c.req.valid("json");
  const db = createApiDb(c.env.DB);
  const result = await service.createVersionService(db, user, id, body);
  return c.json(result as never, 201);
});

const getOneRoute = createRoute({
  method: "get",
  path: "/{versionId}",
  tags: ["versions"],
  summary: "Get a flow version snapshot",
  security: [{ bearerAuth: [] }],
  request: {
    params: z.object({ id: z.string(), versionId: z.string() }),
  },
  responses: {
    200: { description: "Version", content: { "application/json": { schema: versionFullSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

versionsRoute.openapi(getOneRoute, async (c) => {
  const user = c.get("user")!;
  const params = c.req.valid("param");
  const id = params.id ?? "";
  const versionId = params.versionId ?? "";
  const db = createApiDb(c.env.DB);
  const version = await service.getVersionService(db, user, id, versionId);
  return c.json(version as never, 200);
});

const updateRoute = createRoute({
  method: "patch",
  path: "/{versionId}",
  tags: ["versions"],
  summary: "Rename or pin a flow version",
  security: [{ bearerAuth: [] }],
  request: {
    params: z.object({ id: z.string(), versionId: z.string() }),
    body: { content: { "application/json": { schema: updateVersionSchema } } },
  },
  responses: {
    200: { description: "Updated", content: { "application/json": { schema: versionMetaSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

versionsRoute.openapi(updateRoute, async (c) => {
  const user = c.get("user")!;
  const params = c.req.valid("param");
  const body = c.req.valid("json");
  const db = createApiDb(c.env.DB);
  const updated = await service.updateVersionService(db, user, params.id ?? "", params.versionId ?? "", body);
  return c.json(updated as never, 200);
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/{versionId}",
  tags: ["versions"],
  summary: "Delete a flow version",
  security: [{ bearerAuth: [] }],
  request: {
    params: z.object({ id: z.string(), versionId: z.string() }),
  },
  responses: {
    200: { description: "Deleted", content: { "application/json": { schema: z.object({ ok: z.boolean() }) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

versionsRoute.openapi(deleteRoute, async (c) => {
  const user = c.get("user")!;
  const params = c.req.valid("param");
  const db = createApiDb(c.env.DB);
  await service.deleteVersionService(db, user, params.id ?? "", params.versionId ?? "");
  return c.json({ ok: true }, 200);
});