import "server-only";

import { z } from "zod";
import type { AdminClient } from "@/lib/supabase/admin";
import { PUSH_ENDPOINT, pushEndpointSchema } from "@/lib/validation/push";
import {
  reminderMessage,
  routineReminderMessage,
  streakSaverMessage,
} from "./copy";
import { sendAll, type Job, type SendFn } from "./send";

/** Rows per due_reminders call; it pages by itself (DECISIONS P6). */
export const PAGE = 100;
/** Pages per run, at most; the fetch budget is the real limit. */
export const MAX_PAGES = 30;
/**
 * Routine reminder pages per run, at most: they go first, so the cap keeps
 * most of the fetch budget for habit reminders (review of PR #124).
 */
export const ROUTINE_MAX_PAGES = 5;
/**
 * Fetch no new page (and skip the saver) after this long. A fetched row is
 * already logged, so only rows never fetched survive to the next minute's
 * overlapping window: stop fetching early, not sending (review of PR #97).
 */
export const FETCH_BUDGET_MS = 25_000;
/**
 * Start no new push after this long. With a 10 s socket timeout per push
 * and maxDuration 60 s, that leaves time for the last page's writes.
 */
export const SEND_BUDGET_MS = 40_000;
/** Ids per write: `.in()` puts them in the URL, which gateways cap. */
export const WRITE_CHUNK = 100;

/** The database's endpoint allowlist, re-checked before any request (P2). */
export const ENDPOINT = PUSH_ENDPOINT;

const subscriptionSchema = z.object({
  id: z.string(),
  endpoint: pushEndpointSchema,
  p256dh: z.string(),
  auth: z.string(),
});
const reminderSchema = z.object({
  habit_id: z.string(),
  title: z.string(),
  icon: z.string().nullable(),
  category: z.string(),
  points: z.number().int(),
  streak: z.number().int(),
  subscriptions: z.unknown(),
});
/**
 * A habit reminder's routine context (20261204000100), null for a habit in
 * no routine. Parsed on its own: the row is already logged, so a bad
 * context sends the plain habit reminder rather than losing the push.
 */
const stepContextSchema = z.object({
  routine_id: z.uuid(),
  routine_name: z.string(),
  step_no: z.number().int().positive(),
  step_count: z.number().int().positive(),
});
const routineSchema = z.object({
  routine_id: z.string(),
  name: z.string(),
  steps: z.number().int(),
  subscriptions: z.unknown(),
});
const saverSchema = z.object({
  streak: z.number().int(),
  subscriptions: z.unknown(),
});

export type RunResult = {
  /** Pushes delivered. */
  sent: number;
  /** Pushes that failed (not retried: at most once, P6). */
  failed: number;
  /** Subscriptions deleted after a 404/410. */
  removed: number;
  /** Pushes not started because the send budget ran out (lost: P6). */
  skipped: number;
  /** Rows or devices dropped as malformed (already logged, so lost). */
  malformed: number;
  /** The run stopped with reminders possibly still due (budget or cap). */
  truncated: boolean;
};

export class RunError extends Error {
  constructor(
    /** Every step that failed, in order. */
    public readonly steps: string[],
    /** What was done despite the failures. */
    public readonly result: RunResult,
  ) {
    super(`reminders: ${steps.join(", ")} failed`);
  }
}

type Clock = () => number;

/**
 * One cron tick, page by page: fetch due reminders, send them, record the
 * results, and fetch the next page only while time allows; then the streak
 * savers the same way. Rows are logged by the database as they're fetched,
 * so nothing fetched is dropped, and a failed step doesn't stop the others:
 * all of them are reported at the end, with the counts.
 */
export async function runReminders(deps: {
  admin: AdminClient;
  send: SendFn;
  now?: Date;
  random?: () => number;
  clock?: Clock;
}): Promise<RunResult> {
  const { admin, send, random } = deps;
  const clock = deps.clock ?? Date.now;
  const start = clock();
  const now = (deps.now ?? new Date(start)).toISOString();
  const result: RunResult = {
    sent: 0,
    failed: 0,
    removed: 0,
    skipped: 0,
    malformed: 0,
    truncated: false,
  };
  const failures: string[] = [];

  function jobsFor(subscriptions: unknown, message: Job["message"]): Job[] {
    if (!Array.isArray(subscriptions)) {
      if (subscriptions != null) result.malformed += 1;
      return [];
    }
    const jobs: Job[] = [];
    for (const raw of subscriptions) {
      const s = subscriptionSchema.safeParse(raw);
      if (s.success) jobs.push({ subscription: s.data, message });
      else result.malformed += 1;
    }
    return jobs;
  }

  async function deliver(jobs: Job[]) {
    const out = await sendAll(
      jobs,
      send,
      undefined,
      start + SEND_BUDGET_MS,
      clock,
    );
    result.sent += out.sent.length;
    result.failed += out.failed;
    result.skipped += out.skipped;
    // A moved device gets a new id (P1): an id can't touch the wrong owner.
    const sent = [...new Set(out.sent)];
    for (let i = 0; i < sent.length; i += WRITE_CHUNK) {
      const { error } = await admin
        .from("push_subscriptions")
        .update({ last_success_at: new Date(clock()).toISOString() })
        .in("id", sent.slice(i, i + WRITE_CHUNK));
      if (error) failures.push(`record successes (${error.code})`);
    }
    const removed = [...new Set(out.removed)];
    for (let i = 0; i < removed.length; i += WRITE_CHUNK) {
      const { data, error } = await admin
        .from("push_subscriptions")
        .delete()
        .in("id", removed.slice(i, i + WRITE_CHUNK))
        .select("id");
      if (error) failures.push(`remove subscriptions (${error.code})`);
      // Rows actually deleted: an overlapping run may have got there first.
      else result.removed += Array.isArray(data) ? data.length : 0;
    }
  }

  // Savers first: at most one row per user, and a 20:00 saver is due in only
  // two overlapping runs, so it mustn't be what a busy minute cuts
  // (reviews of PR #97).
  const savers = await admin.rpc("due_streak_savers", { p_now: now });
  if (savers.error) {
    failures.push(`due_streak_savers (${savers.error.code})`);
  } else {
    const jobs: Job[] = [];
    for (const raw of Array.isArray(savers.data) ? savers.data : []) {
      const r = saverSchema.safeParse(raw);
      if (r.success) {
        jobs.push(
          ...jobsFor(
            r.data.subscriptions,
            streakSaverMessage(r.data.streak, random),
          ),
        );
      } else {
        result.malformed += 1;
      }
    }
    await deliver(jobs);
  }

  /**
   * Fetch and send pages of one kind of reminder while the fetch budget
   * allows. Returns true when it stopped with a full last page: reminders
   * of that kind may still be due.
   */
  async function pages(
    fn: "due_routine_reminders" | "due_reminders",
    maxPages: number,
    /** The row's message and devices, or null for a malformed row. */
    parse: (
      raw: unknown,
    ) => { message: Job["message"]; subscriptions: unknown } | null,
  ): Promise<boolean> {
    for (let page = 0; page < maxPages; page++) {
      // Page 0 too: a fetched row is logged, so fetching what can't be sent
      // in time would lose it; left unfetched, the next minute's window has
      // it.
      if (clock() - start >= FETCH_BUDGET_MS) return true;
      const { data, error } = await admin.rpc(fn, {
        p_now: now,
        p_limit: PAGE,
      });
      if (error) {
        failures.push(`${fn} (${error.code})`);
        return false;
      }
      const rows: unknown[] = Array.isArray(data) ? data : [];
      const jobs: Job[] = [];
      for (const raw of rows) {
        // One malformed row is skipped, not the page.
        const row = parse(raw);
        if (row) jobs.push(...jobsFor(row.subscriptions, row.message));
        else result.malformed += 1;
      }
      await deliver(jobs);
      // A short page isn't an error: an overlapping run may be sending the
      // rest.
      if (rows.length < PAGE) return false;
    }
    return true;
  }

  // Routine reminders before habit reminders: at most one per routine a
  // day, so a busy minute of habit reminders mustn't cut them. Capped, so
  // they can't use up the budget either; the rest go next minute.
  const moreRoutines = await pages(
    "due_routine_reminders",
    ROUTINE_MAX_PAGES,
    (raw) => {
      const r = routineSchema.safeParse(raw);
      return r.success
        ? {
            message: routineReminderMessage(r.data, random),
            subscriptions: r.data.subscriptions,
          }
        : null;
    },
  );
  const moreHabits = await pages("due_reminders", MAX_PAGES, (raw) => {
    const r = reminderSchema.safeParse(raw);
    if (!r.success) return null;
    const ctx = stepContextSchema.safeParse(raw);
    return {
      message: reminderMessage(
        ctx.success ? { ...r.data, ...ctx.data } : r.data,
        random,
      ),
      subscriptions: r.data.subscriptions,
    };
  });
  // Stopped by the budget or the page cap with a full last page: reminders
  // may still be due. Logged, so a saturated minute is visible.
  result.truncated = moreRoutines || moreHabits;

  // One entry per failed step: a large run fails many chunks the same way.
  if (failures.length > 0) throw new RunError([...new Set(failures)], result);
  return result;
}
