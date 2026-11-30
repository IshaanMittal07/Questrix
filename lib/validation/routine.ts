import { z } from "zod";

import { HABIT_ICON_KEYS } from "@/lib/habits/icon-art";
import { cleanHabitText } from "@/lib/habits/limits";
import { ROUTINE_LIMITS } from "@/lib/routines/types";

/**
 * Routine input (#121). The database (save_routine) is authoritative; this
 * gives early, friendly errors with the same limits.
 */
export const routineIdSchema = z.uuid("That routine doesn't exist.");

export const routineStepSchema = z.strictObject({
  // Lower-cased, as habitIdSchema does, so case variants compare equal.
  habit_id: z
    .uuid("Pick a habit for each step")
    .transform((v) => v.toLowerCase()),
  duration_seconds: z
    .int()
    .min(ROUTINE_LIMITS.durationMin, "A timer is at least 10 seconds")
    .max(ROUTINE_LIMITS.durationMax, "A timer is at most 60 minutes")
    .nullable(),
});

export const routineSaveSchema = z.strictObject({
  name: z
    .string()
    .transform(cleanHabitText)
    .pipe(
      z
        .string()
        .min(1, "Give the routine a name")
        .max(
          ROUTINE_LIMITS.nameMax,
          `At most ${ROUTINE_LIMITS.nameMax} characters`,
        ),
    ),
  icon: z.enum(HABIT_ICON_KEYS, "Pick an icon from the set"),
  template_key: z
    .string()
    .regex(/^[a-z0-9_]{1,40}$/)
    .nullable(),
  steps: z
    .array(routineStepSchema)
    .min(1, "Add at least one step")
    .max(ROUTINE_LIMITS.stepsMax, `At most ${ROUTINE_LIMITS.stepsMax} steps`)
    .refine(
      (steps) => new Set(steps.map((s) => s.habit_id)).size === steps.length,
      "Each habit can be a step once",
    ),
});

export type RoutineSaveInput = z.input<typeof routineSaveSchema>;
