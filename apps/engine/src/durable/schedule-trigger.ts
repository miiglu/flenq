import { DurableObject } from "cloudflare:workers";
import { createLogger, errorFields } from "@flenq/shared";
import type { Env } from "../env";
import { nextScheduleFire, type SchedulerTriggerConfig } from "../schedule/schedule-core";

interface StoredConfig extends SchedulerTriggerConfig {
  /** The exact epoch-ms instant this alarm was armed for — the "real" fire time. */
  nextFire: number;
}

/**
 * Per-trigger scheduler Durable Object (docs/events-and-wait-v1.md §7/§9).
 *
 * Same pattern as PollTrigger: one DO per `trigger_scheduler` block
 * (addressed `idFromName(triggerKey)`), owning its schedule via its own alarm,
 * so arbitrary cron expressions and one-shot `fireAt` instants are honored —
 * no Cron-Trigger granularity cap.
 *
 * Loop: provision computes the first fire and arms the alarm at that exact
 * instant (stored as `nextFire`). On alarm it enqueues a `cron` InboundEvent
 * (waking the parked flow instance), then:
 *   - cron mode   → compute the following fire after that instant, re-arm.
 *   - fireAt mode → one-shot, deactivate the schedule (delete config + alarm).
 * A schedule that can never fire again (past fireAt, or an expression with no
 * future match) is left dormant until re-provisioned — never hammered.
 */
export class SchedulerTrigger extends DurableObject<Env> {
  private log = createLogger({ service: "engine" });

  async provision(cfg: SchedulerTriggerConfig): Promise<{ ok: boolean; reason?: string }> {
    this.log = this.log
      .withTrace(cfg.triggerKey)
      .child({ instanceId: cfg.instanceId, mode: cfg.mode, cron: cfg.cron ?? null, fireAt: cfg.fireAt ?? null });
    const next = nextScheduleFire(cfg, Date.now());
    if (next === null) {
      await this.ctx.storage.put("cfg", cfg);
      await this.ctx.storage.deleteAlarm();
      this.log.warn("schedule.dormant", cfg.mode === "fireAt" ? "fireAt is in the past" : "invalid or never-matching cron expression");
      return {
        ok: false,
        reason: cfg.mode === "fireAt" ? "fireAt is in the past" : "invalid or never-matching cron expression",
      };
    }
    await this.ctx.storage.put("cfg", { ...cfg, nextFire: next });
    await this.ctx.storage.setAlarm(next);
    this.log.info("schedule.provisioned", undefined, { nextFire: new Date(next).toISOString() });
    return { ok: true };
  }

  async dispose(): Promise<{ ok: true }> {
    const cfg = await this.ctx.storage.get<StoredConfig>("cfg");
    this.log.info("schedule.disposed", undefined, { trace: cfg?.triggerKey, instanceId: cfg?.instanceId });
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.delete("cfg");
    return { ok: true };
  }

  async alarm(): Promise<void> {
    const cfg = await this.ctx.storage.get<StoredConfig>("cfg");
    if (cfg) {
      this.log = this.log.withTrace(cfg.triggerKey).child({ instanceId: cfg.instanceId, mode: cfg.mode });
    }
    if (!cfg) return;
    const fireAt = cfg.nextFire;

    // A missed fire must not strand the schedule: if the queue write fails we
    // still advance to the next fire rather than losing the alarm chain.
    const eventId = crypto.randomUUID();
    try {
      await this.env.INBOUND_QUEUE.send({
        event_id: eventId,
        instance_id: cfg.instanceId,
        type: "cron",
        channel: "trigger",
        payload: {
          scheduleId: cfg.triggerKey,
          mode: cfg.mode,
          fireAt,
          cron: cfg.cron,
        },
        timestamp: new Date(fireAt).toISOString(),
      });
      this.log.info("schedule.fired", undefined, { eventId, fireAt: new Date(fireAt).toISOString() });
    } catch (err) {
      this.log.warn("schedule.queue.failed", "queue write failed, advancing anyway", { eventId, ...errorFields(err) });
    }

    if (cfg.mode === "fireAt") {
      await this.dispose();
      return;
    }

    const next = nextScheduleFire(cfg, fireAt);
    if (next === null) {
      this.log.warn("schedule.stopped", "cron has no future match");
      await this.ctx.storage.deleteAlarm();
      return;
    }
    await this.ctx.storage.put("cfg", { ...cfg, nextFire: next });
    await this.ctx.storage.setAlarm(next);
    this.log.debug("schedule.rearmed", undefined, { nextFire: new Date(next).toISOString() });
  }
}