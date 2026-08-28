import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import * as service from "./marketplace.service";
import { createApiDb } from "../../db/client";
import type { Env } from "../../env";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";

type Variables = { user?: AuthUser; rbac?: unknown; validated_json?: unknown };

export const marketplaceRoute = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

const saleSchema = z.object({
  id: z.string(),
  templateId: z.string(),
  buyerId: z.string(),
  developerId: z.string(),
  price: z.number().int(),
  royaltyAmount: z.number().int().optional(),
  createdAt: z.string(),
});

const ledgerSchema = z.object({
  id: z.string(),
  developerId: z.string(),
  period: z.string(),
  amountOwed: z.number().int(),
  status: z.string().optional(),
  updatedAt: z.string(),
});

const salesRoute = createRoute({
  method: "get",
  path: "/sales",
  tags: ["marketplace"],
  summary: "List marketplace sales",
  request: { query: z.object({ developerId: z.string().optional() }) },
  responses: {
    200: { description: "Sales", content: { "application/json": { schema: z.array(saleSchema) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

marketplaceRoute.openapi(salesRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "marketplace:read:own") && !hasPermission(user.role, "marketplace:read:all")) {
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const developerId = c.req.valid("query").developerId;
  const db = createApiDb(c.env.DB);
  const rows = await service.listSalesService(db, user, developerId);
  return c.json(rows as never, 200);
});

const ledgerRoute = createRoute({
  method: "get",
  path: "/ledger",
  tags: ["marketplace"],
  summary: "List royalty ledger",
  request: { query: z.object({ developerId: z.string().optional() }) },
  responses: {
    200: { description: "Ledger", content: { "application/json": { schema: z.array(ledgerSchema) } } },
    401: { description: "Unauthorized" },
    403: { description: "Forbidden" },
  },
});

marketplaceRoute.openapi(ledgerRoute, async (c) => {
  const user = c.get("user") as AuthUser;
  if (!user) return c.json({ error: "Unauthorized" } as never, 401);
  if (!hasPermission(user.role, "ledger:read:own") && !hasPermission(user.role, "ledger:read:all")) {
    return c.json({ error: "Forbidden" } as never, 403);
  }
  const developerId = c.req.valid("query").developerId;
  const db = createApiDb(c.env.DB);
  const rows = await service.listLedgerService(db, user, developerId);
  return c.json(rows as never, 200);
});
