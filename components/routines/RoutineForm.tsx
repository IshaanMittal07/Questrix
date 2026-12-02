"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";

import { HabitIcon } from "@/components/icons/HabitIcon";
import { IconPicker } from "@/components/icons/IconPicker";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { ICON_ART, type HabitIconKey } from "@/lib/habits/icon-art";
import { cleanHabitText } from "@/lib/habits/limits";
import { saveRoutine } from "@/lib/routines/actions";
import {
  ROUTINE_TEMPLATES,
  suggestSteps,
  type RoutineTemplate,
} from "@/lib/routines/templates";
import {
  ALL_DAYS,
  ROUTINE_LIMITS,
  type RoutineView,
} from "@/lib/routines/types";

/** An active habit the user can add as a step. */
export type StepChoice = {
  id: string;
  title: string;
  icon: string;
  category: string;
  template_key: string | null;
};

type Step = {
  habitId: string;
  durationSeconds: number | null;
  substeps: string[];
};

const DURATIONS = [
  0, 60, 120, 300, 600, 900, 1200, 1500, 1800, 2700, 3000, 3600,
];
const durationLabel = (s: number) =>
  s === 0
    ? "No timer"
    : s < 60
      ? `${s} s`
      : s % 60 === 0
        ? `${s / 60} min`
        : `${Math.floor(s / 60)} min ${s % 60} s`;
/** The list, plus a saved value that isn't on it, so the select shows it. */
const durationOptions = (current: number) =>
  DURATIONS.includes(current)
    ? DURATIONS
    : [...DURATIONS, current].sort((a, b) => a - b);

const DAY_NAMES = [
  ["Su", "Sunday"],
  ["Mo", "Monday"],
  ["Tu", "Tuesday"],
  ["We", "Wednesday"],
  ["Th", "Thursday"],
  ["Fr", "Friday"],
  ["Sa", "Saturday"],
] as const;

type Props = {
  habits: StepChoice[];
  initial?: RoutineView;
};

/**
 * Create or edit a routine (#121): pick a template to start from (create
 * only), name it, give it an icon, and order the steps from active habits.
 * Templates only suggest existing habits; they never create habits. An
 * optional reminder has a time and the weekdays it fires on.
 * save_routine re-checks everything.
 */
export function RoutineForm({ habits, initial }: Props) {
  const router = useRouter();
  const id = useId();
  const fid = (n: string) => `${id}-${n}`;
  const [name, setName] = useState(initial?.name ?? "");
  const [icon, setIcon] = useState<HabitIconKey>(initial?.icon ?? "sun");
  // Which icons the picker shows first. Set by a template, never by picking:
  // otherwise the picked radio would jump rows and lose focus.
  const [iconGroup, setIconGroup] = useState(
    ICON_ART[initial?.icon ?? "sun"].category,
  );
  const [templateKey, setTemplateKey] = useState<string | null>(
    initial?.templateKey ?? null,
  );
  const [steps, setSteps] = useState<Step[]>(
    initial?.steps.map((s) => ({
      habitId: s.habitId,
      durationSeconds: s.durationSeconds,
      substeps: s.substeps,
    })) ?? [],
  );
  const [adding, setAdding] = useState("");
  const [remind, setRemind] = useState(initial?.reminderTime != null);
  const [reminderTime, setReminderTime] = useState(
    initial?.reminderTime ?? "08:00",
  );
  const [reminderDays, setReminderDays] = useState<number[]>(
    initial?.reminderDays.length ? initial.reminderDays : [...ALL_DAYS],
  );
  const [error, setError] = useState<{ message: string; field?: string }>();
  const [notice, setNotice] = useState("");
  const [pending, startTransition] = useTransition();

  const byId = new Map(habits.map((h) => [h.id, h]));
  const available = habits.filter(
    (h) => !steps.some((s) => s.habitId === h.id),
  );
  const full = steps.length >= ROUTINE_LIMITS.stepsMax;

  function pickTemplate(t: RoutineTemplate) {
    setTemplateKey(t.key);
    setName(t.name);
    setIcon(t.icon);
    setIconGroup(ICON_ART[t.icon].category);
    const suggested = suggestSteps(t, habits);
    setSteps(
      suggested.map((x) => ({
        habitId: x.habit.id,
        durationSeconds: x.durationSeconds,
        substeps: [],
      })),
    );
    setError(undefined);
    setNotice(
      suggested.length > 0
        ? `Filled in from ${t.name} with ${suggested.length} of your habits. Reorder or remove any.`
        : `Filled in from ${t.name}. None of your habits match yet: add steps below, or add habits first.`,
    );
  }

  function move(i: number, by: -1 | 1) {
    setSteps((list) => {
      const next = [...list];
      const [s] = next.splice(i, 1);
      next.splice(i + by, 0, s);
      return next;
    });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    setError(undefined);
    startTransition(async () => {
      try {
        const res = await saveRoutine(initial?.id ?? null, {
          name,
          icon,
          template_key: templateKey,
          steps: steps.map((s) => ({
            habit_id: s.habitId,
            duration_seconds: s.durationSeconds,
            // Blank rows are dropped rather than rejected.
            substeps: s.substeps.filter((x) => cleanHabitText(x) !== ""),
          })),
          reminder_time: remind ? reminderTime : null,
          // Kept with the reminder off, unless hidden and empty.
          reminder_days:
            remind || reminderDays.length > 0
              ? [...reminderDays].sort((a, b) => a - b)
              : [...ALL_DAYS],
        });
        if (res.ok) {
          router.push("/today");
          return;
        }
        setError({ message: res.error, field: res.field });
        document
          .getElementById(
            fid(
              res.field === "steps"
                ? "add"
                : res.field?.startsWith("reminder")
                  ? "remind"
                  : "name",
            ),
          )
          ?.focus();
      } catch {
        setError({ message: "Couldn't reach the server. Try again." });
      }
    });
  }

  return (
    <div className="flex flex-col gap-6">
      {initial ? null : (
        <section
          aria-labelledby={fid("templates")}
          className="flex flex-col gap-2"
        >
          <h2 id={fid("templates")} className="text-base font-bold">
            Start from a template
          </h2>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {ROUTINE_TEMPLATES.map((t) => (
              <li key={t.key}>
                <button
                  type="button"
                  onClick={() => pickTemplate(t)}
                  aria-pressed={templateKey === t.key}
                  className={cn(
                    "bg-surface flex min-h-14 w-full items-center gap-3 rounded-2xl border px-3 py-2 text-left",
                    templateKey === t.key ? "border-cyan" : "border-white/8",
                  )}
                >
                  <HabitIcon icon={t.icon} size={36} />
                  <span className="min-w-0">
                    <span className="block font-semibold">{t.name}</span>
                    <span className="text-muted block text-sm">{t.blurb}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p role="status" aria-live="polite" className="text-muted text-sm">
            {notice}
          </p>
        </section>
      )}

      <form onSubmit={submit} noValidate className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <label htmlFor={fid("name")} className="text-sm font-semibold">
            Name
          </label>
          <input
            id={fid("name")}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={ROUTINE_LIMITS.nameMax * 2}
            autoComplete="off"
            placeholder="e.g. Morning reset"
            aria-invalid={error?.field === "name" || undefined}
            aria-describedby={
              error?.field === "name" ? fid("error") : undefined
            }
            className="bg-surface-2 text-text min-h-12 w-full rounded-xl border border-white/10 px-3"
          />
        </div>

        <IconPicker
          id={fid("icon")}
          value={icon}
          onChange={setIcon}
          category={iconGroup}
        />

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-semibold">
            Steps{" "}
            <span className="text-muted font-normal">· {steps.length}</span>
          </legend>
          {steps.length === 0 ? (
            <p className="text-muted text-sm">
              No steps yet. Add habits below, in the order you do them.
            </p>
          ) : (
            <ol className="flex flex-col gap-2" data-testid="routine-steps">
              {steps.map((s, i) => {
                const h = byId.get(s.habitId);
                const title = h?.title ?? "Archived habit";
                return (
                  <li
                    key={s.habitId}
                    className="bg-surface flex flex-wrap items-center gap-2 rounded-2xl border border-white/8 p-2"
                  >
                    <span className="text-muted w-5 text-center text-sm tabular-nums">
                      {i + 1}
                    </span>
                    <HabitIcon icon={h?.icon} size={36} />
                    <span className="min-w-0 flex-1 truncate">{title}</span>
                    <label className="sr-only" htmlFor={fid(`dur-${i}`)}>
                      Timer for {title}
                    </label>
                    <select
                      id={fid(`dur-${i}`)}
                      value={s.durationSeconds ?? 0}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setSteps((list) =>
                          list.map((x, j) =>
                            j === i
                              ? { ...x, durationSeconds: v === 0 ? null : v }
                              : x,
                          ),
                        );
                      }}
                      className="bg-surface-2 min-h-11 rounded-xl border border-white/10 px-2 text-sm"
                    >
                      {durationOptions(s.durationSeconds ?? 0).map((d) => (
                        <option key={d} value={d}>
                          {durationLabel(d)}
                        </option>
                      ))}
                    </select>
                    <span className="flex">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Move ${title} up`}
                        disabled={i === 0}
                        onClick={() => move(i, -1)}
                      >
                        <span aria-hidden="true">↑</span>
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Move ${title} down`}
                        disabled={i === steps.length - 1}
                        onClick={() => move(i, 1)}
                      >
                        <span aria-hidden="true">↓</span>
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${title}`}
                        onClick={() =>
                          setSteps((list) => list.filter((_, j) => j !== i))
                        }
                      >
                        <span aria-hidden="true">✕</span>
                      </Button>
                    </span>
                    <SubstepEditor
                      id={fid(`sub-${i}`)}
                      title={title}
                      value={s.substeps}
                      onChange={(substeps) =>
                        setSteps((list) =>
                          list.map((x, j) =>
                            j === i ? { ...x, substeps } : x,
                          ),
                        )
                      }
                    />
                  </li>
                );
              })}
            </ol>
          )}
          {habits.length === 0 ? (
            <p className="text-muted text-sm">
              You have no active habits.{" "}
              <Link href="/habits/new" className="text-cyan underline">
                Add a habit
              </Link>{" "}
              first.
            </p>
          ) : (
            <div className="flex gap-2">
              <label htmlFor={fid("add")} className="sr-only">
                Habit to add
              </label>
              <select
                id={fid("add")}
                value={adding}
                onChange={(e) => setAdding(e.target.value)}
                disabled={full || available.length === 0}
                className="bg-surface-2 min-h-11 min-w-0 flex-1 rounded-xl border border-white/10 px-2"
              >
                <option value="">
                  {full
                    ? "This routine is full"
                    : available.length === 0
                      ? "Every habit is a step"
                      : "Choose a habit…"}
                </option>
                {available.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.title}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                variant="secondary"
                disabled={!adding || full}
                onClick={() => {
                  setSteps((list) => [
                    ...list,
                    { habitId: adding, durationSeconds: null, substeps: [] },
                  ]);
                  setAdding("");
                }}
              >
                Add step
              </Button>
            </div>
          )}
        </fieldset>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-semibold">Reminder</legend>
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <input
              id={fid("remind")}
              type="checkbox"
              checked={remind}
              onChange={(e) => setRemind(e.target.checked)}
              className="accent-cyan size-5"
            />
            Remind me to start this routine
          </label>
          {remind ? (
            <>
              <label htmlFor={fid("time")} className="sr-only">
                Reminder time
              </label>
              <input
                id={fid("time")}
                type="time"
                required
                value={reminderTime}
                onChange={(e) => setReminderTime(e.target.value)}
                aria-invalid={error?.field === "reminder_time" || undefined}
                className="bg-surface-2 text-text min-h-12 w-full rounded-xl border border-white/10 px-3"
              />
              <div
                role="group"
                aria-label="Reminder days"
                className="grid grid-cols-7 gap-1"
              >
                {ALL_DAYS.map((d) => {
                  const on = reminderDays.includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={on}
                      aria-label={DAY_NAMES[d][1]}
                      onClick={() =>
                        setReminderDays((list) =>
                          on ? list.filter((x) => x !== d) : [...list, d],
                        )
                      }
                      className="bg-surface-2 aria-pressed:bg-cyan aria-pressed:text-bg h-11 w-full rounded-full border border-white/10 text-xs font-semibold"
                    >
                      {DAY_NAMES[d][0]}
                    </button>
                  );
                })}
              </div>
              {/* Always mounted, so the live region announces the hint. */}
              <p role="status" className="text-muted text-sm">
                {reminderDays.length === 0
                  ? "Pick at least one day for the reminder."
                  : null}
              </p>
            </>
          ) : null}
        </fieldset>

        {error ? (
          <p id={fid("error")} role="alert" className="text-danger text-sm">
            {error.message}
          </p>
        ) : null}

        <Button type="submit" size="lg" disabled={pending}>
          {pending ? "Saving…" : initial ? "Save routine" : "Create routine"}
        </Button>
      </form>
    </div>
  );
}

/**
 * A step's sub-steps (20261204000100): short guides the player shows as a
 * tick list. Collapsed until there are some, so a plain step stays one row.
 */
function SubstepEditor({
  id,
  title,
  value,
  onChange,
}: {
  id: string;
  title: string;
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const full = value.length >= ROUTINE_LIMITS.substepsMax;

  function add() {
    if (full) return;
    onChange([...value, ""]);
    // Focus the new row once it renders.
    requestAnimationFrame(() =>
      document.getElementById(`${id}-${value.length}`)?.focus(),
    );
  }

  return (
    <div className="flex basis-full flex-col gap-1 pl-7">
      {value.length > 0 ? (
        <ul
          aria-label={`Sub-steps for ${title}`}
          className="flex flex-col gap-1"
        >
          {value.map((text, k) => (
            <li key={k} className="flex items-center gap-1">
              <label htmlFor={`${id}-${k}`} className="sr-only">
                Sub-step {k + 1} for {title}
              </label>
              <input
                id={`${id}-${k}`}
                value={text}
                maxLength={ROUTINE_LIMITS.substepMax}
                autoComplete="off"
                placeholder="e.g. Cleanse"
                onChange={(e) =>
                  onChange(value.map((x, j) => (j === k ? e.target.value : x)))
                }
                onKeyDown={(e) => {
                  // Enter adds the next row instead of submitting the form.
                  if (e.key === "Enter") {
                    e.preventDefault();
                    add();
                  }
                }}
                className="bg-surface-2 text-text min-h-11 min-w-0 flex-1 rounded-xl border border-white/10 px-3 text-sm"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Remove sub-step ${k + 1} from ${title}`}
                onClick={() => onChange(value.filter((_, j) => j !== k))}
              >
                <span aria-hidden="true">✕</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <button
        type="button"
        onClick={add}
        disabled={full}
        aria-label={
          full
            ? `${title}: ${ROUTINE_LIMITS.substepsMax} sub-steps (the most)`
            : `Add sub-step to ${title}`
        }
        className="text-cyan min-h-11 self-start text-sm font-semibold disabled:opacity-50"
      >
        {full
          ? `${ROUTINE_LIMITS.substepsMax} sub-steps (the most)`
          : "+ Add sub-step"}
      </button>
    </div>
  );
}
