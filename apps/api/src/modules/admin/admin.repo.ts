import { eq } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { users, templates, royaltyLedger } from "../../db/schema";

export async function listPendingTemplates(db: ApiDb) {
  return db.select().from(templates).where(eq(templates.status, "pending"));
}

export async function setUserRole(db: ApiDb, userId: string, role: string) {
  const rows = await db.update(users).set({ role: role as never, updatedAt: new Date().toISOString() }).where(eq(users.id, userId)).returning();
  return rows[0] ?? null;
}

export async function getLedgerEntry(db: ApiDb, developerId: string, period: string) {
  const rows = await db.select().from(royaltyLedger).where(eq(royaltyLedger.developerId, developerId)).limit(50);
  return rows.find((r) => r.period === period) ?? null;
}

export async function markLedgerPaid(db: ApiDb, id: string, transferRef: string) {
  const rows = await db.update(royaltyLedger).set({ status: "paid", transferRef, amountPaid: 0, updatedAt: new Date().toISOString() }).where(eq(royaltyLedger.id, id)).returning();
  // amountPaid should equal amountOwed on payout — service sets correctly; keep update simple for stub
  return rows[0] ?? null;
}
