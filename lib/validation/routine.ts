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
  // Guides only (20261204000100). Optional for older callers. The raw text
  // is capped before cleaning, as save_routine does.
  substeps: z
    .array(
      z
        .string()
        .max(ROUTINE_LIMITS.substepMax * 10)
        .transform(cleanHabitText)
        .pipe(
          z
            .string()
            .min(1, "A sub-step can't be empty")
            .max(
              ROUTINE_LIMITS.substepMax,
              `A sub-step is at most ${ROUTINE_LIMITS.substepMax} characters`,
            ),
        ),
    )
    .max(
      ROUTINE_LIMITS.substepsMax,
      `At most ${ROUTINE_LIMITS.substepsMax} sub-steps per step`,
    )
    .default([]),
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
  // "HH:MM" (24-hour) or null for no reminder. Optional for older callers.
  reminder_time: z
    .string()
    .regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, "Pick a reminder time")
    .nullable()
    .default(null),
  reminder_days: z
    .array(z.int().min(0).max(6))
    .min(1, "Pick at least one day for the reminder")
    .max(7)
    .refine((d) => new Set(d).size === d.length, "Pick each day once")
    .default([0, 1, 2, 3, 4, 5, 6]),
});

export type RoutineSaveInput = z.input<typeof routineSaveSchema>;
