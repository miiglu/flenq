import type { Context, Next } from "hono";
import { hasPermission } from "../rbac/roles";
import type { Permission } from "../rbac/permissions";
import type { AuthUser } from "./auth";
import { HttpError } from "../lib/errors";

/**
 * RBAC gate: requires the authenticated user to have `permission`.
 * Optionally also allows ownership (ABAC) when `allowOwn` and `ownerId` match.
 *
 * Usage in a route:
 *   app.get("/agents/:id", auth, requirePermission("agents:read:own"), ...)
 *   // inside handler, if resource.ownerId !== user.id && !hasPermission(user.role, "agents:read:all") → 403
 *
 * For simple cases, just `requirePermission("templates:list")`.
 * For own/all duality, use `requirePermission("agents:read:own", { allowAll: "agents:read:all" })`
 * and then enforce ownership in the service (the middleware only checks the "own" perm exists).
 */
export function requirePermission(permission: Permission, opts?: { allowAll?: Permission }) {
  return async (c: Context, next: Next) => {
    const user = c.get("user") as AuthUser | undefined;
    if (!user) throw new HttpError(401, "Unauthorized");

    const hasOwn = hasPermission(user.role, permission);
    const hasAll = opts?.allowAll ? hasPermission(user.role, opts.allowAll) : false;

    if (!hasOwn && !hasAll) {
      throw new HttpError(403, `Forbidden: requires ${permission}${opts?.allowAll ? ` or ${opts.allowAll}` : ""}`);
    }

    // store which perm was satisfied for downstream ABAC checks
    c.set("rbac", { permission, hasOwn, hasAll });
    await next();
  };
}
