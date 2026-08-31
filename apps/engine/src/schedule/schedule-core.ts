import { scheduleNextFire } from "@flenq/engine";

/**
 * Schedule-trigger config + the one pure rule the SchedulerTrigger DO needs:
 * "given the config, what is the next fire instant after `now`?".
 *
 * `scheduleNextFire` (packages/engine/executors/cron.ts) is the deployment-free
 * core; this wrapper trims it to the fields the `trigger_scheduler` block
 * configures and is what single-scheduler-DO tests exercise.
 */
export interface SchedulerTriggerConfig {
  /** Key addressing the SchedulerTrigger DO (uniquely identifies the trigger). */
  triggerKey: string;
  instanceId: string;
  agentId?: string;
  ownerId?: string;
  /** "cron" (recurring) | "fireAt" (one-shot at an exact epoch-ms instant). */
  mode: "cron" | "fireAt";
  /** 5-field cron expression — required when mode === "cron". */
  cron?: string;
  /** IANA timezone used for cron field matching (default UTC). */
  timezone?: string;
  /** Absolute fire instant (epoch ms) — required when mode === "fireAt". */
  fireAt?: number;
}

/**
 * Next fire instant strictly after `now`, or `null` when the schedule never
 * fires again (fireAt in the past, or a cron with no match in the lookahead).
 */
export function nextScheduleFire(cfg: SchedulerTriggerConfig, now: number): number | null {
  return scheduleNextFire(
    { mode: cfg.mode, cron: cfg.cron, timezone: cfg.timezone, fireAt: cfg.fireAt },
    now,
  );
}