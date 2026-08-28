import type { ApiDb } from "../../db/client";
import * as repo from "./subscription.repo";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";

export async function listSubscriptionsService(db: ApiDb, user: AuthUser) {
  if (hasPermission(user.role, "subscriptions:read:all")) return repo.listSubscriptions(db);
  return repo.listSubscriptions(db, user.id);
}

export async function createSubscriptionService(db: ApiDb, user: AuthUser, data: { templateId?: string | null; planCode?: string | null; amountMonthly: number }) {
  // subscriptions:manage:own already checked
  return repo.createSubscription(db, {
    id: crypto.randomUUID(),
    userId: user.id,
    templateId: data.templateId ?? null,
    planCode: data.planCode ?? null,
    amountMonthly: data.amountMonthly, // integer minor units
    status: "active",
  });
}
