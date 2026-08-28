import { eq } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { billingSessions, subscriptions, marketplaceSales, royaltyLedger, templates } from "../../db/schema";

export async function findBillingByTxRef(db: ApiDb, txRef: string) {
  const rows = await db.select().from(billingSessions).where(eq(billingSessions.txRef, txRef)).limit(1);
  return rows[0] ?? null;
}

// Used inside a batch transaction by the service; we expose helpers but service builds the batch directly
export { billingSessions, subscriptions, marketplaceSales, royaltyLedger, templates };
