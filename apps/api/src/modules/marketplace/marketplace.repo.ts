import { eq } from "drizzle-orm";
import type { ApiDb } from "../../db/client";
import { marketplaceSales, royaltyLedger } from "../../db/schema";

export async function listSales(db: ApiDb, developerId?: string) {
  if (developerId) return db.select().from(marketplaceSales).where(eq(marketplaceSales.developerId, developerId));
  return db.select().from(marketplaceSales);
}

export async function listLedger(db: ApiDb, developerId?: string) {
  if (developerId) return db.select().from(royaltyLedger).where(eq(royaltyLedger.developerId, developerId));
  return db.select().from(royaltyLedger);
}
