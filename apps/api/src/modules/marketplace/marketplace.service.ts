import type { ApiDb } from "../../db/client";
import * as repo from "./marketplace.repo";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";
import { HttpError } from "../../lib/errors";

export async function listSalesService(db: ApiDb, user: AuthUser, developerId?: string) {
  if (developerId && developerId !== user.id && !hasPermission(user.role, "marketplace:read:all")) throw new HttpError(403, "Forbidden");
  if (!developerId && !hasPermission(user.role, "marketplace:read:all")) return repo.listSales(db, user.id);
  return repo.listSales(db, developerId);
}

export async function listLedgerService(db: ApiDb, user: AuthUser, developerId?: string) {
  if (developerId && developerId !== user.id && !hasPermission(user.role, "ledger:read:all")) throw new HttpError(403, "Forbidden");
  if (!developerId && !hasPermission(user.role, "ledger:read:all")) return repo.listLedger(db, user.id);
  return repo.listLedger(db, developerId);
}
