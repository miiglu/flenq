/**
 * API-owned D1 tables. Drizzle Kit generates migrations from this file.
 * Engine's `journals` table lives in apps/engine/src/db/schema.ts and its own
 * D1 (`flenq-engine-dev`); API keeps a replica here for its local D1
 * (`flenq-api-dev`) so `GET /journals` works without cross-worker D1 sharing
 * in dev. In staging/production both workers bind the same remote D1
 * (`flenq-staging` / `flenq`) — the two CREATE TABLE statements are identical
 * and the second apply is a no-op (IF NOT EXISTS is added manually below).
 *
 * Money: integer minor units (cents/kobo), never float (fintech-grade).
 */
import { sqliteTable, text, integer, index, uniqueIndex, primaryKey } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

// ── replica of engine's journals (see apps/engine/src/db/schema.ts) ──
export const journals = sqliteTable(
  "journals",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    instanceId: text("instance_id").notNull(),
    nodeId: text("node_id").notNull(),
    success: integer("success").notNull().default(0),
    error: text("error"),
    outputJson: text("output_json").notNull().default("{}"),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [index("idx_journals_instance").on(t.instanceId, t.createdAt)],
);

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    name: text("name"),
    role: text("role", { enum: ["user", "developer", "admin"] }).notNull().default("user"),
    niche: text("niche"),
    stripeCustomerId: text("stripe_customer_id"),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [uniqueIndex("idx_users_email").on(t.email), uniqueIndex("idx_users_niche").on(t.niche)],
);

export const agents = sqliteTable(
  "agents",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id").notNull().references(() => users.id),
    name: text("name").notNull(),
    description: text("description"),
    flowGraph: text("flow_graph", { mode: "json" }).$type<unknown>(),
    // Per-flow prompt override for the voice builder agent (docs/voice-builder-v1.md §3.4).
    // Nullable: absent → the agent uses its hardcoded default rails only.
    builderPrompt: text("builder_prompt"),
    defaultConfig: text("default_config", { mode: "json" }).$type<Record<string, unknown>>().notNull().default(sql`'{}'`),
    published: integer("published", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [index("idx_agents_owner").on(t.ownerId)],
);

export const instances = sqliteTable(
  "instances",
  {
    id: text("id").primaryKey(),
    agentId: text("agent_id").notNull().references(() => agents.id),
    ownerId: text("owner_id").notNull().references(() => users.id),
    flowGraph: text("flow_graph", { mode: "json" }).$type<unknown>(),
    config: text("config", { mode: "json" }).$type<Record<string, unknown>>().notNull().default(sql`'{}'`),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    workflowName: text("workflow_name"),
    channel: text("channel"),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [index("idx_instances_agent").on(t.agentId), index("idx_instances_owner").on(t.ownerId)],
);

export const flowVersions = sqliteTable(
  "flow_versions",
  {
    id: text("id").primaryKey(),
    agentId: text("agent_id").notNull().references(() => agents.id),
    snapshot: text("snapshot", { mode: "json" }).$type<unknown>().notNull(),
    summary: text("summary"),
    pinned: integer("pinned", { mode: "boolean" }).notNull().default(false),
    createdBy: text("created_by"),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [index("idx_flow_versions_agent").on(t.agentId, t.createdAt)],
);

export const templates = sqliteTable(
  "templates",
  {
    id: text("id").primaryKey(),
    agentId: text("agent_id").notNull().references(() => agents.id),
    developerId: text("developer_id").notNull().references(() => users.id),
    niche: text("niche").notNull(),
    version: text("version").notNull(),
    priceMonthly: integer("price_monthly").notNull(), // minor units
    publishedAt: text("published_at").notNull().default(sql`(datetime('now'))`),
    status: text("status", { enum: ["draft", "pending", "live", "suspended"] }).notNull().default("pending"),
  },
  (t) => [uniqueIndex("idx_templates_niche_live").on(t.niche), index("idx_templates_developer").on(t.developerId)],
);

export const subscriptions = sqliteTable(
  "subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => users.id),
    templateId: text("template_id").references(() => templates.id),
    planCode: text("plan_code"),
    status: text("status", { enum: ["active", "canceled", "past_due", "paused"] }).notNull().default("active"),
    amountMonthly: integer("amount_monthly").notNull(), // minor units
    startedAt: text("started_at").notNull().default(sql`(datetime('now'))`),
    canceledAt: text("canceled_at"),
  },
  (t) => [index("idx_subscriptions_user").on(t.userId)],
);

export const billingSessions = sqliteTable(
  "billing_sessions",
  {
    id: text("id").primaryKey(),
    txRef: text("tx_ref").notNull(),
    userId: text("user_id").notNull().references(() => users.id),
    subscriptionId: text("subscription_id").references(() => subscriptions.id),
    amount: integer("amount").notNull(), // minor units
    currency: text("currency").notNull().default("USD"),
    status: text("status", { enum: ["pending", "completed", "failed", "refunded"] }).notNull().default("pending"),
    event: text("event").notNull(),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [uniqueIndex("idx_billing_tx_ref").on(t.txRef), index("idx_billing_user").on(t.userId)],
);

export const marketplaceSales = sqliteTable(
  "marketplace_sales",
  {
    id: text("id").primaryKey(),
    templateId: text("template_id").notNull().references(() => templates.id),
    developerId: text("developer_id").notNull().references(() => users.id),
    subscriberId: text("subscriber_id").notNull().references(() => users.id),
    amount: integer("amount").notNull(), // minor units, gross
    developerShare: integer("developer_share").notNull(), // 70% in minor units
    paid: integer("paid", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [index("idx_sales_developer").on(t.developerId), index("idx_sales_template").on(t.templateId)],
);

export const royaltyLedger = sqliteTable(
  "royalty_ledger",
  {
    id: text("id").primaryKey(),
    developerId: text("developer_id").notNull().references(() => users.id),
    period: text("period").notNull(), // "2026-09"
    amountOwed: integer("amount_owed").notNull(), // cumulative 70% owed, minor units
    amountPaid: integer("amount_paid").notNull().default(0),
    transferRef: text("transfer_ref"), // Flutterwave bulk-transfer idempotency
    status: text("status", { enum: ["open", "paid"] }).notNull().default("open"),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [uniqueIndex("idx_ledger_dev_period").on(t.developerId, t.period)],
);

export const records = sqliteTable(
  "records",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id").notNull().references(() => users.id),
    kind: text("kind").notNull(),
    instanceId: text("instance_id").references(() => instances.id),
    sessionId: text("session_id"),
    payload: text("payload", { mode: "json" }).$type<unknown>(),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [index("idx_records_owner_kind").on(t.ownerId, t.kind), index("idx_records_session").on(t.sessionId)],
);

// ── User-authored sub-flows (custom blocks + agent callables) ──
export const userFlows = sqliteTable(
  "user_flows",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id").notNull().references(() => users.id),
    kind: text("kind", { enum: ["custom_block", "callable"] }).notNull(),
    name: text("name").notNull(),
    description: text("description"),
    icon: text("icon"),
    graph: text("graph", { mode: "json" }).$type<unknown>().notNull(),
    inputs: text("inputs", { mode: "json" }).$type<unknown>().notNull().default(sql`'[]'`),
    outputs: text("outputs", { mode: "json" }).$type<unknown>().notNull().default(sql`'[]'`),
    params: text("params", { mode: "json" }).$type<unknown>().notNull().default(sql`'[]'`),
    published: integer("published", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [index("idx_userflows_owner").on(t.ownerId, t.kind)],
);

// ── User-authored Custom Scripts (`run_code` bodies, spec §3.15) ──
// A dedicated table, separate from `userFlows` (Functions = sub-flow graphs;
// Custom Script = pure JS bodies). One row per saved script, per owner.
export const scripts = sqliteTable(
  "scripts",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id").notNull().references(() => users.id),
    name: text("name").notNull(),
    code: text("code").notNull(),
    timeoutMs: integer("timeout_ms").notNull().default(5000),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [index("idx_scripts_owner").on(t.ownerId)],
);

// ── Connections (BYOD descriptors; non-secret config only) ──
export const connections = sqliteTable(
  "connections",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id").notNull().references(() => users.id),
    name: text("name").notNull(),
    type: text("type", { enum: ["platform", "postgres", "mysql", "rest", "d1", "oauth", "telegram"] }).notNull(),
    config: text("config", { mode: "json" }).$type<unknown>().notNull().default(sql`'{}'`),
    scope: text("scope").notNull().default("generic"), // generic | JSON '["flowId1",...]' for dedicated
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [index("idx_connections_owner").on(t.ownerId)],
);

// ── Secrets (encrypted at rest) ──
export const secrets = sqliteTable(
  "secrets",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id").notNull().references(() => users.id),
    connectionId: text("connection_id").references(() => connections.id),
    name: text("name").notNull(),
    value: text("value").notNull(), // encrypted at rest
    scope: text("scope").notNull().default("generic"), // generic | JSON '["flowId1",...]' for dedicated
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [index("idx_secrets_owner").on(t.ownerId)],
);

// ── Per-owner storage quota (managed platform D1) ──
export const storeUsage = sqliteTable(
  "store_usage",
  {
    ownerId: text("owner_id").primaryKey().references(() => users.id),
    bytesUsed: integer("bytes_used").notNull().default(0),
    rowsUsed: integer("rows_used").notNull().default(0),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
);

// ── Poll-trigger cursor (fallback; primary store is a PollTrigger Durable Object) ──
export const triggerState = sqliteTable(
  "trigger_state",
  {
    ownerId: text("owner_id").notNull().references(() => users.id),
    triggerKey: text("trigger_key").notNull(),
    cursor: text("cursor", { mode: "json" }).$type<unknown>().notNull().default(sql`'{}'`),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [primaryKey({ columns: [t.ownerId, t.triggerKey] })],
);

// ── Public webhook ingestion routes (trigger_http_webhook + data_change "Webhook" watch).
//    Path is the public key (`POST /webhooks/{path}`); registration happens on
//    instance create (docs/events-and-wait-v1.md §7). Last create re-points a taken path. ──
export const webhookRoutes = sqliteTable(
  "webhook_routes",
  {
    path: text("path").primaryKey(),
    ownerId: text("owner_id").notNull().references(() => users.id),
    agentId: text("agent_id").notNull(),
    instanceId: text("instance_id").notNull(),
    eventType: text("event_type", { enum: ["webhook", "data_change"] }).notNull().default("webhook"),
    tableName: text("table_name"),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [index("idx_webhook_routes_instance").on(t.instanceId)],
);

// ── Public standalone chat pages (docs/standalone-chat-page-v1.md) ──
// One row per builder chat page: binds an agent (flow), holds brand/behavior config
// (opaque JSON for now), and tracks the deploy lifecycle — **attach ≠ live**: the row
// exists as a draft (`published=false`) and only `published=true` serves a live page
// (parked base instance `flow-<agentId>`). Visitors get per-session deploy instances
// (`flow-<agentId>-<guestId>`) minted by `POST /pages/:pageId/sessions`.
export const pageConfigs = sqliteTable(
  "page_config",
  {
    id: text("id").primaryKey(), // pageId — public slug
    ownerId: text("owner_id").notNull().references(() => users.id),
    agentId: text("agent_id").notNull().references(() => agents.id),
    instanceId: text("instance_id"), // parked base instance id (deploy mode), set on publish
    published: integer("published", { mode: "boolean" }).notNull().default(false),
    visibility: text("visibility", { enum: ["public", "unlisted", "private"] }).notNull().default("public"),
    domain: text("domain"), // custom domain (phase 1b)
    config: text("config", { mode: "json" }).$type<Record<string, unknown>>().notNull().default(sql`'{}'`),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [index("idx_page_config_agent").on(t.agentId), index("idx_page_config_owner").on(t.ownerId)],
);

/**
 * One threaded conversation a visitor has with a published chat page. Claude-style:
 * resume a thread, open new chats, sidebar list sorted by `updated_at`. Each
 * conversation provisions its own deploy instance `flow-<agentId>-<conversationId>`
 * (lazily, at creation); the `ChatSession` DO keyed on that instance carries the WS +
 * last-100 history. Anonymous identity = the `flenq_visitor` cookie.
 */
export const chatConversations = sqliteTable(
  "chat_conversation",
  {
    id: text("id").primaryKey(), // crypto UUID — also the conversation deploy sessionId
    pageId: text("page_id").notNull().references(() => pageConfigs.id),
    visitorId: text("visitor_id").notNull(),
    title: text("title"), // AI-generated label (best-effort, filled after first exchange)
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => [
    index("idx_chat_conversation_page_visitor").on(t.pageId, t.visitorId),
    index("idx_chat_conversation_updated").on(t.updatedAt),
  ],
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Agent = typeof agents.$inferSelect;
export type Instance = typeof instances.$inferSelect;
export type Template = typeof templates.$inferSelect;
export type FlowVersion = typeof flowVersions.$inferSelect;
export type NewFlowVersion = typeof flowVersions.$inferInsert;
export type Journal = typeof journals.$inferSelect;
export type UserFlow = typeof userFlows.$inferSelect;
export type Connection = typeof connections.$inferSelect;
export type Secret = typeof secrets.$inferSelect;
export type StoreUsage = typeof storeUsage.$inferSelect;
export type TriggerState = typeof triggerState.$inferSelect;
export type WebhookRoute = typeof webhookRoutes.$inferSelect;
export type PageConfig = typeof pageConfigs.$inferSelect;
export type ChatConversation = typeof chatConversations.$inferSelect;
