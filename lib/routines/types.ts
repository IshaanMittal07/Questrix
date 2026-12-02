import type { HabitIconKey } from "@/lib/habits/icon-art";

/**
 * Limits enforced by save_routine (migration 20261203000100). Steps have no
 * cap of their own: each is a distinct active habit, and there are at most
 * 20 of those (HABIT_LIMITS.activeMax).
 */
export const ROUTINE_LIMITS = {
  nameMax: 40,
  routinesMax: 50,
  stepsMax: 20,
  durationMin: 10,
  durationMax: 3600,
  /** Sub-steps per step, and characters per sub-step (20261204000100). */
  substepsMax: 10,
  substepMax: 60,
} as const;

/** One step as the client sees it: the habit's own fields, joined. */
export type RoutineStepView = {
  habitId: string;
  title: string;
  icon: string;
  kind: "scheduled" | "anytime";
  targetPerDay: number;
  durationSeconds: number | null;
  /** Short guides ticked off in the player; they save nothing. */
  substeps: string[];
};

export type RoutineView = {
  id: string;
  name: string;
  icon: HabitIconKey;
  templateKey: string | null;
  /** Steps whose habit is still active, in order. */
  steps: RoutineStepView[];
  /** The daily reminder as "HH:MM" local time, or null for none. */
  reminderTime: string | null;
  /** Weekdays the reminder fires on, 0 = Sunday, sorted. */
  reminderDays: number[];
};

export const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6] as const;

const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "07:30" -> "7:30 AM". */
export function formatClock(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h < 12 ? "AM" : "PM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

/** A routine's reminder in a few words, or null when it has none. */
export function describeReminder(
  r: Pick<RoutineView, "reminderTime" | "reminderDays">,
): string | null {
  if (r.reminderTime === null) return null;
  const days = [...r.reminderDays].sort((a, b) => a - b);
  const key = days.join("");
  const when =
    days.length === 7
      ? "Every day"
      : key === "12345"
        ? "Weekdays"
        : key === "06"
          ? "Weekends"
          : days.map((d) => DAY_SHORT[d]).join(", ");
  return `${when} at ${formatClock(r.reminderTime)}`;
}

/** The short detail under a step: its timer, else its target or kind. */
export function stepDetail(s: RoutineStepView): string {
  if (s.durationSeconds !== null) {
    const m = Math.floor(s.durationSeconds / 60);
    const sec = s.durationSeconds % 60;
    if (m === 0) return `${sec} s`;
    return sec === 0 ? `${m} min` : `${m} min ${sec} s`;
  }
  if (s.kind === "anytime") return "Checklist";
  return s.targetPerDay > 1 ? `${s.targetPerDay}× a day` : "Once a day";
}
