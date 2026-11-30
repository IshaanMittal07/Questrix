import type { HabitIconKey } from "@/lib/habits/icon-art";

/** Limits enforced by save_routine (migration 20261202000100). */
export const ROUTINE_LIMITS = {
  nameMax: 40,
  routinesMax: 10,
  stepsMax: 12,
  durationMin: 10,
  durationMax: 3600,
} as const;

/** One step as the client sees it: the habit's own fields, joined. */
export type RoutineStepView = {
  habitId: string;
  title: string;
  icon: string;
  kind: "scheduled" | "anytime";
  targetPerDay: number;
  durationSeconds: number | null;
};

export type RoutineView = {
  id: string;
  name: string;
  icon: HabitIconKey;
  templateKey: string | null;
  /** Steps whose habit is still active, in order. */
  steps: RoutineStepView[];
};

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
