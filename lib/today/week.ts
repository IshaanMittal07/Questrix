/**
 * The Today week strip (#121): last week and this week, Sunday first, built
 * from the server's local date (never the device clock) and daily_progress.
 */
export type WeekDayState = "counted" | "active" | "none" | "future";

export type WeekDay = {
  date: string;
  /** Day of the month. */
  day: number;
  state: WeekDayState;
  today: boolean;
};

export type ProgressRow = {
  local_date: string;
  completed_count: number;
  counted_for_streak: boolean;
};

export const WEEK_DAY_NAMES = [
  ["Su", "Sunday"],
  ["Mo", "Monday"],
  ["Tu", "Tuesday"],
  ["We", "Wednesday"],
  ["Th", "Thursday"],
  ["Fr", "Friday"],
  ["Sa", "Saturday"],
] as const;

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The Sunday that starts last week, for a given local date. */
export function weekStripStart(today: string): string {
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
  return addDays(today, -dow - 7);
}

/** 14 days: last week's Sunday to this week's Saturday. */
export function buildWeekStrip(
  today: string,
  rows: readonly ProgressRow[],
): WeekDay[] {
  const byDate = new Map(rows.map((r) => [r.local_date, r]));
  const start = weekStripStart(today);
  return Array.from({ length: 14 }, (_, i) => {
    const date = addDays(start, i);
    const r = byDate.get(date);
    const state: WeekDayState =
      date > today
        ? "future"
        : r?.counted_for_streak
          ? "counted"
          : (r?.completed_count ?? 0) > 0
            ? "active"
            : "none";
    return { date, day: Number(date.slice(8)), state, today: date === today };
  });
}

/** What a screen reader hears for one day. */
export function describeWeekDay(d: WeekDay): string {
  const dow = new Date(`${d.date}T00:00:00Z`).getUTCDay();
  const month = new Date(`${d.date}T00:00:00Z`).toLocaleString("en", {
    month: "long",
    timeZone: "UTC",
  });
  const status =
    d.state === "counted"
      ? "streak day"
      : d.state === "active"
        ? "habits done, not a streak day"
        : d.state === "future"
          ? "upcoming"
          : "no activity";
  return `${WEEK_DAY_NAMES[dow][1]} ${d.day} ${month}${d.today ? ", today" : ""}: ${status}`;
}
