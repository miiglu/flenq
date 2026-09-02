import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env";
import {
  ensureSchemaSql,
  platformStoreSql,
  platformQuerySql,
  planWatchEvents,
  type DataWatch,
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
 *
 * The DO also hosts the platform `trigger_data_change` watches (registered by
 * the engine's trigger wiring): after a successful write to a watched table it
 * enqueues a `data_change` InboundEvent so the parked flow instance is woken.
 * Watch firing is best-effort — a queue failure never breaks the store write.
 */
export class DataStore extends DurableObject<Env> {
  // Legacy non-SQLite class (v2) — kept for binding compatibility until v6 DataStoreV2 takes over.
  // New deployments use DataStoreV2 (SQLite). Do not use DataStore for new bindings.
}

export class DataStoreV2 extends DurableObject<Env> {
  private get sql(): SqlLike {
    return this.ctx.storage.sql as unknown as SqlLike;
  }

  /** Register (or update) a platform data watch for this owner's store. */
  async addWatch(watch: DataWatch): Promise<{ ok: true }> {
    const key = `watch:${watch.tableName}`;
    const watches = (await this.ctx.storage.get<DataWatch[]>(key)) ?? [];
    const existing = watches.findIndex(
      (w) => w.instanceId === watch.instanceId && w.changeType === watch.changeType,
    );
    if (existing === -1) watches.push(watch);
    else watches[existing] = watch;
    await this.ctx.storage.put(key, watches);
    return { ok: true };
  }

  /** Remove all watches belonging to one instance (torn down with the trigger). */
  async removeInstanceWatches(instanceId: string): Promise<{ removed: number }> {
    const keys = (await this.ctx.storage.list<DataWatch[]>({ prefix: "watch:" })) as unknown as Map<string, DataWatch[]>;
    let removed = 0;
    for (const [key, watches] of keys.entries()) {
      const kept = watches.filter((w) => w.instanceId !== instanceId);
      if (kept.length !== watches.length) {
        if (kept.length) await this.ctx.storage.put(key, kept);
        else await this.ctx.storage.delete(key);
        removed += watches.length - kept.length;
      }
    }
    return { removed };
  }

  async store(req: StoreReq): Promise<{ id?: string; affected?: number }> {
    ensureSchemaSql(this.sql);
    const result = await platformStoreSql(this.sql, req);
    await this.fireChangeEvents(req, result);
    return result;
  }

  async query(req: QueryReq): Promise<{ rows: unknown[] }> {
    ensureSchemaSql(this.sql);
    return platformQuerySql(this.sql, req);
  }

  async listTables(req: { ownerId: string }): Promise<{ tables: string[] }> {
    ensureSchemaSql(this.sql);
    const rows = this.sql.exec("SELECT DISTINCT table_name FROM data_records WHERE owner_id = ? LIMIT 100", req.ownerId).toArray() as Array<{ table_name: string }>;
    return { tables: rows.map((r) => r.table_name) };
  }

  private async fireChangeEvents(
    req: StoreReq,
    result: { id?: string; affected?: number },
  ): Promise<void> {
    const operation = req.operation;
    const succeeded = operation === "insert" ? result.id !== undefined : result.affected === 1;
    if (!succeeded) return;
    const watches = (await this.ctx.storage.get<DataWatch[]>(`watch:${req.tableName}`)) ?? [];
    const row =
      operation === "delete"
        ? null
        : ((req.values ?? null) as Record<string, unknown> | null);
    const events = planWatchEvents(watches, req.tableName, operation, row);
    for (const event of events) {
      try {
        await this.env.INBOUND_QUEUE.send({
          event_id: crypto.randomUUID(),
          instance_id: event.instanceId,
          type: "data_change",
          channel: "platform",
          payload: event.payload,
          timestamp: new Date().toISOString(),
        });
      } catch (err) {
        console.error(`[DataStore] watch fire failed for ${event.instanceId}: ${String(err)}`);
      }
    }
  }
}
