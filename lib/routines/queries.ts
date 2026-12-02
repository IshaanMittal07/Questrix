import "server-only";

import { cache } from "react";

import { isHabitIconKey } from "@/lib/habits/icon-art";
import type { RoutineView } from "@/lib/routines/types";
import { getVerifiedUser } from "@/lib/supabase/session";

type Row = {
  id: string;
  name: string;
  icon: string;
  template_key: string | null;
  reminder_time: string | null;
  reminder_days: number[];
  routine_steps: {
    position: number;
    duration_seconds: number | null;
    substeps: string[] | null;
    habits: {
      id: string;
      title: string;
      icon: string;
      kind: string;
      target_per_day: number;
      archived_at: string | null;
    } | null;
  }[];
};

/**
 * The signed-in user's routines in list order, each with its steps joined to
 * their habits (#121). Steps whose habit is archived are left out. RLS
 * scopes both tables to the user. A database error yields no routines.
 */
export const listRoutines = cache(async (): Promise<RoutineView[]> => {
  const s = await getVerifiedUser();
  if (!s) return [];
  const { data, error } = await s.supabase
    .from("routines")
    .select(
      "id, name, icon, template_key, reminder_time, reminder_days, routine_steps (position, duration_seconds, substeps, habits (id, title, icon, kind, target_per_day, archived_at))",
    )
    .eq("user_id", s.userId)
    .order("sort_order")
    .order("created_at")
    .order("id")
    .overrideTypes<Row[], { merge: false }>();
  // Routines are extra on Today: a database error (Supabase returns it, it
  // doesn't throw) leaves the page working with none. Framework signals
  // (prerender, redirects) still propagate, since nothing here catches.
  if (error) {
    console.error(`Couldn't load routines: ${error.message}`);
    return [];
  }
  return data.map(toView);
});

export const getRoutine = cache(
  async (id: string): Promise<RoutineView | null> => {
    const all = await listRoutines();
    return all.find((r) => r.id === id) ?? null;
  },
);

function toView(r: Row): RoutineView {
  return {
    id: r.id,
    name: r.name,
    icon: isHabitIconKey(r.icon) ? r.icon : "star",
    templateKey: r.template_key,
    // Postgres returns "HH:MM:SS"; the form and copy use "HH:MM".
    reminderTime: r.reminder_time ? r.reminder_time.slice(0, 5) : null,
    reminderDays: [...(r.reminder_days ?? [])].sort((a, b) => a - b),
    steps: [...r.routine_steps]
      .sort((a, b) => a.position - b.position)
      .flatMap((st) =>
        st.habits && st.habits.archived_at === null
          ? [
              {
                habitId: st.habits.id,
                title: st.habits.title,
                icon: st.habits.icon,
                kind:
                  st.habits.kind === "anytime"
                    ? ("anytime" as const)
                    : ("scheduled" as const),
                targetPerDay: st.habits.target_per_day,
                durationSeconds: st.duration_seconds,
                substeps: st.substeps ?? [],
              },
            ]
          : [],
      ),
  };
}
