import type { ApiDb } from "../../db/client";
import * as repo from "./user.repo";
import { HttpError } from "../../lib/errors";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";

export async function listUsersService(db: ApiDb, user: AuthUser) {
  if (!hasPermission(user.role, "users:list") && !hasPermission(user.role, "users:read:all")) throw new HttpError(403, "Forbidden");
  return repo.listUsers(db);
}

export async function getUserService(db: ApiDb, user: AuthUser, id: string) {
  const row = await repo.getUser(db, id);
  if (!row) throw new HttpError(404, "User not found");
  const isSelf = row.id === user.id;
  if (!isSelf && !hasPermission(user.role, "users:read:all")) throw new HttpError(403, "Forbidden");
  return row;
}

export async function updateUserService(db: ApiDb, caller: AuthUser, id: string, patch: { name?: string | null; role?: string; niche?: string | null }) {
  const isSelf = caller.id === id;
  const isAdmin = hasPermission(caller.role, "users:manage");
  if (!isSelf && !isAdmin) throw new HttpError(403, "Forbidden");
  if (patch.role && !isAdmin) throw new HttpError(403, "Only admin can change role");
  return repo.updateUser(db, id, patch as never);
}
