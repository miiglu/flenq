import { DurableObject } from "cloudflare:workers";
import { createLogger, errorFields } from "@flenq/shared";
import { fireAlert } from "@flenq/observability";
import type { Env } from "../env";
import { engineJournalDb, journalFailure } from "../alerts";
import { instanceIsTerminal } from "../instance-status";
import { apiSecretsResolver, dataAdapter, ResolverError } from "../adapters/data";
import {
  DELTA_LIMIT,
  buildBaselineSql,
  buildDeltaSql,
  greatestCursor,
  nextAlarmAt,
  validatePollChangeType,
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
  private log = createLogger({ service: "engine" });

  async provision(cfg: PollConfig): Promise<{ ok: true }> {
    // Poll only detects added rows (watermark). Reject update/delete configs at
    // install time so the builder hears about it instead of getting mislabeled
    // "update"/"delete" events carrying brand-new rows.
    validatePollChangeType(cfg.changeType);
    this.log.info("poll.provisioned", undefined, {
      trace: cfg.id,
      instanceId: cfg.instanceId,
      connection: cfg.connection,
      table: cfg.table,
      intervalSeconds: cfg.intervalSeconds,
    });
    await this.ctx.storage.put("cfg", cfg);
    await this.ctx.storage.delete("watermark");
    await this.ctx.storage.setAlarm(nextAlarmAt(Date.now(), cfg.intervalSeconds));
    return { ok: true };
  }

  async dispose(): Promise<{ ok: true }> {
    const cfg = await this.ctx.storage.get<PollConfig>("cfg");
    this.log.info("poll.disposed", undefined, { trace: cfg?.id, instanceId: cfg?.instanceId });
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.delete("cfg");
    await this.ctx.storage.delete("watermark");
    return { ok: true };
  }

  async alarm(): Promise<void> {
    const cfg = await this.ctx.storage.get<PollConfig>("cfg");
    if (cfg) this.log = this.log.withTrace(cfg.id).child({ instanceId: cfg.instanceId, connection: cfg.connection, table: cfg.table });
    if (!cfg) return;
    // A poll firing at a terminal instance only produces dropped events —
    // self-dispose instead of re-arming forever (same guard as SchedulerTrigger).
    if (await instanceIsTerminal(this.env, cfg.instanceId)) {
      this.log.warn("poll.terminal", "target instance terminal — disposing poll", {
        trace: cfg.id,
        instanceId: cfg.instanceId,
      });
      await this.dispose();
      return;
    }
    const watermark = watermarkColumn(cfg);

    const resolver = apiSecretsResolver(this.env, this.env.DB, cfg.ownerId);
    let secret;
    try {
      secret = await resolver(cfg.connection, cfg.ownerId);
    } catch (err) {
      const status = err instanceof ResolverError ? err.status : undefined;
      const transient = status === undefined || status >= 500 || status === 429;
      if (transient) {
        this.log.warn("poll.resolve.transient", "connection resolve failed; alarm will retry with backoff", {
          ...errorFields(err),
          status: status ?? "network",
        });
        throw err;
      }
      return this.fail(`connection resolve failed for "${cfg.connection}" (HTTP ${status})`, errorFields(err), "error");
    }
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
    this.log.info("poll.alarm.passed", undefined, { stateRows: state ? rows.length : "baseline", cursor });
    await this.ctx.storage.setAlarm(nextAlarmAt(Date.now(), cfg.intervalSeconds));
  }

  private async emit(cfg: PollConfig, rows: Array<Record<string, unknown>>, watermark: string, cursor: unknown): Promise<void> {
    // New rows past the watermark are always inserts — the poll has no signal for
    // edits or removals, so label them honestly regardless of the configured
    // changeType (update/delete configs never get this far; validated at provision).
    const kind = "insert";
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
    const eventId = crypto.randomUUID();
    await this.env.TRIGGER_QUEUE.send({
      event_id: eventId,
      instance_id: cfg.instanceId,
      type: "data_change",
      channel: "trigger",
      payload,
      timestamp: new Date().toISOString(),
    });
    this.log.info("poll.fired", undefined, { eventId, count: rows.length, kind });
  }

  private async fail(msg: string, fields: Record<string, unknown> = {}, level: "warn" | "error" = "warn"): Promise<void> {
    const cfg = await this.ctx.storage.get<PollConfig>("cfg");
    if (level === "error") this.log.error("poll.dormant", msg, { trace: cfg?.id, ...fields });
    else this.log.warn("poll.dormant", msg, { trace: cfg?.id, ...fields });
    await this.ctx.storage.deleteAlarm();
    // Platform alert + journal: this path used to be log-only, and level
    // "error" silently stops the poll forever (alarm deleted). docs/observability-v1.md.
    const kind = level === "error" ? ("dormant" as const) : ("trigger" as const);
    const nodeId = level === "error" ? "trigger.dormant" : "trigger.failed";
    const extra = { ...fields, connection: cfg?.connection, table: cfg?.table };
    if (cfg?.instanceId) {
      await journalFailure(engineJournalDb(this.env), { instanceId: cfg.instanceId, nodeId, error: msg, extra });
    }
    fireAlert(this.env, {
      kind,
      source: "engine",
      error: msg,
      instanceId: cfg?.instanceId,
      ownerId: cfg?.ownerId,
      extra,
    });
  }
}