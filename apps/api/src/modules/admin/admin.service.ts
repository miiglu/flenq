import type { ApiDb } from "../../db/client";
import * as repo from "./admin.repo";
import * as tmplRepo from "../templates/template.repo";
import { HttpError } from "../../lib/errors";
import type { AuthUser } from "../../middleware/auth";
import { hasPermission } from "../../rbac/roles";
import { eq } from "drizzle-orm";
import { royaltyLedger } from "../../db/schema";

function assertAdmin(user: AuthUser) {
  if (!hasPermission(user.role, "admin:access")) throw new HttpError(403, "Requires admin:access");
}

export async function listPendingTemplatesService(db: ApiDb, user: AuthUser) {
  assertAdmin(user);
  return repo.listPendingTemplates(db);
}

export async function setUserRoleService(db: ApiDb, user: AuthUser, targetUserId: string, role: string) {
  assertAdmin(user);
  const updated = await repo.setUserRole(db, targetUserId, role);
  if (!updated) throw new HttpError(404, "User not found");
  return updated;
}

export async function decideTemplateService(db: ApiDb, user: AuthUser, templateId: string, status: "live" | "suspended" | "draft") {
  assertAdmin(user);
  const tpl = await tmplRepo.getTemplate(db, templateId);
  if (!tpl) throw new HttpError(404, "Template not found");
  if (status === "live") {
    const live = await tmplRepo.findLiveByNiche(db, tpl.niche);
    if (live && live.id !== templateId) throw new HttpError(409, `Niche "${tpl.niche}" already live`);
  }
  return tmplRepo.updateTemplateStatus(db, templateId, status);
}

export async function triggerPayoutService(db: ApiDb, user: AuthUser, developerId: string, period: string, envTransferRef?: string) {
  assertAdmin(user);
  if (!hasPermission(user.role, "ledger:triggerPayout")) throw new HttpError(403, "Requires ledger:triggerPayout");
  const entry = await repo.getLedgerEntry(db, developerId, period);
  if (!entry) throw new HttpError(404, "Ledger entry not found");
  if (entry.status === "paid") throw new HttpError(409, "Already paid");

  const transferRef = envTransferRef ?? `tr_${developerId}_${period}_${Date.now()}`;
  // Idempotency: if transferRef already set, return
  if (entry.transferRef) throw new HttpError(409, "Payout already triggered");

  // In production, call Flutterwave bulk transfer here with idempotencyKey = transferRef
  // For now, atomic update
  const updated = await db.update(royaltyLedger).set({ status: "paid", transferRef, amountPaid: entry.amountOwed, updatedAt: new Date().toISOString() }).where(eq(royaltyLedger.id, entry.id)).returning();
  return updated[0]!;
}
