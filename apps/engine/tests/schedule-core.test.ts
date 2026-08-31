import { describe, it, expect } from "vitest";
import { nextScheduleFire, type SchedulerTriggerConfig } from "../src/schedule/schedule-core";

const U = 1_700_000_000_000; // a fixed "now" in epoch ms

function cfg(over: Partial<SchedulerTriggerConfig>): SchedulerTriggerConfig {
  return { triggerKey: "inst-1:s", instanceId: "inst-1", mode: "cron", cron: "0 9 * * *", ...over };
}

describe("nextScheduleFire (scheduler DO core)", () => {
  it("cron → next fire strictly after now (UTC)", () => {
    const next = nextScheduleFire(cfg({ cron: "0 9 * * *", timezone: "UTC" }), U);
    expect(next).not.toBeNull();
    expect(next!).toBeGreaterThan(U);
    const d = new Date(next!);
    expect(d.getUTCHours()).toBe(9);
    expect(d.getUTCMinutes()).toBe(0);
  });

  it("fireAt → the exact instant when in the future", () => {
    const next = nextScheduleFire(cfg({ mode: "fireAt", fireAt: U + 60_000 }), U);
    expect(next).toBe(U + 60_000);
  });

  it("fireAt in the past → null (one-shot already elapsed)", () => {
    expect(nextScheduleFire(cfg({ mode: "fireAt", fireAt: U - 60_000 }), U)).toBeNull();
  });

  it("cron with no match (parity without adopted year/lookahead) → null", () => {
    // "0 9 31 2 *" = 9:09 on Feb 31 — never a real date.
    expect(nextScheduleFire(cfg({ cron: "0 9 31 2 *" }), U)).toBeNull();
  });

  it("fires at the next occurrence even when the reference time matches a field", () => {
    // from just after 09:00 on the same day → next is tomorrow 09:00, not now.
    const now = new Date(Date.UTC(2023, 0, 15, 9, 0, 30)).getTime();
    const next = nextScheduleFire(cfg({ cron: "0 9 * * *", timezone: "UTC" }), now);
    const d = new Date(next!);
    expect(d.getUTCDate()).toBe(16); // tomorrow
    expect(d.getUTCHours()).toBe(9);
  });
});