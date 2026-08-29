/**
 * Pure cron scheduling logic — the deployment-free core behind the Scheduler
 * connector's Durable Object. Given a 5-field cron expression and a reference
 * time, compute the next fire timestamp. No Cloudflare dependency, so it's
 * unit-testable standalone and the DO just hosts it.
 *
 * Supported field syntax (standard cron). Note: written to avoid the literal
 * '*' + '/' sequence so the doc comment does not self-terminate.
 *   asterisk        every value        e.g. `*`
 *   a               single value       e.g. `5`
 *   a,b             list               e.g. `1,15`
 *   a-b             range              e.g. `9-17`
 *   star-slash N    step               e.g. `*`/15
 *   a-b/N           range step         e.g. `0-59/2`
 *
 * Fields: minute(0-59) hour(0-23) dayOfMonth(1-31) month(1-12) dayOfWeek(0-6, Sun=0)
 */

/** Parsed cron with per-field allowed values. */
export interface Cron {
  minute: Set<number>;
  hour: Set<number>;
  dayOfMonth: Set<number>;
  month: Set<number>;
  dayOfWeek: Set<number>;
  /** Original expression, for diagnostics/persistence. */
  raw: string;
}

const FIELD_LIMITS: Array<[number, number]> = [
  [0, 59], // minute
  [0, 23], // hour
  [1, 31], // dayOfMonth
  [1, 12], // month
  [0, 6], // dayOfWeek
];

/** Parse a 5-field cron expression. Throws on invalid input. */
export function parseCron(expr: string): Cron {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) {
    throw new Error(`Cron expression must have 5 fields, got ${parts.length}: "${expr}"`);
  }
  const sets = parts.map((part, i) => parseField(part, FIELD_LIMITS[i]!, expr));
  return {
    minute: sets[0]!,
    hour: sets[1]!,
    dayOfMonth: sets[2]!,
    month: sets[3]!,
    dayOfWeek: sets[4]!,
    raw: expr.trim(),
  };
}

function parseField(part: string, [min, max]: [number, number], expr: string): Set<number> {
  const out = new Set<number>();
  const tokens = part.split(",");
  if (tokens.length === 0) throw new Error(`Empty cron field in "${expr}"`);
  for (const token of tokens) {
    const stepMatch = /^(\*|\d+(-\d+)?)(?:\/(\d+))?$/.exec(token);
    if (!stepMatch) throw new Error(`Unsupported cron field token "${token}" in "${expr}"`);
    const rangePart = stepMatch[1]!;
    const step = stepMatch[3] ? Number(stepMatch[3]) : 1;
    if (step < 1) throw new Error(`Invalid step in "${expr}"`);

    let lo: number;
    let hi: number;
    if (rangePart === "*") {
      lo = min;
      hi = max;
    } else if (rangePart.includes("-")) {
      const [a, b] = rangePart.split("-").map(Number);
      if (a < min || b > max || a > b) throw new Error(`Range out of bounds in "${expr}"`);
      lo = a;
      hi = b;
    } else {
      const v = Number(rangePart);
      if (v < min || v > max) throw new Error(`Value out of bounds in "${expr}"`);
      lo = hi = v;
    }
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out;
}

/** Timezone-aware "current wall-clock fields" for a given instant. */
function wallClock(ts: number, timezone?: string): { minute: number; hour: number; day: number; month: number; weekday: number; year: number } {
  if (!timezone || timezone === "UTC") {
    const d = new Date(ts);
    return { minute: d.getUTCMinutes(), hour: d.getUTCHours(), day: d.getUTCDate(), month: d.getUTCMonth() + 1, weekday: d.getUTCDay(), year: d.getUTCFullYear() };
  }
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    minute: "numeric",
    hour: "numeric",
    day: "numeric",
    month: "numeric",
    year: "numeric",
    weekday: "short",
  });
  const parts = fmt.formatToParts(new Date(ts));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const weekdayName = parts.find((p) => p.type === "weekday")?.value ?? "";
  const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return {
    minute: get("minute"),
    hour: get("hour") % 24,
    day: get("day"),
    month: get("month"),
    weekday: WEEK.indexOf(weekdayName.slice(0, 3)),
    year: get("year"),
  };
}

const MINUTE = 60_000;
const HOUR = 3_600_000;

/** Max months of lookahead to bound the scan (covers day-31 schedules near month end). */
const MAX_LOOKAHEAD_MONTHS = 14;

/** Number of days in a month, accounting for leap years (UTC-based approximation). */
function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** True if `atMs` is an exact fire instant for the cron. */
export function isDue(expr: string, atMs: number, timezone?: string): boolean {
  const cron = parseCron(expr);
  const w = wallClock(atMs, timezone);
  return (
    cron.minute.has(w.minute) &&
    cron.hour.has(w.hour) &&
    cron.month.has(w.month) &&
    dayMatches(cron, w.day, w.weekday)
  );
}

/**
 * Standard-cron day matching: when only one of day-of-month / day-of-week is
 * restricted, the unrestricted field does NOT force a match — only the
 * restricted one governs. When both are unrestricted, every day matches. When
 * both are restricted, either matching (OR) fires.
 */
function dayMatches(cron: Cron, day: number, weekday: number): boolean {
  const domRestricted = cron.dayOfMonth.size < 31;
  const dowRestricted = cron.dayOfWeek.size < 7;
  const domOk = cron.dayOfMonth.has(day);
  const dowOk = cron.dayOfWeek.has(weekday);

  if (!domRestricted && !dowRestricted) return true;
  if (domRestricted && dowRestricted) return domOk || dowOk;
  return domRestricted ? domOk : dowOk;
}

/**
 * Compute the next instant at or strictly after `fromMs` (epoch ms) at which the
 * cron fires, in the given timezone (default UTC). Returns `null` when no fire
 * occurs within the lookahead window.
 *
 * Algorithm: walk candidate days forward; for each matching day scan only the
 * allowed (hour, minute) pairs and return the earliest instant >= fromMs. This
 * avoids per-minute scanning (fast even with a named timezone).
 */
export function cronNextFire(expr: string, fromMs: number, timezone?: string): number | null {
  const cron = parseCron(expr);
  const start = Math.floor(fromMs / MINUTE) * MINUTE + MINUTE; // top of next minute

  const hourVals = [...cron.hour].sort((a, b) => a - b);
  const minuteVals = [...cron.minute].sort((a, b) => a - b);
  const startWall = wallClock(start, timezone);

  const cursor: Cursor = { y: startWall.year, m: startWall.month };
  let firstDay = startWall.day;

  for (let mOff = 0; mOff <= MAX_LOOKAHEAD_MONTHS; mOff++) {
    if (cron.month.has(cursor.m)) {
      const dim = daysInMonth(cursor.y, cursor.m);
      for (let d = firstDay; d <= dim; d++) {
        const dayStart = dayStartMs(cursor.y, cursor.m, d, timezone);
        const weekday = wallClock(dayStart, timezone).weekday;
        const isStartDay = d === startWall.day && cursor.y === startWall.year && cursor.m === startWall.month;
        if (!dayMatches(cron, d, weekday)) continue;
        for (const h of hourVals) {
          for (const mi of minuteVals) {
            if (isStartDay && (h < startWall.hour || (h === startWall.hour && mi < startWall.minute))) continue;
            const ts = instantFor(cursor.y, cursor.m, d, h, mi, timezone);
            if (ts >= start) return ts;
          }
        }
      }
    }
    advanceMonth(cursor);
    firstDay = 1;
  }
  return null;
}

interface Cursor {
  y: number;
  m: number;
}

function advanceMonth(c: Cursor): void {
  c.m += 1;
  if (c.m > 12) {
    c.m = 1;
    c.y += 1;
  }
}

/** Build an epoch-ms instant for a wall-clock date/time in the given timezone. */
function instantFor(y: number, m: number, d: number, h: number, mi: number, timezone?: string): number {
  if (!timezone || timezone === "UTC") {
    return Date.UTC(y, m - 1, d, h, mi);
  }
  // Compute the UTC instant that formats back to the wall-clock values in the
  // timezone by scanning a small window (handles DST correctly).
  return wallToInstant(y, m, d, h, mi, timezone);
}

/** Convert wall-clock fields to epoch ms for a named timezone by binary search. */
function wallToInstant(y: number, m: number, d: number, h: number, mi: number, timezone: string): number {
  const target: Array<[string, number]> = [
    ["year", y],
    ["month", m],
    ["day", d],
    ["hour", h],
    ["minute", mi],
  ];
  // Coarse guess: treat the wall time as UTC.
  let guess = Date.UTC(y, m - 1, d, h, mi);
  for (let i = 0; i < 6; i++) {
    const w = wallClock(guess, timezone);
    const ok = target.every(([t, v]) => w[t as keyof ReturnType<typeof wallClock>] === v);
    if (ok) return guess;
    // Adjust by the difference between target wall fields and current.
    const diffMinutes =
      (h - w.hour) * 60 + (mi - w.minute) + (d - w.day) * 1440 + (m - w.month) * 31 * 1440 + (y - w.year) * 366 * 1440;
    guess += diffMinutes * MINUTE;
    if (diffMinutes === 0) break;
  }
  return guess;
}

function dayStartMs(y: number, m: number, d: number, timezone?: string): number {
  if (!timezone || timezone === "UTC") return Date.UTC(y, m - 1, d);
  // For named timezones, find midnight by scanning back from a coarse guess.
  return wallToInstant(y, m, d, 0, 0, timezone);
}

export { MINUTE, HOUR };
