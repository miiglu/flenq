import { DurableObject } from "cloudflare:workers";
import { createLogger, errorFields } from "@flenq/shared";
import { fireAlert } from "@flenq/observability";
import type { Env } from "../env";
import { engineJournalDb, journalFailure } from "../alerts";
import { instanceIsTerminal } from "../instance-status";
import { nextScheduleFire, type SchedulerTriggerConfig } from "../schedule/schedule-core";

interface StoredConfig extends SchedulerTriggerConfig {
  /** The exact epoch-ms instant this alarm was armed for — the "real" fire time. */
  nextFire: number;
  /**
   * "test" (canvas Run/Test) — the trigger fires once then destroys itself, so
   * an editor preview never leaves a recurring alarm behind. "deploy" — the
   * trigger keeps running (cron re-arms, fireAt one-shot) as published. No
   * user-facing toggle: canvas always runs once, deploy runs per the config.
   */
  instanceMode?: "test" | "deploy";
  /** Lifecycle gate: false while an instance is paused (no re-arm / no fire). */
  enabled?: boolean;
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

  async provision(cfg: SchedulerTriggerConfig & { instanceMode?: "test" | "deploy" }): Promise<{ ok: boolean; reason?: string }> {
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
    await this.ctx.storage.put("cfg", { ...cfg, nextFire: next, enabled: true, instanceMode: cfg.instanceMode ?? "deploy" });
    await this.ctx.storage.setAlarm(next);
    this.log.info("schedule.provisioned", undefined, { nextFire: new Date(next).toISOString(), instanceMode: cfg.instanceMode ?? "deploy" });
    return { ok: true };
  }

  /** Pause the schedule: drop the armed alarm but keep the config (re-armable). */
  async pause(): Promise<{ ok: true }> {
    const cfg = await this.ctx.storage.get<StoredConfig>("cfg");
    await this.ctx.storage.deleteAlarm();
    if (cfg) {
      await this.ctx.storage.put("cfg", { ...cfg, enabled: false });
    }
    this.log.info("schedule.paused", undefined, { trace: cfg?.triggerKey, instanceId: cfg?.instanceId });
    return { ok: true };
  }

  /** Start/resume the schedule: re-arm from the config, re-enabling firing. */
  async start(): Promise<{ ok: true; nextFireAt: number | null }> {
    const cfg = await this.ctx.storage.get<StoredConfig>("cfg");
    if (!cfg) {
      return { ok: true, nextFireAt: null };
    }
    const next = nextScheduleFire(cfg, Date.now());
    if (next === null) {
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.put("cfg", { ...cfg, enabled: true });
      this.log.info("schedule.start.dormant", "no future match, left dormant", { trace: cfg.triggerKey });
      return { ok: true, nextFireAt: null };
    }
    await this.ctx.storage.put("cfg", { ...cfg, enabled: true, nextFire: next });
    await this.ctx.storage.setAlarm(next);
    this.log.info("schedule.started", undefined, { trace: cfg.triggerKey, nextFire: new Date(next).toISOString() });
    return { ok: true, nextFireAt: next };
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
    // A paused schedule must not resume itself: clear the alarm and bail.
    if (cfg.enabled === false) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    const fireAt = cfg.nextFire;

    // A trigger that fires at a terminal instance is pure noise: every event it
    // enqueues is dropped by the consumer (in_finite_state). Self-dispose so it
    // stops re-arming forever instead of flooding the inbound queue.
    if (await instanceIsTerminal(this.env, cfg.instanceId)) {
      this.log.warn("schedule.terminal", "target instance terminal — disposing schedule", {
        trace: cfg.triggerKey,
        instanceId: cfg.instanceId,
      });
      await this.dispose();
      return;
    }

    // A missed fire must not strand the schedule: if the queue write fails we
    // still advance to the next fire rather than losing the alarm chain.
    const eventId = crypto.randomUUID();
    try {
      if (this.env.SIMULATE_CRON_FAILURE === "1") {
        throw new Error("simulated queue failure (fault-injection demo SIMULATE_CRON_FAILURE=1)");
      }
      await this.env.TRIGGER_QUEUE.send({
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
      const error = err instanceof Error ? err.message : String(err);
      this.log.warn("schedule.queue.failed", "queue write failed, advancing anyway", { eventId, ...errorFields(err) });
      // Platform alert + journal (was log-only): a cron that cannot enqueue is
      // a missed schedule the owner should see. docs/observability-v1.md.
      await journalFailure(engineJournalDb(this.env), {
        instanceId: cfg.instanceId,
        nodeId: "cron.queue.failed",
        error,
        extra: { eventId, fireAt: new Date(fireAt).toISOString(), cron: cfg.cron ?? null, mode: cfg.mode },
      });
      fireAlert(this.env, {
        kind: "cron",
        source: "engine",
        error: `schedule queue write failed: ${error}`,
        instanceId: cfg.instanceId,
        agentId: cfg.agentId,
        ownerId: cfg.ownerId,
      });
    }

    if (cfg.mode === "fireAt") {
      await this.dispose();
      return;
    }

    // Canvas/test runs fire once and destroy themselves — an editor preview
    // must never leave a recurring alarm behind (no re-arm).
    if (cfg.instanceMode === "test") {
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