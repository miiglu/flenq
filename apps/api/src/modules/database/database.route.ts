import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { createApiDb } from "../../db/client";
import type { Env } from "../../env";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";
import { getConnectionService, listConnectionsService } from "../connections/connections.service";
import { createTableSchema, insertRowSchema, listRowsQuerySchema, queryConsoleSchema, sqlConsoleSchema } from "./database.validator";

type Variables = { user?: AuthUser; rbac?: unknown; validated_json?: unknown };

/**
 * Platform (managed) database browser — the web "Database" section. Reads and
 * writes the owner's per-owner DataStore DO through the engine's token-gated
 * `/internal/database/*` bridge (the engine owns the store; this module is the
 * authenticated facade). `connectionId = "platform"` is the built-in default
 * store; any other id must be a platform-type connection owned by the caller.
 */
export const databaseRoute = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

const columnSchema = z.object({
  name: z.string(),
  type: z.enum(["text", "number", "boolean", "datetime", "json"]),
  required: z.boolean().optional(),
  primary: z.boolean().optional(),
  unique: z.boolean().optional(),
  default: z.unknown().optional(),
});

const tableInfoSchema = z.object({
  name: z.string(),
  defined: z.boolean(),
  columns: z.array(columnSchema),
  rowCount: z.number(),
});

const rowSchema = z.object({
  id: z.string(),
  data: z.record(z.unknown()),
  createdAt: z.string().optional(),
});

const rowPageSchema = z.object({
  rows: z.array(rowSchema),
  total: z.number(),
});

const paramConn = z.object({ connectionId: z.string() });
const paramTable = z.object({ connectionId: z.string(), table: z.string() });
const paramRow = z.object({ connectionId: z.string(), table: z.string(), rowId: z.string() });

/** Verify the connection is the built-in "platform" store or a platform-type
 *  connection owned by the caller; otherwise short-circuit with an error. */
async function checkConnection(c: Parameters<Parameters<typeof databaseRoute.openapi>[1]>[0]): Promise<null | { status: number; body: unknown }> {
  const user = c.get("user") as AuthUser;
  const id = c.req.param("connectionId") ?? "";
  if (id === "platform") return null;
  const conn = await getConnectionService(createApiDb(c.env.DB), user, id);
  if (!conn) return { status: 404, body: { error: "Connection not found" } };
  if (conn.type !== "platform") {
    return { status: 400, body: { error: "Not a platform connection — connect BYOD databases from Settings" } };
  }
  return null;
}

/** Proxy one operation through to the engine's internal database bridge. */
async function engineProxy(
  c: Parameters<Parameters<typeof databaseRoute.openapi>[1]>[0],
  path: string,
  method: string,
  body?: unknown,
  extraQuery?: Record<string, string>,
): Promise<Response> {
  const user = c.get("user") as AuthUser;
  const connectionId = c.req.param("connectionId") ?? "";
  const params = new URLSearchParams({ owner_id: user.id, connection: connectionId, ...(extraQuery ?? {}) });
  const url = `https://api/internal/database/${path}?${params.toString()}`;
  const res = await c.env.ENGINE.fetch(url, {
    method,
    headers: {
      "x-flenq-internal-token": c.env.INTERNAL_TOKEN ?? "",
      "content-type": "application/json",
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text || `Engine ${res.status}` };
  }
  return c.json(data as never, res.status as never);
}

const listTablesRoute = createRoute({
  method: "get",
  path: "/:connectionId/tables",
  tags: ["database"],
  summary: "List tables (definitions + inferred) in a platform database",
  request: { params: paramConn },
  responses: {
    200: { description: "Tables", content: { "application/json": { schema: z.object({ tables: z.array(tableInfoSchema) }) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

databaseRoute.openapi(listTablesRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "records:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const denied = await checkConnection(c);
  if (denied) return c.json(denied.body as never, denied.status as never);
  return engineProxy(c, "tables", "GET");
});

const createTableRoute = createRoute({
  method: "post",
  path: "/:connectionId/tables",
  tags: ["database"],
  summary: "Create / re-define a platform table",
  request: { params: paramConn, body: { content: { "application/json": { schema: createTableSchema } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: tableInfoSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

databaseRoute.openapi(createTableRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "records:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const denied = await checkConnection(c);
  if (denied) return c.json(denied.body as never, denied.status as never);
  const body = c.req.valid("json");
  return engineProxy(c, "tables", "POST", { name: body.name, columns: body.columns });
});

const getTableRoute = createRoute({
  method: "get",
  path: "/:connectionId/tables/:table",
  tags: ["database"],
  summary: "Get a platform table's schema + row count",
  request: { params: paramTable },
  responses: {
    200: { description: "Table", content: { "application/json": { schema: tableInfoSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

databaseRoute.openapi(getTableRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "records:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const denied = await checkConnection(c);
  if (denied) return c.json(denied.body as never, denied.status as never);
  const { table } = c.req.valid("param");
  return engineProxy(c, `tables/${encodeURIComponent(table)}`, "GET");
});

const dropTableRoute = createRoute({
  method: "delete",
  path: "/:connectionId/tables/:table",
  tags: ["database"],
  summary: "Drop a platform table (definition + all rows)",
  request: { params: paramTable },
  responses: {
    200: { description: "Dropped", content: { "application/json": { schema: z.object({ ok: z.boolean(), removed: z.number() }) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

databaseRoute.openapi(dropTableRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "records:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const denied = await checkConnection(c);
  if (denied) return c.json(denied.body as never, denied.status as never);
  const { table } = c.req.valid("param");
  return engineProxy(c, `tables/${encodeURIComponent(table)}`, "DELETE");
});

const listRowsRoute = createRoute({
  method: "get",
  path: "/:connectionId/tables/:table/rows",
  tags: ["database"],
  summary: "Page rows from a platform table",
  request: { params: paramTable, query: listRowsQuerySchema },
  responses: {
    200: { description: "Rows", content: { "application/json": { schema: rowPageSchema } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

databaseRoute.openapi(listRowsRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "records:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const denied = await checkConnection(c);
  if (denied) return c.json(denied.body as never, denied.status as never);
  const { table } = c.req.valid("param");
  const { limit, offset } = c.req.valid("query");
  return engineProxy(c, `tables/${encodeURIComponent(table)}/rows`, "GET", undefined, {
    limit: String(limit),
    offset: String(offset),
  });
});

const insertRowRoute = createRoute({
  method: "post",
  path: "/:connectionId/tables/:table/rows",
  tags: ["database"],
  summary: "Insert a row into a platform table",
  request: { params: paramTable, body: { content: { "application/json": { schema: insertRowSchema } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: z.object({ id: z.string().optional(), affected: z.number().optional() }) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

databaseRoute.openapi(insertRowRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "records:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const denied = await checkConnection(c);
  if (denied) return c.json(denied.body as never, denied.status as never);
  const { table } = c.req.valid("param");
  const body = c.req.valid("json");
  return engineProxy(c, `tables/${encodeURIComponent(table)}/rows`, "POST", { values: body.values });
});

const deleteRowRoute = createRoute({
  method: "delete",
  path: "/:connectionId/tables/:table/rows/:rowId",
  tags: ["database"],
  summary: "Delete a single row",
  request: { params: paramRow },
  responses: {
    200: { description: "Deleted", content: { "application/json": { schema: z.object({ affected: z.number() }) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
    404: { description: "Not found" },
  },
});

databaseRoute.openapi(deleteRowRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "records:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const denied = await checkConnection(c);
  if (denied) return c.json(denied.body as never, denied.status as never);
  const { table, rowId } = c.req.valid("param");
  return engineProxy(c, `tables/${encodeURIComponent(table)}/rows/${encodeURIComponent(rowId)}`, "DELETE");
});

const queryConsoleRoute = createRoute({
  method: "post",
  path: "/:connectionId/query",
  tags: ["database"],
  summary: "Query console — scoped SELECT over JSON records (no raw SQL)",
  request: { params: paramConn, body: { content: { "application/json": { schema: queryConsoleSchema } } } },
  responses: {
    200: { description: "Rows", content: { "application/json": { schema: z.object({ rows: z.array(z.record(z.unknown())) }) } } },
    400: { description: "Bad request" },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

databaseRoute.openapi(queryConsoleRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "records:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const denied = await checkConnection(c);
  if (denied) return c.json(denied.body as never, denied.status as never);
  const body = c.req.valid("json");
  // normalize `where`: object → JSON string, string passthrough (engine validates via buildPlatformWhere allow-list)
  const where = body.where === undefined ? undefined : typeof body.where === "string" ? body.where : JSON.stringify(body.where);
  return engineProxy(c, "query", "POST", { table: body.table, where, columns: body.columns, limit: body.limit });
});

const sqlConsoleRoute = createRoute({
  method: "post",
  path: "/:connectionId/sql",
  tags: ["database"],
  summary: "SQL console — proper SQL (CREATE/DROP/SELECT/INSERT/UPDATE/DELETE) scoped per owner",
  request: { params: paramConn, body: { content: { "application/json": { schema: sqlConsoleSchema } } } },
  responses: {
    200: { description: "Result", content: { "application/json": { schema: z.object({ ok: z.boolean(), rows: z.array(z.record(z.unknown())).optional(), result: z.unknown().optional(), error: z.string().optional() }) } } },
    400: { description: "Bad request" },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

databaseRoute.openapi(sqlConsoleRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "records:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const denied = await checkConnection(c);
  if (denied) return c.json(denied.body as never, denied.status as never);
  const body = c.req.valid("json");
  return engineProxy(c, "sql", "POST", { sql: body.sql });
});
const dbUsageSchema = z.object({
  id: z.string(),
  name: z.string(),
  bytesUsed: z.number(),
  quotaBytes: z.number(),
  tables: z.number(),
  rows: z.number(),
});

const dbEventSchema = z.object({
  id: z.number(),
  connection: z.string(),
  action: z.string(),
  tableName: z.string().nullable().optional(),
  ok: z.number(),
  error: z.string().nullable().optional(),
  at: z.string(),
});

const trailRoute = createRoute({
  method: "get",
  path: "/trail",
  tags: ["database"],
  summary: "Per-database usage + 7-day activity trail (rail Database card)",
  responses: {
    200: {
      description: "Trail",
      content: {
        "application/json": {
          schema: z.object({
            databases: z.array(dbUsageSchema),
            events: z.array(dbEventSchema),
            summary: z.object({
              today: z.number(),
              failedToday: z.number(),
              days: z.array(z.object({ d: z.string(), n: z.number() })),
            }),
          }),
        },
      },
    },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

databaseRoute.openapi(trailRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "records:manage:own")) return c.json({ error: "Forbidden" } as never, 403);
  const apiDb = createApiDb(c.env.DB);
  const conns = await listConnectionsService(apiDb, user);
  const targets = [
    { id: "platform", name: "Platform (default)" },
    ...(conns as Array<{ id: string; name: string; type: string }>)
      .filter((r) => r.type === "platform")
      .map((r) => ({ id: r.id, name: r.name })),
  ];

  const call = async (path: string, params: Record<string, string>): Promise<unknown> => {
    const qs = new URLSearchParams({ owner_id: user.id, ...params });
    const res = await c.env.ENGINE.fetch(`https://api/internal/database/${path}?${qs.toString()}`, {
      headers: { "x-flenq-internal-token": c.env.INTERNAL_TOKEN ?? "" },
    });
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  };

  const since = new Date(Date.now() - 7 * 86400000).toISOString();
  const [databases, eventsRaw] = await Promise.all([
    Promise.all(
      targets.map(async (t) => {
        const u = (await call("usage", { connection: t.id }).catch(() => null)) as {
          bytesUsed?: number;
          quotaBytes?: number;
          tables?: number;
          rows?: number;
        } | null;
        return {
          id: t.id,
          name: t.name,
          bytesUsed: u?.bytesUsed ?? 0,
          quotaBytes: u?.quotaBytes ?? 10 * 1024 * 1024 * 1024,
          tables: u?.tables ?? 0,
          rows: u?.rows ?? 0,
        };
      }),
    ),
    (await call("events", { since, limit: "500" }).catch(() => [])) as Array<{
      id: number;
      connection: string;
      action: string;
      tableName?: string | null;
      ok: number;
      error?: string | null;
      at: string;
    }>,
  ]);

  const events = Array.isArray(eventsRaw) ? eventsRaw : [];
  // 7-day buckets (UTC day keys) + today counters over the full window.
  const days: Array<{ d: string; n: number }> = [];
  const now = new Date();
  for (let i = 6; i >= 0; i--) {
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    days.push({ d: day.toISOString().slice(5, 10), n: 0 });
  }
  const todayKey = days[days.length - 1]?.d ?? "";
  let today = 0;
  let failedToday = 0;
  for (const e of events) {
    const key = String(e.at ?? "").slice(5, 10);
    const bucket = days.find((b) => b.d === key);
    if (bucket) bucket.n += 1;
    if (key === todayKey) {
      today += 1;
      if (!e.ok) failedToday += 1;
    }
  }
  return c.json({ databases, events: events.slice(0, 40), summary: { today, failedToday, days } } as never);
});
