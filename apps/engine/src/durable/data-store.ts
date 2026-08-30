import { DurableObject } from "cloudflare:workers";
import {
  ensureSchemaSql,
  platformStoreSql,
  platformQuerySql,
  type SqlLike,
  type StoreReq,
  type QueryReq,
} from "../adapters/platform-store";

/**
 * Per-owner platform data store (architecture §7.10, spec §3.8). One instance
 * per owner/run scope (addressed via `idFromName(scopeKey)`), each holding its
 * own SQLite database. Platform (managed) `data_store` records live here instead
 * of the shared D1, giving scale + per-owner isolation. The actual storage logic
 * is in `platform-store.ts` (pure, testable) and is executed against this
 * object's SQLite via the `SqlLike` surface.
 */
export class DataStore extends DurableObject {
  private get sql(): SqlLike {
    return this.ctx.storage.sql as unknown as SqlLike;
  }

  async store(req: StoreReq): Promise<{ id?: string; affected?: number }> {
    ensureSchemaSql(this.sql);
    return platformStoreSql(this.sql, req);
  }

  async query(req: QueryReq): Promise<{ rows: unknown[] }> {
    ensureSchemaSql(this.sql);
    return platformQuerySql(this.sql, req);
  }
}
