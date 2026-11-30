"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { RoutineCard } from "@/components/routines/RoutineCard";
import { deleteRoutine, duplicateRoutine } from "@/lib/routines/actions";
import type { RoutineView } from "@/lib/routines/types";

/**
 * The Routines section at the top of Today (#121): a "+" to create one, and
 * a card per routine. Starting one is handed to TodayView, which owns the
 * player so completions share Today's state.
 */
export function RoutinesSection({
  routines,
  onStart,
}: {
  routines: RoutineView[];
  onStart: (r: RoutineView) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  function run(
    label: string,
    action: () => Promise<{ ok: true } | { ok: false; error: string }>,
  ) {
    setError("");
    startTransition(async () => {
      try {
        const res = await action();
        if (res.ok) setStatus(label);
        else setError(res.error);
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  return (
    <section aria-labelledby="routines-title" className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h2 id="routines-title" className="text-lg font-bold">
          Routines
        </h2>
        {routines.length > 0 ? (
          <Link
            href="/routines/new"
            aria-label="New routine"
            className="text-cyan grid size-11 place-items-center rounded-xl border border-white/10 text-2xl"
          >
            <span aria-hidden="true">+</span>
          </Link>
        ) : null}
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {status}
      </p>
      {error ? (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      ) : null}
      {routines.length === 0 ? (
        <Link
          href="/routines/new"
          className="bg-surface flex min-h-16 items-center gap-3 rounded-2xl border border-dashed border-white/15 p-4"
        >
          <span
            aria-hidden="true"
            className="text-cyan grid size-10 place-items-center rounded-xl border border-white/10 text-2xl"
          >
            +
          </span>
          <span>
            <span className="block font-semibold">Create a routine</span>
            <span className="text-muted block text-sm">
              Group habits into steps you run in order, like a morning reset.
            </span>
          </span>
        </Link>
      ) : (
        <ul className="flex flex-col gap-3">
          {routines.map((r) => (
            <li key={r.id}>
              <RoutineCard
                routine={r}
                busy={pending}
                onStart={() => onStart(r)}
                onDuplicate={() =>
                  run(`Duplicated ${r.name}.`, () => duplicateRoutine(r.id))
                }
                onDelete={() =>
                  run(`Deleted ${r.name}.`, () => deleteRoutine(r.id))
                }
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
