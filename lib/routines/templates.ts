import type { HabitIconKey } from "@/lib/habits/icon-art";
import type { HabitCategory } from "@/lib/habits/templates";

/**
 * Routine templates (#121): a starting name and icon, and which of the
 * user's habits to suggest as steps. They never create habits (owner
 * decision 2026-11-30); a suggestion matches a habit made from one of the
 * listed habit templates first, then one in a listed category.
 */
export type RoutineTemplate = {
  /** Stable slug, stored as routines.template_key. Never rename one. */
  key: string;
  name: string;
  icon: HabitIconKey;
  blurb: string;
  habitTemplates: readonly string[];
  categories: readonly HabitCategory[];
  /** Suggested timers by habit template key, in seconds. */
  durations?: Readonly<Record<string, number>>;
};

export const ROUTINE_TEMPLATES: readonly RoutineTemplate[] = [
  {
    key: "morning",
    name: "Morning reset",
    icon: "sun",
    blurb: "Start the day on purpose.",
    habitTemplates: [
      "drink_water",
      "make_bed",
      "morning_skincare_spf",
      "stretch",
      "take_supplements",
      "plan_top_3",
    ],
    categories: ["self_care", "health"],
    durations: { stretch: 300 },
  },
  {
    key: "workout",
    name: "Workout",
    icon: "dumbbell",
    blurb: "Warm up, train, cool down.",
    habitTemplates: ["stretch", "workout", "steps_8000", "go_for_walk"],
    categories: ["fitness"],
    durations: { stretch: 300, workout: 2700 },
  },
  {
    key: "evening",
    name: "Evening wind-down",
    icon: "moon",
    blurb: "Close the day and sleep well.",
    habitTemplates: [
      "screen_off_before_bed",
      "night_skincare",
      "floss",
      "journal",
      "gratitude_list",
      "sleep_by_23",
    ],
    categories: ["self_care", "mind"],
    durations: { journal: 600 },
  },
  {
    key: "study",
    name: "Study session",
    icon: "book",
    blurb: "Focused learning, one block at a time.",
    habitTemplates: [
      "study_session",
      "review_flashcards",
      "read_20_pages",
      "language_practice",
      "practice_problem",
    ],
    categories: ["learning"],
    durations: { study_session: 1500, review_flashcards: 600 },
  },
  {
    key: "focus",
    name: "Deep work",
    icon: "laptop",
    blurb: "Clear the decks, then go deep.",
    habitTemplates: ["plan_top_3", "inbox_zero", "push_commits"],
    categories: ["career"],
    durations: { push_commits: 3000 },
  },
];

export function getRoutineTemplate(key: string | null | undefined) {
  return ROUTINE_TEMPLATES.find((t) => t.key === key);
}

type HabitLike = {
  id: string;
  category: string;
  template_key: string | null;
};

/**
 * The user's habits a template suggests, best first: those made from one of
 * its habit templates (in its order), then others in its categories. At
 * most `max`.
 */
export function suggestSteps<H extends HabitLike>(
  t: RoutineTemplate,
  habits: readonly H[],
  max = 6,
): { habit: H; durationSeconds: number | null }[] {
  const picked: H[] = [];
  for (const key of t.habitTemplates) {
    const h = habits.find((x) => x.template_key === key && !picked.includes(x));
    if (h) picked.push(h);
  }
  for (const h of habits) {
    if (picked.length >= max) break;
    if (
      !picked.includes(h) &&
      (t.categories as readonly string[]).includes(h.category)
    ) {
      picked.push(h);
    }
  }
  return picked.slice(0, max).map((habit) => ({
    habit,
    durationSeconds:
      (habit.template_key && t.durations?.[habit.template_key]) || null,
  }));
}
