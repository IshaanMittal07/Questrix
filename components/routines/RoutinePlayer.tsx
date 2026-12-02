"use client";

import { useEffect, useRef, useState } from "react";

import { HabitIcon } from "@/components/icons/HabitIcon";
import { Button } from "@/components/ui/Button";
import { plural } from "@/lib/format";
import {
  stepDetail,
  type RoutineStepView,
  type RoutineView,
} from "@/lib/routines/types";
import type { TodayHabit } from "@/lib/today/types";

/** What completing a step produced (from TodayView's complete). */
export type StepOutcome =
  { ok: true; points: number } | { ok: false; reason: "done" | "error" };

type Result = "done" | "skipped" | "already" | "not_today";

type Props = {
  routine: RoutineView;
  /** Today's habits, live: a step is done once its habit reaches target. */
  habits: readonly TodayHabit[];
  streak: number;
  onComplete: (habit: TodayHabit) => Promise<StepOutcome>;
  onClose: () => void;
  /** The step to open on (a step reminder); earlier steps aren't counted. */
  startAt?: number;
};

function clock(s: number) {
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Runs a routine step by step (#121) in a modal dialog: Done completes the
 * step's habit exactly as its card on Today does (same action, points,
 * streak and cap), Skip moves on without saving. A step whose habit is
 * already done today, or isn't on today, says so and is passed over. The
 * optional timer is only a guide: Done works at any time.
 */
export function RoutinePlayer({
  routine,
  habits,
  streak,
  onComplete,
  onClose,
  startAt = 0,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(() =>
    Math.max(0, Math.min(Math.trunc(startAt) || 0, routine.steps.length - 1)),
  );
  // By step index: steps before startAt have none.
  const [results, setResults] = useState<(Result | undefined)[]>([]);
  const [points, setPoints] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const steps = routine.steps;
  const finished = index >= steps.length;
  const step: RoutineStepView | undefined = steps[index];
  const habit = step && habits.find((h) => h.id === step.habitId);
  const blocked: Result | null = !step
    ? null
    : !habit
      ? "not_today"
      : habit.done >= habit.target
        ? "already"
        : null;

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal?.();
  }, []);

  function next(r: Result) {
    setError("");
    setResults((x) => {
      const out = [...x];
      out[index] = r;
      return out;
    });
    setIndex((i) => i + 1);
  }

  async function done() {
    if (!habit || saving) return;
    setSaving(true);
    setError("");
    const res = await onComplete(habit);
    setSaving(false);
    if (res.ok) {
      setPoints((p) => p + res.points);
      next("done");
    } else if (res.reason === "done") {
      next("already");
    } else {
      setError("That didn't save. Try again, or skip this step.");
    }
  }

  const count = (r: Result) => results.filter((x) => x === r).length;

  return (
    <dialog
      ref={dialog}
      aria-labelledby="routine-player-title"
      onClose={onClose}
      className="bg-bg text-text m-auto h-dvh max-h-none w-full max-w-md p-0 backdrop:bg-black/70 sm:h-auto sm:max-h-[90dvh] sm:rounded-3xl sm:border sm:border-white/10"
    >
      <div className="flex min-h-full flex-col gap-6 p-5">
        <div className="flex items-center gap-3">
          <HabitIcon icon={routine.icon} size={36} />
          <h2
            id="routine-player-title"
            className="min-w-0 flex-1 truncate text-lg font-bold"
          >
            {routine.name}
          </h2>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Close routine"
            onClick={() => dialog.current?.close()}
          >
            <span aria-hidden="true">✕</span>
          </Button>
        </div>

        {/* Progress: one segment per step. */}
        <ol aria-hidden="true" className="flex gap-1">
          {steps.map((s, i) => (
            <li
              key={s.habitId}
              className={
                i < index
                  ? results[i] === "done" || results[i] === "already"
                    ? "bg-cyan h-1.5 flex-1 rounded-full"
                    : results[i] === undefined
                      ? "bg-surface-2 h-1.5 flex-1 rounded-full"
                      : "h-1.5 flex-1 rounded-full bg-white/30"
                  : i === index
                    ? "bg-cyan/50 h-1.5 flex-1 rounded-full"
                    : "bg-surface-2 h-1.5 flex-1 rounded-full"
              }
            />
          ))}
        </ol>

        {finished ? (
          <div
            className="flex flex-1 flex-col items-center justify-center gap-4 text-center"
            data-testid="routine-finished"
          >
            <HabitIcon icon="check" size={88} />
            <p className="text-2xl font-bold">Routine complete</p>
            <dl className="grid w-full grid-cols-3 gap-2 text-sm">
              <div className="bg-surface rounded-xl p-3">
                <dt className="text-muted">Done</dt>
                <dd className="text-xl font-bold">
                  {count("done") + count("already")}
                </dd>
              </div>
              <div className="bg-surface rounded-xl p-3">
                <dt className="text-muted">Skipped</dt>
                <dd className="text-xl font-bold">
                  {count("skipped") + count("not_today")}
                </dd>
              </div>
              <div className="bg-surface rounded-xl p-3">
                <dt className="text-muted">Points</dt>
                <dd className="text-xl font-bold">+{points}</dd>
              </div>
            </dl>
            <p className="text-muted text-sm">
              Streak: {plural(streak, "day")}
            </p>
            <Button size="lg" onClick={() => dialog.current?.close()}>
              Back to Today
            </Button>
          </div>
        ) : step ? (
          <div className="flex flex-1 flex-col items-center gap-5 text-center">
            <p className="text-muted text-sm" aria-live="polite">
              Step {index + 1} of {steps.length}
            </p>
            <HabitIcon icon={step.icon} size={112} />
            <div>
              <p className="text-2xl font-bold">{step.title}</p>
              <p className="text-muted">{stepDetail(step)}</p>
              {habit && habit.target > 1 && !blocked ? (
                <p className="text-muted text-sm">
                  {habit.done} of {habit.target} done today
                </p>
              ) : null}
            </div>

            {step.durationSeconds !== null && !blocked ? (
              // Keyed per step, so each step's timer starts fresh.
              <StepTimer
                key={`timer-${index}`}
                seconds={step.durationSeconds}
              />
            ) : null}

            {step.substeps.length > 0 && !blocked ? (
              // Keyed per step, so ticks start clear on each step.
              <SubstepList
                key={`subs-${index}`}
                title={step.title}
                items={step.substeps}
              />
            ) : null}

            {blocked ? (
              <p className="text-muted" role="status">
                {blocked === "already"
                  ? "Already done today."
                  : "Not on today's list, so it can't be completed today."}
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="text-danger text-sm">
                {error}
              </p>
            ) : null}

            <div className="mt-auto flex w-full gap-3">
              {blocked ? (
                <Button
                  size="lg"
                  className="flex-1"
                  onClick={() => next(blocked)}
                >
                  Next
                </Button>
              ) : (
                <>
                  <Button
                    size="lg"
                    variant="secondary"
                    className="flex-1"
                    onClick={() => next("skipped")}
                    disabled={saving}
                  >
                    Skip
                  </Button>
                  <Button
                    size="lg"
                    className="flex-1"
                    onClick={done}
                    disabled={saving}
                    aria-label={`Done: ${step.title}`}
                  >
                    {saving ? "Saving…" : "Done"}
                  </Button>
                </>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </dialog>
  );
}

/** A countdown that only guides: it never completes or blocks a step. */
function StepTimer({ seconds }: { seconds: number }) {
  const [left, setLeft] = useState(seconds);
  const [running, setRunning] = useState(false);
  const ticking = running && left > 0;
  useEffect(() => {
    if (!ticking) return;
    const t = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [ticking]);
  return (
    <div className="flex flex-col items-center gap-2">
      <p
        className="font-mono text-5xl font-bold tabular-nums"
        role="timer"
        aria-label={`${clock(left)} left`}
      >
        {clock(left)}
      </p>
      <Button
        variant="secondary"
        onClick={() => setRunning((r) => !r)}
        disabled={left === 0}
      >
        {left === 0 ? "Time's up" : ticking ? "Pause timer" : "Start timer"}
      </Button>
    </div>
  );
}

/**
 * A step's sub-steps as a tick list. Ticks are a guide for this run only:
 * nothing is saved, and Done works with any of them left.
 */
function SubstepList({ title, items }: { title: string; items: string[] }) {
  const [ticked, setTicked] = useState<boolean[]>(() => items.map(() => false));
  const left = ticked.filter((t) => !t).length;
  return (
    <fieldset className="w-full text-left">
      <legend className="text-muted mb-2 text-sm">
        {title}:{" "}
        {left === 0
          ? "all sub-steps ticked"
          : `${left} of ${items.length} to go`}
      </legend>
      <ul className="flex flex-col gap-1">
        {items.map((text, k) => (
          <li key={k}>
            <label className="bg-surface flex min-h-11 items-center gap-3 rounded-xl px-3 py-2">
              <input
                type="checkbox"
                checked={ticked[k] ?? false}
                onChange={(e) =>
                  setTicked((t) =>
                    t.map((x, j) => (j === k ? e.target.checked : x)),
                  )
                }
                className="accent-cyan size-5 shrink-0"
              />
              <span className={ticked[k] ? "text-muted line-through" : ""}>
                {text}
              </span>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
