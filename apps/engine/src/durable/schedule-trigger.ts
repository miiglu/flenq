import { DurableObject } from "cloudflare:workers";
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
  async provision(cfg: SchedulerTriggerConfig): Promise<{ ok: boolean; reason?: string }> {
    const next = nextScheduleFire(cfg, Date.now());
    if (next === null) {
      await this.ctx.storage.put("cfg", cfg);
      await this.ctx.storage.deleteAlarm();
      return {
        ok: false,
        reason: cfg.mode === "fireAt" ? "fireAt is in the past" : "invalid or never-matching cron expression",
      };
    }
    await this.ctx.storage.put("cfg", { ...cfg, nextFire: next });
    await this.ctx.storage.setAlarm(next);
    return { ok: true };
  }

  async dispose(): Promise<{ ok: true }> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.delete("cfg");
    return { ok: true };
  }

  async alarm(): Promise<void> {
    const cfg = await this.ctx.storage.get<StoredConfig>("cfg");
    if (!cfg) return;
    const fireAt = cfg.nextFire;

    // A missed fire must not strand the schedule: if the queue write fails we
    // still advance to the next fire rather than losing the alarm chain.
    try {
      await this.env.INBOUND_QUEUE.send({
        event_id: crypto.randomUUID(),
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
    } catch (err) {
      console.error(`[SchedulerTrigger ${cfg.triggerKey}] queue write failed: ${err}`);
    }

    if (cfg.mode === "fireAt") {
      await this.dispose();
      return;
    }

    const next = nextScheduleFire(cfg, fireAt);
    if (next === null) {
      console.error(`[SchedulerTrigger ${cfg.triggerKey}] cron has no future match — stopping`);
      await this.ctx.storage.deleteAlarm();
      return;
    }
    await this.ctx.storage.put("cfg", { ...cfg, nextFire: next });
    await this.ctx.storage.setAlarm(next);
  }
}