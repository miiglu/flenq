const env = import.meta.env as Record<string, string | undefined>;

export type DevRole = "user" | "developer" | "admin";
export interface DevUser {
  id: string;
  role: DevRole;
}

/**
 * Dev identity for the API's header-based auth (`x-user-id` / `x-user-role`).
 * In staging/production this is replaced by a real session/JWT that hydrates
 * the same headers (or a bearer token the API verifies).
 */
export function currentUser(): DevUser {
  return {
    id: env["VITE_DEV_USER_ID"] ?? "dev-user",
    role: (env["VITE_DEV_USER_ROLE"] as DevRole) ?? "developer",
  };
}
