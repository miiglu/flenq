import type { Context, Next } from "hono";
import type { Role } from "../rbac/roles";

export type AuthUser = {
  id: string;
  role: Role;
  email?: string;
};

/**
 * Minimal auth for local/test: trusts `x-user-id` + `x-user-role` headers.
 * In staging/production this is replaced by a real issuer (JWT/session) that
 * hydrates c.set("user") from D1 `users` lookup.
 *
 * For now we hydrate from headers and, if present, verify against D1 on demand
 * in route services (not here) to keep middleware fast.
 */
export async function auth(c: Context, next: Next): Promise<void> {
  const userId = c.req.header("x-user-id");
  const roleHeader = c.req.header("x-user-role") as Role | undefined;

  if (!userId) {
    // unauthenticated — allow health and other public routes to decide;
    // protected routes will call requirePermission which checks c.get("user")
    await next();
    return;
  }

  const role: Role = roleHeader && ["user", "developer", "admin"].includes(roleHeader) ? roleHeader : "user";
  const user: AuthUser = { id: userId, role };
  c.set("user", user);

  // Dev-only: ensure the authenticated identity has a `users` row so FK
  // constraints (agents.owner_id -> users.id, etc.) don't fail. Idempotent.
  if (c.env.FLENQ_ENV === "development") {
    await c.env.DB.prepare(
      "INSERT OR IGNORE INTO users (id, email, role) VALUES (?, ?, ?)",
    )
      .bind(userId, `${userId}@local`, role)
      .run();
  }

  await next();
}

export function getUser(c: Context): AuthUser | undefined {
  return c.get("user") as AuthUser | undefined;
}
