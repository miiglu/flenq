const env = import.meta.env as Record<string, string | undefined>;

export type DevRole = "user" | "developer" | "admin";
export interface DevUser {
  id: string;
  role: DevRole;
  email?: string;
  name?: string;
}

const STORAGE_KEY = "flenq-auth";

function readStored(): DevUser | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DevUser;
    if (!parsed.id) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Identity for the API's header-based auth (`x-user-id` / `x-user-role`).
 * Falls back to env-configured dev identity when nothing is stored yet.
 */
export function currentUser(): DevUser {
  const stored = readStored();
  if (stored) return stored;
  return {
    id: env["VITE_DEV_USER_ID"] ?? "dev-user",
    role: (env["VITE_DEV_USER_ROLE"] as DevRole) ?? "developer",
  };
}

export function isAuthenticated(): boolean {
  return readStored() !== null;
}

export function signIn(user: DevUser): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(user));
}

export function signOut(): void {
  localStorage.removeItem(STORAGE_KEY);
}