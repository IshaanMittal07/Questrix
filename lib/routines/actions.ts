"use server";

import "server-only";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { DEADLOCK, RETRY_MESSAGE } from "@/lib/supabase/errors";
import { getRoutineTemplate } from "@/lib/routines/templates";
import { getVerifiedUser } from "@/lib/supabase/session";
import { routineIdSchema, routineSaveSchema } from "@/lib/validation/routine";

/**
 * Server Actions for routines (#121). Input is validated with the routine
 * schemas and the session re-checked; save_routine and duplicate_routine
 * stay authoritative (ownership, active habits, limits). Errors are mapped
 * by SQLSTATE, never by message text.
 */

export type RoutineErrorCode =
  "invalid" | "signed_out" | "not_found" | "at_cap" | "rate_limited" | "failed";

export type RoutineResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; code: RoutineErrorCode; error: string; field?: string };

type PgError = { code?: string };

const fail = (
  code: RoutineErrorCode,
  error: string,
  field?: string,
): { ok: false; code: RoutineErrorCode; error: string; field?: string } =>
  field === undefined
    ? { ok: false, code, error }
    : { ok: false, code, error, field };

function invalid(e: z.ZodError) {
  const issue = e.issues[0];
  const key = issue?.path[0];
  return fail(
    "invalid",
    issue?.message ?? "Check the routine's details.",
    typeof key === "string" ? key : undefined,
  );
}

function fromDb(error: PgError) {
  switch (error.code) {
    case "QX310":
      return fail(
        "at_cap",
        "You can have up to 50 routines. Delete one first.",
      );
    case "P0002":
      return fail("not_found", "That routine doesn't exist any more.");
    case "28000":
      return fail("signed_out", "You're signed out.");
    case "QX312":
      return fail(
        "invalid",
        "None of this routine's habits are active, so there's nothing to copy.",
      );
    case "QX311":
      return fail(
        "invalid",
        "A step's habit was archived or changed. Refresh and try again.",
        "steps",
      );
    case "QX001":
      return fail(
        "rate_limited",
        "Too many routine changes. Try again in an hour.",
      );
    case "22023":
      return fail("invalid", "Check the routine's details.");
    case DEADLOCK:
      return fail("failed", RETRY_MESSAGE);
    default:
      return fail("failed", "Couldn't save. Try again.");
  }
}

function revalidateRoutines() {
  revalidatePath("/today");
  revalidatePath("/routines", "layout");
}

/** Create (id null) or replace a routine and its steps. */
export async function saveRoutine(
  id: string | null,
  input: unknown,
): Promise<RoutineResult<{ id: string }>> {
  const routineId = id === null ? null : routineIdSchema.safeParse(id);
  if (routineId && !routineId.success) {
    return fail("not_found", "That routine doesn't exist any more.");
  }
  const parsed = routineSaveSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  // Untrusted analytics only, but keep it to known templates (as habits do).
  if (
    parsed.data.template_key !== null &&
    !getRoutineTemplate(parsed.data.template_key)
  ) {
    return fail("invalid", "Unknown template.");
  }

  const s = await getVerifiedUser();
  if (!s) return fail("signed_out", "You're signed out.");

  const { data, error } = await s.supabase.rpc("save_routine", {
    p_id: routineId?.data ?? undefined,
    p_name: parsed.data.name,
    p_icon: parsed.data.icon,
    p_template_key: parsed.data.template_key ?? undefined,
    p_steps: parsed.data.steps,
    // Omitted means null: no reminder.
    p_reminder_time: parsed.data.reminder_time ?? undefined,
    p_reminder_days: parsed.data.reminder_days,
  });
  if (error) return fromDb(error);
  revalidateRoutines();
  return { ok: true, data: { id: data } };
}

export async function duplicateRoutine(
  id: unknown,
): Promise<RoutineResult<{ id: string }>> {
  const parsed = routineIdSchema.safeParse(id);
  if (!parsed.success) return fail("not_found", "That routine doesn't exist.");
  const s = await getVerifiedUser();
  if (!s) return fail("signed_out", "You're signed out.");
  const { data, error } = await s.supabase.rpc("duplicate_routine", {
    p_id: parsed.data,
  });
  if (error) return fromDb(error);
  revalidateRoutines();
  return { ok: true, data: { id: data } };
}

export async function deleteRoutine(id: unknown): Promise<RoutineResult> {
  const parsed = routineIdSchema.safeParse(id);
  if (!parsed.success) return fail("not_found", "That routine doesn't exist.");
  const s = await getVerifiedUser();
  if (!s) return fail("signed_out", "You're signed out.");
  const { data, error } = await s.supabase
    .from("routines")
    .delete()
    .eq("id", parsed.data)
    .eq("user_id", s.userId)
    .select("id");
  if (error) return fromDb(error);
  if (!data || data.length === 0) {
    return fail("not_found", "That routine doesn't exist any more.");
  }
  revalidateRoutines();
  return { ok: true, data: undefined };
}
