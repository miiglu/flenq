/**
 * Scheduler boundary — the "cron/scheduler" trigger connector (spec §5.4).
 *
 * Schedulers are their own connector domain: the first-party implementation is
 * a Durable Object (in apps/connectors) that keeps per-agent schedule state and
 * self-wakes via alarms, but the boundary here is generic so a future
 * third-party scheduler (e.g. cron-job.org webhooks, Zapier) is just another
 * `SchedulerAdapter` — no engine rewrite.
 *
 * The pure cron math (`cronNextFire`, `isDue` in ./cron) is deployment-free and
 * unit-testable; the adapter is the plumbing that maps a schedule to real
 * "due" events the engine consumes via its inbound queue.
 */
import { cronNextFire } from "./cron";

/**
 * Schedule mode:
 *   - "cron"   recurring — `cron` expr + optional `timezone`; fires at each match.
 *   - "fireAt" one-shot — `fireAt` absolute epoch-ms; fires once at that exact
 *             time, then the DO deactivates it (no re-arm).
 */
export type ScheduleMode = "cron" | "fireAt";

/** A schedule the connector should fire. Persisted (D1/KV) by the DO. */
export interface Schedule {
  /** Usually the agent instance id; the engine resumes this Workflow on fire. */
  instanceId: string;
  scheduleId: string;
  mode: ScheduleMode;
  /** 5-field cron expression, e.g. "0 9 * * *" — required when mode === "cron". */
  cron?: string;
  timezone?: string;
  /** Absolute fire timestamp (epoch ms) — required when mode === "fireAt". */
  fireAt?: number;
  /** Arbitrary payload merged into the cron InboundEvent. */
  payload?: Record<string, unknown>;
  /** Next due timestamp (epoch ms) once scheduled. */
  nextFireAt?: number;
  enabled?: boolean;
}

/** A due event to hand to the engine's inbound queue. */
export interface DueEvent {
  schedule: Schedule;
  /** The fire timestamp that triggered this event (epoch ms). */
  fireAt: number;
}

function nextFireOf(schedule: Pick<Schedule, "mode" | "cron" | "fireAt" | "timezone">, fromMs: number): number | null {
  if (schedule.mode === "fireAt") {
    if (schedule.fireAt === undefined) return null;
    // One-shot: fire when its absolute time is strictly after `fromMs`. After
    // that instant the DO removes the schedule (it never re-fires here).
    return schedule.fireAt > fromMs ? schedule.fireAt : null;
  }
  // cron mode
  const cron = schedule.cron;
  if (!cron) return null;
  try {
    return cronNextFire(cron, fromMs, schedule.timezone);
  } catch {
    return null;
  }
}

/** Scheduler boundary implemented by the Scheduler DO (and future connectors). */
export interface SchedulerAdapter {
  /** Register or update a schedule and return the next fire time. */
  set(schedule: Omit<Schedule, "nextFireAt">, now?: number): Promise<{ nextFireAt: number | null }>;
  /** Remove a schedule. */
  remove(instanceId: string, scheduleId: string): Promise<{ ok: true }>;
  /** List all schedules due at or before `now`. */
  getDue(now?: number): Promise<DueEvent[]>;
  /** Compute the next fire for a single schedule (pure; handy before persisting). */
  nextFire(schedule: Pick<Schedule, "mode" | "cron" | "fireAt" | "timezone">, fromMs?: number): number | null;
}

/** Compute next fire for a schedule using the pure engine (cron) or fixed time (one-shot). */
export function scheduleNextFire(
  schedule: Pick<Schedule, "mode" | "cron" | "fireAt" | "timezone">,
  fromMs: number = Date.now(),
): number | null {
  return nextFireOf(schedule, fromMs);
}
