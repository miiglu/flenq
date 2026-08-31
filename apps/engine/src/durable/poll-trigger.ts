import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env";
import { apiSecretsResolver, dataAdapter } from "../adapters/data";
import {
  DELTA_LIMIT,
  buildBaselineSql,
  buildDeltaSql,
  greatestCursor,
  nextAlarmAt,
  watermarkColumn,
  type PollConfig,
} from "../poll/poll-core";

/**
 * Per-trigger poll Durable Object (docs/events-and-wait-v1.md §7, decision 2026-08-31).
 *
 * One DO per data-change trigger (addressed `idFromName(triggerKey)`). The DO OWNS
 * both the watermark cursor (its storage) and its schedule (its alarm), so every
 * trigger polls on its own interval regardless of Cron-Trigger granularity.
 *
 * Loop: alarm → read a delta off the user's table via the DataAdapter → if new rows,
 * enqueue a `data_change` InboundEvent on INBOUND_QUEUE (waking the parked flow
 * instance) → store the new cursor → arm the next alarm. The first poll baselines
 * (sets the cursor, fires nothing). Deletes can't be watermark-detected — the
 * inspector directs "Removed" users to Webhook/Platform watching.
 */
export class PollTrigger extends DurableObject<Env> {
  async provision(cfg: PollConfig): Promise<{ ok: true }> {
    await this.ctx.storage.put("cfg", cfg);
    await this.ctx.storage.delete("watermark");
    await this.ctx.storage.setAlarm(nextAlarmAt(Date.now(), cfg.intervalSeconds));
    return { ok: true };
  }

  async dispose(): Promise<{ ok: true }> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.delete("cfg");
    await this.ctx.storage.delete("watermark");
    return { ok: true };
  }

  async alarm(): Promise<void> {
    const cfg = await this.ctx.storage.get<PollConfig>("cfg");
    if (!cfg) return;
    const watermark = watermarkColumn(cfg);

    const resolver = apiSecretsResolver(this.env, this.env.DB, cfg.ownerId);
    const secret = await resolver(cfg.connection, cfg.ownerId);
    if (!secret) return this.fail(`connection not found: ${cfg.connection}`);
    if (secret.type !== "postgres" && secret.type !== "mysql") {
      return this.fail(`poll unsupported for connection type "${secret.type}" — use Watching "Platform" or "Webhook" for this source`);
    }

    const adapter = dataAdapter({ db: this.env.DB, dataStore: this.env.DATA_STORE, secretsResolver: resolver });
    const state = await this.ctx.storage.get<{ cursor: unknown }>("watermark");

    // First poll baselines (newest rows) — nothing fires; later polls ask for
    // rows strictly past the stored cursor, pushed down into SQL for pg/mysql.
    const q = state
      ? buildDeltaSql(secret.type, cfg.table, watermark, DELTA_LIMIT, state.cursor)
      : buildBaselineSql(cfg.table, watermark, DELTA_LIMIT);
    const { rows } = await adapter.query({
      connection: cfg.connection,
      table: cfg.table,
      sql: q.text,
      values: q.params,
      ownerId: cfg.ownerId,
    });

    const cursor = greatestCursor(rows as Array<Record<string, unknown>>, watermark, state?.cursor ?? null);
    await this.ctx.storage.put("watermark", { cursor });

    if (state && rows.length > 0) {
      await this.emit(cfg, rows as Array<Record<string, unknown>>, watermark, cursor);
    }
    await this.ctx.storage.setAlarm(nextAlarmAt(Date.now(), cfg.intervalSeconds));
  }

  private async emit(cfg: PollConfig, rows: Array<Record<string, unknown>>, watermark: string, cursor: unknown): Promise<void> {
    const kind = cfg.changeType && cfg.changeType !== "any" ? cfg.changeType : "insert";
    const payload = {
      table: cfg.table,
      connection: cfg.connection,
      kind,
      count: rows.length,
      row: rows[0] ?? null,
      rows,
      cursor,
      watermark,
    };
    await this.env.INBOUND_QUEUE.send({
      event_id: crypto.randomUUID(),
      instance_id: cfg.instanceId,
      type: "data_change",
      channel: "trigger",
      payload,
      timestamp: new Date().toISOString(),
    });
  }

  private async fail(msg: string): Promise<void> {
    const cfg = await this.ctx.storage.get<PollConfig>("cfg");
    // A poll that can never succeed must not hammer the alarm. Leave the DO
    // dormant until it is re-provisioned (wrangler logs surface the reason).
    console.error(`[PollTrigger ${cfg?.id ?? "?"}] ${msg}`);
    await this.ctx.storage.deleteAlarm();
  }
}