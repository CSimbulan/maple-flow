// Calendar math for boards that start a new week on a set day (see server/db/weekly.ts).
// A week starts at 12:00 AM on its start day in the time zone of whoever turned the refresh on.
// Days are "YYYY-MM-DD" calendar days in that time zone; moments are Dates.

export const DAY_MS = 24 * 60 * 60 * 1000;

/** How long a past week stays out before it's archived. */
export const ARCHIVE_AFTER_DAYS = 30;

/** Start days to choose from, Monday first. Values are JavaScript's getDay() numbers. */
export const WEEKDAYS = [
  { value: 1, label: "Monday" },
  { value: 2, label: "Tuesday" },
  { value: 3, label: "Wednesday" },
  { value: 4, label: "Thursday" },
  { value: 5, label: "Friday" },
  { value: 6, label: "Saturday" },
  { value: 0, label: "Sunday" },
] as const;

export const DEFAULT_WEEKDAY = 1;

/** Whether `timeZone` is an IANA time zone this runtime knows ("America/Toronto"). */
export function isTimeZone(timeZone: string): boolean {
  if (!timeZone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The wall-clock reading of `date` in `timeZone`. */
function wallClock(date: Date, timeZone: string) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(timeZone, f);
  }
  const parts = f.formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
    second: get("second"),
  };
}

/** How far `timeZone`'s clock is ahead of UTC at `date`, in ms. */
function offsetAt(date: Date, timeZone: string): number {
  const w = wallClock(date, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

const pad = (n: number) => String(n).padStart(2, "0");

const dayOf = (utc: Date) =>
  `${utc.getUTCFullYear()}-${pad(utc.getUTCMonth() + 1)}-${pad(utc.getUTCDate())}`;

/** "YYYY-MM-DD" as midnight UTC, for calendar arithmetic. */
function utcMidnight(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** The calendar day `date` falls on in `timeZone`. */
export function calendarDay(date: Date, timeZone: string): string {
  const w = wallClock(date, timeZone);
  return `${w.year}-${pad(w.month)}-${pad(w.day)}`;
}

/** The calendar day `days` after `day`. */
export function addDays(day: string, days: number): string {
  return dayOf(new Date(utcMidnight(day).getTime() + days * DAY_MS));
}

/** The moment `day` begins (12:00 AM) in `timeZone`, allowing for daylight saving changes. */
export function startOfDay(day: string, timeZone: string): Date {
  const guess = utcMidnight(day).getTime();
  // Correct twice: the offset at the first guess can differ from the offset at the answer when a
  // daylight saving change falls between them.
  let t = guess - offsetAt(new Date(guess), timeZone);
  t = guess - offsetAt(new Date(t), timeZone);
  return new Date(t);
}

/** The start day of the week `now` falls in, for weeks starting on `weekday` (0 = Sunday). */
export function weekOf(now: Date, weekday: number, timeZone: string): string {
  const today = calendarDay(now, timeZone);
  const dow = utcMidnight(today).getUTCDay();
  return addDays(today, -((dow - weekday + 7) % 7));
}

/** When the week after the one starting on `day` begins. */
export function weekAfter(day: string, timeZone: string): { day: string; startsAt: Date } {
  const next = addDays(day, 7);
  return { day: next, startsAt: startOfDay(next, timeZone) };
}

/** When the next week after `now` begins, for weeks starting on `weekday`. */
export function nextWeekStart(now: Date, weekday: number, timeZone: string) {
  return weekAfter(weekOf(now, weekday, timeZone), timeZone);
}

/**
 * A week's dates for people, in their locale: "Dec 14 – 20", "Nov 30 – Dec 6" (and both years
 * when it crosses New Year). `day` is its start day.
 */
export function weekRangeLabel(day: string, locale?: string): string {
  const start = utcMidnight(day);
  const end = utcMidnight(addDays(day, 6));
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).formatRange(start, end);
}

/** The name of a start day, "Monday". */
export function weekdayLabel(weekday: number): string {
  return WEEKDAYS.find((d) => d.value === weekday)?.label ?? "Monday";
}

/**
 * The list a weekly board's cards finish in, when the refresh is turned on and no list is marked
 * Done yet: one titled "Done" (any case), else the last list.
 */
export function guessDoneList<T extends { title: string }>(lists: readonly T[]): T | undefined {
  return lists.find((l) => l.title.trim().toLowerCase() === "done") ?? lists.at(-1);
}
