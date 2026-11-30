// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  addDays,
  buildWeekStrip,
  describeWeekDay,
  weekStripStart,
  type ProgressRow,
  type WeekDay,
} from "@/lib/today/week";

const row = (
  local_date: string,
  completed_count: number,
  counted_for_streak: boolean,
): ProgressRow => ({ local_date, completed_count, counted_for_streak });

const dow = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

describe("addDays", () => {
  it.each([
    ["2026-11-30", 1, "2026-12-01"],
    ["2026-12-31", 1, "2027-01-01"],
    ["2027-01-01", -1, "2026-12-31"],
    ["2028-02-28", 1, "2028-02-29"],
    ["2027-02-28", 1, "2027-03-01"],
    ["2028-03-01", -1, "2028-02-29"],
    // Calendar dates, not instants: no DST hour can shift the day.
    ["2026-03-07", 1, "2026-03-08"],
    ["2026-03-08", 1, "2026-03-09"],
    ["2026-10-31", 1, "2026-11-01"],
    ["2026-11-01", 1, "2026-11-02"],
    ["2026-11-18", 0, "2026-11-18"],
    ["2026-11-18", -13, "2026-11-05"],
  ])("%s %+d is %s", (iso, n, out) => {
    expect(addDays(iso, n)).toBe(out);
  });
});

describe("weekStripStart", () => {
  it.each([
    // Wednesday 2026-11-18: this week starts Sun 15th, last week Sun 8th.
    ["2026-11-18", "2026-11-08"],
    // A Sunday is the first day of this week.
    ["2026-11-15", "2026-11-08"],
    // A Saturday is the last day of this week.
    ["2026-11-21", "2026-11-08"],
    // Across a month end and a year end.
    ["2026-12-02", "2026-11-22"],
    ["2027-01-01", "2026-12-20"],
    ["2027-01-03", "2026-12-27"],
    // Leap day.
    ["2028-02-29", "2028-02-20"],
  ])("for %s is %s, a Sunday", (today, start) => {
    expect(weekStripStart(today)).toBe(start);
    expect(dow(start)).toBe(0);
  });
});

describe("buildWeekStrip", () => {
  it("is 14 consecutive days, Sunday to Saturday, with today in the second week", () => {
    for (const today of [
      "2026-11-15",
      "2026-11-18",
      "2026-11-21",
      "2026-12-31",
      "2027-01-01",
      "2028-02-29",
    ]) {
      const days = buildWeekStrip(today, []);
      expect(days).toHaveLength(14);
      expect(dow(days[0].date)).toBe(0);
      expect(dow(days[13].date)).toBe(6);
      for (let i = 1; i < 14; i++) {
        expect(days[i].date).toBe(addDays(days[i - 1].date, 1));
      }
      const t = days.findIndex((d) => d.today);
      expect(days.filter((d) => d.today)).toHaveLength(1);
      expect(days[t].date).toBe(today);
      expect(t).toBe(7 + dow(today));
    }
  });

  it("numbers days of the month across a year end", () => {
    const days = buildWeekStrip("2027-01-01", []);
    expect(days.map((d) => d.day)).toEqual([
      20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 1, 2,
    ]);
    expect(days[0].date).toBe("2026-12-20");
    expect(days[13].date).toBe("2027-01-02");
  });

  it("numbers days across a month end", () => {
    const days = buildWeekStrip("2026-12-02", []);
    expect(days.map((d) => d.day)).toEqual([
      22, 23, 24, 25, 26, 27, 28, 29, 30, 1, 2, 3, 4, 5,
    ]);
  });

  it("marks counted, active, none and future days", () => {
    const days = buildWeekStrip("2026-11-18", [
      row("2026-11-08", 3, true),
      row("2026-11-09", 2, false),
      row("2026-11-10", 0, false),
      // A counted day with no completions left (all undone but the day was
      // already a streak day) still counts.
      row("2026-11-11", 0, true),
      row("2026-11-18", 1, true),
      // Rows past today (a clock skew) never count as done.
      row("2026-11-19", 4, true),
    ]);
    const byDate = Object.fromEntries(days.map((d) => [d.date, d.state]));
    expect(byDate["2026-11-08"]).toBe("counted");
    expect(byDate["2026-11-09"]).toBe("active");
    expect(byDate["2026-11-10"]).toBe("none");
    expect(byDate["2026-11-11"]).toBe("counted");
    expect(byDate["2026-11-12"]).toBe("none");
    expect(byDate["2026-11-18"]).toBe("counted");
    expect(byDate["2026-11-19"]).toBe("future");
    expect(byDate["2026-11-21"]).toBe("future");
    expect(days.filter((d) => d.state === "future")).toHaveLength(3);
  });

  it("shows today as active, not future, once a checklist habit is done", () => {
    const days = buildWeekStrip("2026-11-21", [row("2026-11-21", 1, false)]);
    const today = days.find((d) => d.today)!;
    expect(today.state).toBe("active");
    // Saturday: nothing in the future.
    expect(days.some((d) => d.state === "future")).toBe(false);
  });

  it("ignores rows outside the 14 days", () => {
    const days = buildWeekStrip("2026-11-18", [
      row("2026-11-07", 3, true),
      row("2026-11-22", 3, true),
    ]);
    expect(days.every((d) => d.state === "none" || d.state === "future")).toBe(
      true,
    );
  });
});

describe("describeWeekDay", () => {
  const d = (over: Partial<WeekDay>): WeekDay => ({
    date: "2026-11-18",
    day: 18,
    state: "none",
    today: false,
    ...over,
  });

  it.each([
    [d({ state: "counted" }), "Wednesday 18 November: streak day"],
    [
      d({ state: "active", today: true }),
      "Wednesday 18 November, today: habits done, not a streak day",
    ],
    [d({ state: "none" }), "Wednesday 18 November: no activity"],
    [
      d({ date: "2027-01-02", day: 2, state: "future" }),
      "Saturday 2 January: upcoming",
    ],
    [
      d({ date: "2026-11-15", day: 15, state: "counted", today: true }),
      "Sunday 15 November, today: streak day",
    ],
  ])("%j reads %j", (day, text) => {
    expect(describeWeekDay(day)).toBe(text);
  });

  it("names the weekday and month from the date, not the device's zone", () => {
    const prev = process.env.TZ;
    process.env.TZ = "Pacific/Kiritimati";
    try {
      expect(describeWeekDay(d({ date: "2026-12-31", day: 31 }))).toBe(
        "Thursday 31 December: no activity",
      );
    } finally {
      process.env.TZ = prev;
    }
  });
});
