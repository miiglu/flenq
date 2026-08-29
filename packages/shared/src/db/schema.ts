/**
 * D1 relational schema — TS **types only** (the typed contract). The actual
 * `.sql` migration lives with the deployable that applies it (apps/api), so
 * schema and migration stay colocated (see packages/shared README note).
 *
 * Model per spec §5.7.
 */

/** users / developers (auth, roles, profiles). `role` gates marketplace access. */
export type UserRow = {
  id: string; // UUID / external id
  email: string;
  name?: string | null;
  role: "user" | "developer" | "admin";
  /** For verified developers: their curated niche (one per niche, FCFS). */
  niche?: string | null;
  stripe_customer_id?: string | null; // Flutterwave-flavored, kept generic
  created_at: string;
  updated_at: string;
};

/** Agent = an agent *definition* (canvas graph JSON + default config). */
export type AgentRow = {
  id: string;
  owner_id: string; // → users.id
  name: string;
  description?: string | null;
  flow_graph: unknown; // FlowGraph JSON
  default_config: Record<string, unknown>;
  published: boolean;
  created_at: string;
  updated_at: string;
};

/** Instances = an installed/running agent per business (1 instance = 1 Workflow). */
export type InstanceRow = {
  id: string;
  agent_id: string; // → agents.id
  owner_id: string; // → users.id (the business)
  flow_graph?: unknown; // snapshot captured at install (agents may change)
  config: Record<string, unknown>; // user-specific bindings + values
  active: boolean;
  workflow_name?: string | null; // Cloudflare Workflows instance name
  channel?: string | null;
  created_at: string;
  updated_at: string;
};

/** Templates = published library items (internal + verified dev agents). */
export type TemplateRow = {
  id: string;
  agent_id: string; // the published AgentRow
  developer_id: string; // → users.id (owner of the agent)
  niche: string;
  version: string;
  price_monthly: number; // in minor units / cents equivalent
  published_at: string;
  status: "draft" | "pending" | "live" | "suspended";
};

/** Subscriptions (Flutterwave Payment Plans) — Flenq platform + marketplace. */
export type SubscriptionRow = {
  id: string;
  user_id: string; // subscriber/business
  template_id?: string | null; // set if a marketplace agent subscription
  plan_code?: string | null; // Flutterwave payment plan code
  status: "active" | "canceled" | "past_due" | "paused";
  amount_monthly: number;
  started_at: string;
  canceled_at?: string | null;
};

/** Billing session log (Flutterwave webhook records). */
export type BillingSessionRow = {
  id: string;
  tx_ref: string; // idempotency key
  user_id: string;
  subscription_id?: string | null;
  amount: number;
  currency: string;
  status: "pending" | "completed" | "failed" | "refunded";
  event: string; // e.g. charge.completed
  created_at: string;
};

/** Marketplace 70/30 revenue split (Phase 2 / Year 1). */
export type MarketplaceSaleRow = {
  id: string;
  template_id: string;
  developer_id: string;
  subscriber_id: string;
  amount: number;
  developer_share: number; // 70% tracked in Flenq-ledger
  paid: boolean;
  created_at: string;
};

/** Royalty/ledger = source of truth for what each dev is owed. */
export type RoyaltyLedgerRow = {
  id: string;
  developer_id: string;
  period: string; // e.g. "2026-09"
  amount_owed: number; // cumulative owed (70% share)
  amount_paid: number;
  transfer_ref?: string | null; // Flutterwave bulk-transfer reference (idempotency)
  status: "open" | "paid";
  updated_at: string;
};

/** Generic record store for keeping heavy data out of D1 (spec §5.8). */
export type RecordRow = {
  id: string;
  owner_id: string;
  kind: string; // e.g. "message", "conversation", "lead"
  instance_id?: string | null;
  session_id?: string | null; // conversation thread
  payload: unknown; // JSON; heavy linked blobs live in R2
  created_at: string;
};

/** User-authored reusable sub-flows (custom blocks + agent callables).
 *  `kind` distinguishes the two surfaces; both store a flow_graph definition. */
export type UserFlowRow = {
  id: string;
  owner_id: string; // → users.id
  kind: "custom_block" | "callable";
  name: string;
  description?: string | null;
  icon?: string | null;
  graph: unknown; // FlowGraph JSON (the sub-flow body)
  inputs: unknown; // exposed input ports / param schema (JSON)
  outputs: unknown; // exposed output ports (JSON)
  params: unknown; // parameter definitions (JSON)
  published: boolean; // marketplace-eligible
  created_at: string;
  updated_at: string;
};

/** External connection descriptors (BYOD DBs, OAuth apps, REST bases).
 *  Non-secret config only; secrets live in `secrets`. */
export type ConnectionRow = {
  id: string;
  owner_id: string; // → users.id
  name: string;
  type: "platform" | "postgres" | "mysql" | "rest" | "d1" | "oauth";
  config: unknown; // non-secret (host, hyperdrive id, base url, scopes…)
  created_at: string;
  updated_at: string;
};

/** Encrypted secrets (API keys, DB URLs, OAuth tokens). Keyed by owner + name. */
export type SecretRow = {
  id: string;
  owner_id: string; // → users.id
  connection_id?: string | null; // → connections.id when tied to a connection
  name: string;
  value: string; // encrypted at rest
  created_at: string;
};

/** Per-owner storage quota usage for the managed (platform) D1 store. */
export type StoreUsageRow = {
  owner_id: string; // PK → users.id
  bytes_used: number;
  rows_used: number;
  updated_at: string;
};

/** Watermark/cursor state for poll-based change triggers.
 *  Preferred store is a Durable Object (`PollTrigger`, one per trigger_key) that also
 *  owns the alarm; this D1 row is an optional fallback. */
export type TriggerStateRow = {
  id: string;
  owner_id: string; // → users.id
  trigger_key: string; // unique per trigger instance
  cursor: unknown; // last-seen cursor/checksum (JSON)
  updated_at: string;
};

/** Table registry for typed helpers (keys = table names). */
export const TABLES = [
  "users",
  "agents",
  "instances",
  "templates",
  "subscriptions",
  "billing_sessions",
  "marketplace_sales",
  "royalty_ledger",
  "records",
  "user_flows",
  "connections",
  "secrets",
  "store_usage",
  "trigger_state",
] as const;
export type TableName = (typeof TABLES)[number];
