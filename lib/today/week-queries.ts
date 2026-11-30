import "server-only";

import { getVerifiedUser } from "@/lib/supabase/session";
import {
  addDays,
  buildWeekStrip,
  weekStripStart,
  type WeekDay,
} from "@/lib/today/week";

/**
 * The week strip for the signed-in user, around `today` (get_today's
 * local_date). RLS scopes daily_progress to the user. An error yields an
 * empty strip rather than failing Today.
 */
export async function getWeekStrip(today: string): Promise<WeekDay[]> {
  const s = await getVerifiedUser();
  if (!s) return [];
  const start = weekStripStart(today);
  const { data, error } = await s.supabase
    .from("daily_progress")
    .select("local_date, completed_count, counted_for_streak")
    .eq("user_id", s.userId)
    .gte("local_date", start)
    .lte("local_date", addDays(start, 13));
  return buildWeekStrip(today, error ? [] : (data ?? []));
}
