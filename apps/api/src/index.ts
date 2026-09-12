import { OpenAPIHono } from "@hono/zod-openapi";
import { Scalar } from "@scalar/hono-api-reference";
import { cors } from "hono/cors";
import type { Env } from "./env";
import { auth } from "./middleware/auth";
import { errorHandler } from "./middleware/error";
import { agentsRoute } from "./modules/agents/agent.route";
import { versionsRoute } from "./modules/versions/version.route";
import { instancesRoute } from "./modules/instances/instance.route";
import { templatesRoute } from "./modules/templates/template.route";
import { usersRoute } from "./modules/users/user.route";
import { journalsRoute } from "./modules/journals/journal.route";
import { subscriptionsRoute } from "./modules/subscriptions/subscription.route";
import { billingRoute } from "./modules/billing/billing.route";
import { marketplaceRoute } from "./modules/marketplace/marketplace.route";
import { recordsRoute } from "./modules/records/record.route";
import { adminRoute } from "./modules/admin/admin.route";
import { connectionsRoute } from "./modules/connections/connections.route";
import { databaseRoute } from "./modules/database/database.route";
import { secretsRoute } from "./modules/secrets/secrets.route";
import { telegramRoute } from "./modules/telegram/telegram.route";
import { userFlowsRoute } from "./modules/userflows/userflows.route";
import { scriptsRoute } from "./modules/scripts/scripts.route";
import { internalRoute } from "./modules/internal/internal.route";
import { webhookRoute } from "./modules/webhooks/webhook.route";
import { testRoute } from "./modules/test/test.route";
import { chatRoute } from "./modules/chat/chat.route";
import { mediaRoute } from "./modules/chat/media.route";

type Variables = { user?: import("./middleware/auth").AuthUser; rbac?: unknown; validated_json?: unknown };

const app = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

app.use("*", cors());
app.use("*", auth);
app.onError(errorHandler);

// ── OpenAPI doc + Scalar UI ──────────────────────────────────────────
app.doc("/openapi.json", {
  openapi: "3.0.0",
  info: { title: "Flenq API", version: "0.1.0", description: "Control plane for Flenq — agents, instances, templates, marketplace, billing (fintech-grade), journals. RBAC via `x-user-id`/`x-user-role` (dev)." },
  servers: [{ url: "http://localhost:8789", description: "Local" }],
});

app.get("/docs", Scalar({ url: "/openapi.json", theme: "kepler" } as never));
app.get("/reference", Scalar({ url: "/openapi.json" } as never));

// ── Health ───────────────────────────────────────────────────────────
app.get("/", (c) => c.json({ ok: true, service: "flenq-api", env: c.env.FLENQ_ENV }));
app.get("/health", (c) => c.json({ ok: true }));

// ── Domain modules (plain Hono sub-routers — kept for now; OpenAPI routes are defined inside each module via app.openapi) ──
app.route("/agents", agentsRoute);
app.route("/agents/:id/versions", versionsRoute);
app.route("/instances", instancesRoute);
app.route("/templates", templatesRoute);
app.route("/users", usersRoute);
app.route("/journals", journalsRoute);
app.route("/subscriptions", subscriptionsRoute);
app.route("/billing", billingRoute);
app.route("/marketplace", marketplaceRoute);
app.route("/records", recordsRoute);
app.route("/admin", adminRoute);
app.route("/connections", connectionsRoute);
app.route("/database", databaseRoute);
app.route("/secrets", secretsRoute);
app.route("/telegram", telegramRoute);
app.route("/functions", userFlowsRoute);
app.route("/scripts", scriptsRoute);

// Public webhook ingestion (trigger routes). Before notFound so unmatched paths
// fall through to the catch-all. Auth middleware is stateless, so no user header
// is required — the route itself validates the path.
app.route("/webhooks", webhookRoute);
app.route("/chat", chatRoute);
app.route("/media", mediaRoute);
app.route("/", testRoute);

// Internal-only resolver bridge for the engine (service binding). Mounted before
// notFound; guarded by CF-Connecting-IP absence inside the route.
app.route("/internal", internalRoute);

app.notFound((c) => c.json({ error: "Not Found" }, 404));

export default {
  fetch: app.fetch,
};
