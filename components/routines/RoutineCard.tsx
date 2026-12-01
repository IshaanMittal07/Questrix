"use client";

import Link from "next/link";
import { useId, useState } from "react";

import { HabitIcon } from "@/components/icons/HabitIcon";
import { Button } from "@/components/ui/Button";
import { plural } from "@/lib/format";
import {
  describeReminder,
  stepDetail,
  type RoutineView,
} from "@/lib/routines/types";

const SHOWN = 3;

type Props = {
  routine: RoutineView;
  onStart: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  busy?: boolean;
};

/**
 * One routine on Today (#121): its name and step count, the first three
 * steps, "and N more", Start, and a menu to edit, duplicate or delete.
 */
export function RoutineCard({
  routine: r,
  onStart,
  onDuplicate,
  onDelete,
  busy,
}: Props) {
  const id = useId();
  const [confirming, setConfirming] = useState(false);
  const more = r.steps.length - SHOWN;
  const reminder = describeReminder(r);

  return (
    <article
      aria-labelledby={`${id}-name`}
      data-routine={r.id}
      className="bg-surface flex flex-col gap-3 rounded-2xl border border-white/8 p-4"
    >
      <div className="flex items-start gap-3">
        <HabitIcon icon={r.icon} size={36} className="shrink-0" />
        <div className="min-w-0 flex-1">
          <h3 id={`${id}-name`} className="truncate text-base font-bold">
            {r.name}
          </h3>
          <p className="text-muted text-sm">{plural(r.steps.length, "step")}</p>
          {reminder ? (
            <p className="text-muted text-sm">
              <span aria-hidden="true">🔔 </span>
              <span className="sr-only">Reminder: </span>
              {reminder}
            </p>
          ) : null}
        </div>
        <details className="relative">
          <summary
            aria-label={`More for ${r.name}`}
            className="text-muted grid size-11 cursor-pointer list-none place-items-center rounded-xl text-xl hover:bg-white/5 [&::-webkit-details-marker]:hidden"
          >
            <span aria-hidden="true">⋮</span>
          </summary>
          <div className="bg-surface-2 absolute right-0 z-10 mt-1 flex w-40 flex-col rounded-xl border border-white/10 p-1 shadow-lg">
            <Link
              href={`/routines/${r.id}/edit`}
              className="min-h-11 content-center rounded-lg px-3 text-sm hover:bg-white/5"
            >
              Edit
            </Link>
            <button
              type="button"
              onClick={onDuplicate}
              disabled={busy}
              className="min-h-11 rounded-lg px-3 text-left text-sm hover:bg-white/5 disabled:opacity-50"
            >
              Duplicate
            </button>
            <button
              type="button"
              onClick={() => setConfirming(true)}
              disabled={busy}
              className="text-danger min-h-11 rounded-lg px-3 text-left text-sm hover:bg-white/5 disabled:opacity-50"
            >
              Delete
            </button>
          </div>
        </details>
      </div>

      {r.steps.length === 0 ? (
        <p className="text-muted text-sm">
          No active steps: their habits were archived.{" "}
          <Link href={`/routines/${r.id}/edit`} className="text-cyan underline">
            Edit the routine
          </Link>
        </p>
      ) : (
        <ol className="flex flex-col gap-2" aria-label={`${r.name} steps`}>
          {r.steps.slice(0, SHOWN).map((s) => (
            <li key={s.habitId} className="flex items-center gap-3">
              <HabitIcon icon={s.icon} size={40} className="shrink-0" />
              <span className="min-w-0">
                <span className="block truncate">{s.title}</span>
                <span className="text-muted block text-sm">
                  {stepDetail(s)}
                </span>
              </span>
            </li>
          ))}
        </ol>
      )}

      {confirming ? (
        <div
          role="group"
          aria-label={`Delete ${r.name}?`}
          className="border-danger/50 flex flex-wrap items-center gap-2 rounded-xl border p-3"
        >
          <p className="flex-1 text-sm">Delete {r.name}? Its habits stay.</p>
          <Button variant="danger" onClick={onDelete} disabled={busy}>
            Delete
          </Button>
          <Button variant="secondary" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted text-sm">
            {more > 0 ? `and ${more} more…` : ""}
          </span>
          <Button
            onClick={onStart}
            disabled={r.steps.length === 0}
            aria-label={`Start ${r.name}`}
          >
            Start
          </Button>
        </div>
      )}
    </article>
  );
}
