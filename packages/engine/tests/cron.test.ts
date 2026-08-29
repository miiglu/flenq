import { describe, it, expect } from "vitest";
import { parseCron, cronNextFire, isDue } from "../src/executors/cron";
import { scheduleNextFire, type SchedulerAdapter } from "../src/executors/scheduler";

const MINUTE = 60_000;

function utc(iso: string): number {
  return new Date(iso).getTime();
}

describe("parseCron", () => {
  it("parses a full-wildcard expression", () => {
    const c = parseCron("* * * * *");
    expect(c.minute.size).toBe(60);
    expect(c.hour.size).toBe(24);
    expect(c.dayOfMonth.size).toBe(31);
    expect(c.month.size).toBe(12);
    expect(c.dayOfWeek.size).toBe(7);
  });

  it("parses single values, lists, ranges and steps", () => {
    const c = parseCron("0,30 9-17 * * 1-5");
    expect(c.minute.has(0)).toBe(true);
    expect(c.minute.has(30)).toBe(true);
    expect(c.minute.size).toBe(2);
    expect(c.hour.size).toBe(9); // 9..17
    expect(c.hour.has(12)).toBe(true);
    expect(c.dayOfWeek.size).toBe(5);
  });

  it("parses step syntax", () => {
    const c = parseCron("*/15 * * * *");
    expect(c.minute.size).toBe(4); // 0,15,30,45
    expect(c.minute.has(0)).toBe(true);
    expect(c.minute.has(15)).toBe(true);
  });

  it("rejects a wrong number of fields", () => {
    expect(() => parseCron("0 9 * *")).toThrow(/5 fields/);
  });

  it("rejects out-of-range values", () => {
    expect(() => parseCron("60 * * * *")).toThrow(/out of bounds/);
    expect(() => parseCron("0 24 * * *")).toThrow(/out of bounds/);
  });

  it("rejects malformed tokens", () => {
    expect(() => parseCron("0 9 * * foo")).toThrow(/Unsupported/);
  });
});

describe("cronNextFire", () => {
  it("returns the next minute for an every-minute cron", () => {
    const from = utc("2026-08-28T10:00:00Z");
    const next = cronNextFire("* * * * *", from)!;
    expect(next).toBe(from + MINUTE);
  });

  it("returns the next daily firing at a fixed time", () => {
    const from = utc("2026-08-28T10:00:00Z");
    const next = cronNextFire("0 9 * * *", from)!;
    expect(new Date(next).toISOString()).toBe("2026-08-29T09:00:00.000Z");
  });

  it("fires later the same day if the time hasn't passed yet", () => {
    const from = utc("2026-08-28T08:00:00Z");
    const next = cronNextFire("0 9 * * *", from)!;
    expect(new Date(next).toISOString()).toBe("2026-08-28T09:00:00.000Z");
  });

  it("honours a step expression in minutes", () => {
    const from = utc("2026-08-28T10:07:00Z");
    const next = cronNextFire("*/15 * * * *", from)!;
    expect(new Date(next).toISOString()).toBe("2026-08-28T10:15:00.000Z");
  });

  it("respects day-of-week (Mon-Fri)", () => {
    // 2026-08-28 is a Friday.
    const from = utc("2026-08-28T10:00:00Z");
    const next = cronNextFire("0 9 * * 1-5", from)!;
    expect(new Date(next).getUTCDay()).toBe(1); // next Monday
    expect(new Date(next).getUTCDate()).toBe(31);
  });

  it("respects day-of-month", () => {
    const from = utc("2026-08-28T10:00:00Z");
    const next = cronNextFire("0 9 1 * *", from)!;
    expect(new Date(next).toISOString()).toBe("2026-09-01T09:00:00.000Z");
  });

  it("honours a timezone offset", () => {
    // 09:00 America/New_York during EDT (UTC-4) => 13:00 UTC. From is 10:00Z
    // (= 06:00 EDT), so 09:00 EDT still fires the same calendar day.
    const from = utc("2026-08-28T10:00:00Z");
    const next = cronNextFire("0 9 * * *", from, "America/New_York")!;
    expect(new Date(next).toISOString()).toBe("2026-08-28T13:00:00.000Z");
  });

  it("is strict: next is strictly after fromMs", () => {
    const from = utc("2026-08-28T09:00:00Z");
    const next = cronNextFire("0 9 * * *", from)!;
    expect(next).toBeGreaterThan(from);
  });

  it("returns null out of the lookahead for a never-matching schedule", () => {
    // 30 Feb never exists.
    const next = cronNextFire("0 0 30 2 *", utc("2026-01-01T00:00:00Z"));
    expect(next).toBeNull();
  });
});

describe("isDue", () => {
  it("is true at the matching instant", () => {
    expect(isDue("0 9 * * *", utc("2026-08-28T09:00:00Z"))).toBe(true);
  });
  it("is false at a non-matching instant", () => {
    expect(isDue("0 9 * * *", utc("2026-08-28T10:00:00Z"))).toBe(false);
  });
});

describe("scheduleNextFire", () => {
  it("computes next fire from a schedule, null on invalid cron", () => {
    expect(scheduleNextFire({ mode: "cron", cron: "0 9 * * *" }, utc("2026-08-28T10:00:00Z"))).toBe(utc("2026-08-29T09:00:00Z"));
    expect(scheduleNextFire({ mode: "cron", cron: "not cron" }, utc("2026-08-28T10:00:00Z"))).toBeNull();
  });

  it("one-shot fireAt triggers once at the exact time", () => {
    const t = utc("2026-09-01T14:30:00Z");
    expect(scheduleNextFire({ mode: "fireAt", fireAt: t }, utc("2026-08-28T00:00:00Z"))).toBe(t);
    // already passed -> never fires again
    expect(scheduleNextFire({ mode: "fireAt", fireAt: t }, utc("2026-09-02T00:00:00Z"))).toBeNull();
  });

  it("one-shot without fireAt is null", () => {
    expect(scheduleNextFire({ mode: "fireAt" }, utc("2026-08-28T00:00:00Z"))).toBeNull();
  });
});

// The SchedulerAdapter boundary shape: an implementation need only provide
// set/remove/getDue/nextFire. Assert the shape compiles/behaves as a contract.
describe("SchedulerAdapter contract", () => {
  it("drives getDue over a minimal in-memory implementation", async () => {
    const now = utc("2026-08-28T09:00:00Z");
    const adapter: SchedulerAdapter = {
      async set(schedule) {
        const next = scheduleNextFire(schedule, now);
        return { nextFireAt: next };
      },
      async remove() {
        return { ok: true as const };
      },
      async getDue() {
        return [{ schedule: { instanceId: "inst-1", scheduleId: "s1", mode: "cron" as const, cron: "0 * * * *" }, fireAt: now }];
      },
      nextFire(schedule, fromMs = now) {
        return scheduleNextFire(schedule, fromMs);
      },
    };

    expect((await adapter.getDue(now)).length).toBe(1);
    expect((await adapter.set({ instanceId: "i", scheduleId: "s", mode: "cron", cron: "0 9 * * *" })).nextFireAt).toBe(utc("2026-08-29T09:00:00Z"));
    expect(adapter.nextFire({ mode: "cron", cron: "0 9 * * *" })).toBe(utc("2026-08-29T09:00:00Z"));
    expect(adapter.nextFire({ mode: "fireAt", fireAt: utc("2026-09-08T08:00:00Z") })).toBe(utc("2026-09-08T08:00:00Z"));
  });
});
