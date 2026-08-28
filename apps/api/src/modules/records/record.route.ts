import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { createRecordSchema } from "./record.validator";
import * as service from "./record.service";
import { createApiDb } from "../../db/client";
import type { Env } from "../../env";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";

type Variables = { user?: AuthUser; rbac?: unknown; validated_json?: unknown };

export const recordsRoute = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

const recordSchema = z.object({
  id: z.string(),
  ownerId: z.string(),
  kind: z.string(),
  instanceId: z.string().nullable().optional(),
  sessionId: z.string().nullable().optional(),
  payload: z.unknown().optional(),
  createdAt: z.string(),
});

const createRouteDef = createRoute({
  method: "post",
  path: "/",
  tags: ["records"],
  summary: "Create record",
  request: { body: { content: { "application/json": { schema: createRecordSchema } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: recordSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

recordsRoute.openapi(createRouteDef, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "records:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const body = c.req.valid("json");
  const db = createApiDb(c.env.DB);
  const row = await service.createRecordService(db, user, body as never);
  return c.json(row as never, 201);
});

const listRoute = createRoute({
  method: "get",
  path: "/",
  tags: ["records"],
  summary: "List records",
  request: { query: z.object({ kind: z.string().optional() }) },
  responses: {
    200: { description: "Records", content: { "application/json": { schema: z.array(recordSchema) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

recordsRoute.openapi(listRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "records:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const kind = c.req.valid("query").kind;
  const db = createApiDb(c.env.DB);
  const rows = await service.listRecordsService(db, user, kind);
  return c.json(rows as never, 200);
});
