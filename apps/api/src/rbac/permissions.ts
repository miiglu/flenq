/**
 * RBAC permissions — single source of truth.
 * Every route declares the Permission it requires; middleware enforces it.
 * Resource-level ownership (own vs all) is handled by `requirePermission`
 * with an ABAC check against the loaded resource's ownerId.
 */
export const PERMISSIONS = [
  // users
  "users:list",
  "users:read:self",
  "users:read:all",
  "users:manage", // role/niche changes

  // agents
  "agents:create",
  "agents:read:own",
  "agents:read:all",
  "agents:manage:own",
  "agents:manage:all",

  // instances
  "instances:create",
  "instances:read:own",
  "instances:read:all",
  "instances:manage:own",

  // templates / marketplace
  "templates:publish",
  "templates:approve",
  "templates:list",
  "templates:read:all",

  // subscriptions
  "subscriptions:manage:own",
  "subscriptions:read:all",

  // billing / finance
  "billing:webhook", // internal, Flutterwave
  "billing:read:own",
  "billing:read:all",

  // ledger / marketplace sales
  "marketplace:read:own",
  "marketplace:read:all",
  "ledger:read:own",
  "ledger:read:all",
  "ledger:triggerPayout",

  // journals / records
  "journals:read:own",
  "journals:read:all",
  "records:manage:own",
  "records:read:all",

  // connections / secrets (BYOD)
  "connections:manage:own",
  "connections:read:all",
  "secrets:manage:own",
  "secrets:read:all",

  // user-authored functions (custom blocks + agent callables)
  "functions:manage:own",
  "functions:read:all",

  // admin
  "admin:access",
] as const;

export type Permission = (typeof PERMISSIONS)[number];
