import type { Permission } from "./permissions";

export type Role = "user" | "developer" | "admin";

/**
 * Code-driven RBAC matrix — users.role (text column) → permissions.
 * When you need dynamic roles, migrate to DB tables (roles/permissions/role_permissions)
 * and hydrate this map at request time.
 */
export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  user: [
    "users:read:self",
    "agents:read:own",
    "instances:create",
    "instances:read:own",
    "instances:manage:own",
    "templates:list",
    "subscriptions:manage:own",
    "billing:read:own",
    "marketplace:read:own",
    "ledger:read:own",
    "journals:read:own",
    "records:manage:own",
    "connections:manage:own",
    "secrets:manage:own",
    "functions:manage:own",
  ],
  developer: [
    "users:read:self",
    "agents:create",
    "agents:read:own",
    "agents:manage:own",
    "instances:create",
    "instances:read:own",
    "instances:manage:own",
    "templates:publish",
    "templates:list",
    "subscriptions:manage:own",
    "billing:read:own",
    "marketplace:read:own",
    "ledger:read:own",
    "journals:read:own",
    "records:manage:own",
    "connections:manage:own",
    "secrets:manage:own",
    "functions:manage:own",
  ],
  admin: [
    // admin has every permission
    "users:list",
    "users:read:self",
    "users:read:all",
    "users:manage",
    "agents:create",
    "agents:read:own",
    "agents:read:all",
    "agents:manage:own",
    "agents:manage:all",
    "instances:create",
    "instances:read:own",
    "instances:read:all",
    "instances:manage:own",
    "templates:publish",
    "templates:approve",
    "templates:list",
    "templates:read:all",
    "subscriptions:manage:own",
    "subscriptions:read:all",
    "billing:webhook",
    "billing:read:own",
    "billing:read:all",
    "marketplace:read:own",
    "marketplace:read:all",
    "ledger:read:own",
    "ledger:read:all",
    "ledger:triggerPayout",
    "journals:read:own",
    "journals:read:all",
    "records:manage:own",
    "records:read:all",
    "connections:manage:own",
    "connections:read:all",
    "secrets:manage:own",
    "secrets:read:all",
    "functions:manage:own",
    "functions:read:all",
    "admin:access",
  ],
};

export function hasPermission(role: Role, permission: Permission): boolean {
  const perms = ROLE_PERMISSIONS[role];
  return perms ? (perms as readonly Permission[]).includes(permission) : false;
}

export function permissionsFor(role: Role): Permission[] {
  return ROLE_PERMISSIONS[role] ?? [];
}
