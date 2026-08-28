import type { ApiDb } from "../../db/client";
import * as repo from "./journal.repo";
import { HttpError } from "../../lib/errors";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";

export async function listJournalsService(db: ApiDb, user: AuthUser, instanceId: string, limit: number, offset: number) {
  const ownerId = await repo.getInstanceOwner(db, instanceId);
  if (!ownerId) throw new HttpError(404, "Instance not found");
  const isOwner = ownerId === user.id;
  const canAll = hasPermission(user.role, "journals:read:all");
  const canOwn = hasPermission(user.role, "journals:read:own") && isOwner;
  if (!canAll && !canOwn) throw new HttpError(403, "Forbidden");
  return repo.listJournals(db, instanceId, limit, offset);
}
