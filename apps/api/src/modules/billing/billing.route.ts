import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { flutterwaveWebhookSchema } from "./billing.validator";
import * as service from "./billing.service";
import { createApiDb } from "../../db/client";
import type { Env } from "../../env";

type Variables = { user?: import("../../middleware/auth").AuthUser; rbac?: unknown; validated_json?: unknown };

export const billingRoute = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

const billingSessionSchema = z.object({
  id: z.string(),
  ownerId: z.string(),
  provider: z.string(),
  txRef: z.string(),
  status: z.string(),
  amount: z.number().int(),
  currency: z.string(),
  createdAt: z.string(),
});

const webhookRoute = createRoute({
  method: "post",
  path: "/webhooks/flutterwave",
  tags: ["billing"],
  summary: "Flutterwave webhook (credit + 70/30 ledger)",
  description: "Verifies `verif-hash` against FLENQ_FLUTTERWAVE_HASH; idempotent via tx_ref UNIQUE; atomic D1 batch.",
  request: { body: { content: { "application/json": { schema: flutterwaveWebhookSchema } } } },
  responses: {
    200: { description: "Processed", content: { "application/json": { schema: billingSessionSchema } } },
    401: { description: "Invalid hash" },
    400: { description: "Bad request" },
  },
});

billingRoute.openapi(webhookRoute, async (c) => {
  const db = createApiDb(c.env.DB);
  const body = c.req.valid("json");
  const signature = c.req.header("verif-hash") ?? c.req.header("x-flutterwave-signature") ?? undefined;
  const rawBody = JSON.stringify(body);
  const row = await service.handleFlutterwaveWebhook(db, body as never, {
    rawBody,
    signature,
    expectedHash: c.env.FLENQ_FLUTTERWAVE_HASH,
  });
  return c.json(row as never, 200);
});

const sessionsRoute = createRoute({
  method: "get",
  path: "/sessions",
  tags: ["billing"],
  summary: "List billing sessions (latest 50)",
  responses: {
    200: { description: "Sessions", content: { "application/json": { schema: z.array(billingSessionSchema) } } },
  },
});

billingRoute.openapi(sessionsRoute, async (c) => {
  const db = createApiDb(c.env.DB);
  const { billingSessions } = await import("../../db/schema");
  const rows = await db.select().from(billingSessions).limit(50);
  return c.json(rows as never, 200);
});
