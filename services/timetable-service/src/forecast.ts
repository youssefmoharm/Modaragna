/**
 * Room utilisation and room-level attendance forecasts. Statistics on stored history, not a model
 * with hidden weights: every figure can be traced back to the classes and bookings it came from.
 *
 * Forecast for one class: the mean headcount of the same weekly class over its last 4 held meetings
 * (the same-slot seasonal method the shared-area forecasts already use), never above enrolment.
 * With fewer than 2 meetings on record it falls back to the number enrolled, and says so.
 * A one-off booking is expected to bring the number of people its request stated.
 */
export const TEACHING_DAYS = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu'] as const;
/** The teaching day used as the denominator of time utilisation: 08:00 to 20:00 campus time. */
export const TEACHING_OPEN_MIN = 8 * 60;
export const TEACHING_CLOSE_MIN = 20 * 60;
export const HISTORY_MEETINGS = 4;
export const MIN_HISTORY = 2;
/** Expected people at or above this share of seats is flagged as tight. */
export const TIGHT_RATIO = 0.9;
/** Rooms booked for less than this share of the teaching day are flagged as underused. */
export const UNDERUSED_RATIO = 0.3;

export type Basis = 'history' | 'enrolment' | 'request';
export type Expected = { expected: number; basis: Basis; samples: number; low: number; high: number };

/** headcounts: most recent first. */
export function expectedAttendance(headcounts: number[], enrolled: number | null): Expected {
  const recent = headcounts.slice(0, HISTORY_MEETINGS);
  if (recent.length >= MIN_HISTORY) {
    const mean = recent.reduce((a, b) => a + b, 0) / recent.length;
    const cap = enrolled ?? Number.POSITIVE_INFINITY;
    return {
      expected: Math.min(Math.round(mean), cap),
      basis: 'history',
      samples: recent.length,
      low: Math.min(...recent),
      high: Math.min(Math.max(...recent), cap),
    };
  }
  const n = enrolled ?? 0;
  return { expected: n, basis: 'enrolment', samples: recent.length, low: n, high: n };
}

export type Verdict = 'over' | 'tight' | 'ok';
export function verdict(expected: number, capacity: number): Verdict {
  if (expected > capacity) return 'over';
  if (capacity > 0 && expected / capacity >= TIGHT_RATIO) return 'tight';
  return 'ok';
}

/** Minutes of teaching day between two dates inclusive (Fridays excluded). */
export function openMinutes(from: string, to: string): number {
  let n = 0;
  for (const d of datesBetween(from, to)) if (TEACHING_DAYS.includes(weekdayOf(d) as (typeof TEACHING_DAYS)[number])) n++;
  return n * (TEACHING_CLOSE_MIN - TEACHING_OPEN_MIN);
}

/** The overlap of a class with the teaching day, in minutes. */
export function teachingOverlap(startMin: number, endMin: number): number {
  return Math.max(0, Math.min(endMin, TEACHING_CLOSE_MIN) - Math.max(startMin, TEACHING_OPEN_MIN));
}

/**
 * Hold-out check of the method: for every class with enough history, forecast its latest meeting
 * from the meetings before it, and compare with what happened. Mean absolute error in people.
 */
export function backtest(histories: number[][]): { mae: number | null; classes: number } {
  const errors: number[] = [];
  for (const h of histories) {
    if (h.length < MIN_HISTORY + 1) continue;
    const [actual, ...before] = h;
    errors.push(Math.abs(expectedAttendance(before, null).expected - actual!));
  }
  return { mae: errors.length ? Math.round((errors.reduce((a, b) => a + b, 0) / errors.length) * 10) / 10 : null, classes: errors.length };
}

const JS_DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export const weekdayOf = (date: string) => JS_DAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]!;
export function addDays(date: string, n: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}
