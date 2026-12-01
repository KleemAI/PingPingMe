/**
 * Date math for repeating scheduled messages ("every Mon, Wed at 9:00"). Pure functions, no Nest / database:
 * the repeat follows the author's wall clock in their time zone, so 9:00 stays 9:00 across daylight-saving changes.
 */

/** this app is India-first: a missing or unknown zone means India */
export const DEFAULT_TZ = "Asia/Kolkata";
const DAY_MS = 86_400_000;

/** a real IANA time zone the runtime knows? */
export function validTz(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz || tz.length > 64) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}

// one formatter per zone: building them is slow, and the worker asks often
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    formatters.set(tz, f);
  }
  return f;
}

/** the wall clock in `tz` at instant t, as if that wall clock were UTC (so Date.UTC arithmetic works on it) */
function wallAsUtc(t: number, tz: string): number {
  const p: Record<string, number> = {};
  for (const { type, value } of formatter(tz).formatToParts(new Date(t))) if (type !== "literal") p[type] = Number(value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) + (((t % 1000) + 1000) % 1000);
}

/** how far `tz` is ahead of UTC at instant t (ms) */
const offsetAt = (t: number, tz: string) => wallAsUtc(t, tz) - t;

/**
 * The instant a wall-clock time in `tz` happens. The offset is checked again at the result, because the guess may land
 * on the other side of a daylight-saving change. A time skipped by the change (02:30 on a spring-forward night) comes out
 * an hour later (03:30), like a phone alarm: of the two readings, the later one is the one past the gap.
 */
function wallToInstant(wall: number, tz: string): number {
  const a = wall - offsetAt(wall, tz);
  const b = wall - offsetAt(a, tz);
  if (wallAsUtc(b, tz) === wall) return b;
  if (wallAsUtc(a, tz) === wall) return a;
  return Math.max(a, b); // in the gap: neither reads back as `wall`
}

/** the time of day (ms after local midnight in tz) of instant t — what a repeat keeps, set when it is scheduled */
export function timeOfDayIn(t: number, tz: string): number {
  const wall = wallAsUtc(t, validTz(tz) ? tz : DEFAULT_TZ);
  return ((wall % DAY_MS) + DAY_MS) % DAY_MS;
}

/**
 * The next send of a repeating message: at `timeOfDay` (the picked time, ms after local midnight; left out = the time
 * of prevSendAt), on the first day whose weekday (0 = Sun … 6 = Sat, in tz) is in `days`, strictly after both
 * prevSendAt and `after` (usually now). Days missed while the server was down are skipped, never sent in a burst.
 * The picked time is kept apart from prevSendAt so a send moved by a daylight-saving gap (02:30 → 03:30) doesn't drag
 * every later one with it.
 */
export function nextOccurrence(prevSendAt: number, days: number[], tz: string, after: number, timeOfDay?: number | null): number {
  const zone = validTz(tz) ? tz : DEFAULT_TZ;
  const want = new Set(days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6));
  if (!want.size) for (let d = 0; d < 7; d++) want.add(d); // nothing valid: every day rather than never
  const tod = timeOfDay != null && Number.isFinite(timeOfDay) && timeOfDay >= 0 && timeOfDay < DAY_MS ? timeOfDay : timeOfDayIn(prevSendAt, zone);
  const floor = Math.max(prevSendAt, after);
  // start the day before the floor (in tz) and walk forward: at most 8 days to find a wanted weekday after it
  const startDay = Math.floor(wallAsUtc(floor, zone) / DAY_MS) - 1;
  for (let i = 0; i < 10; i++) {
    const dayStart = (startDay + i) * DAY_MS;
    if (!want.has(new Date(dayStart).getUTCDay())) continue;
    const t = wallToInstant(dayStart + tod, zone);
    if (t > floor) return t;
  }
  return floor + DAY_MS; // unreachable with at least one wanted weekday
}
