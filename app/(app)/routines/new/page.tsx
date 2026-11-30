import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { RoutineForm } from "@/components/routines/RoutineForm";
import { Card } from "@/components/ui/Card";
import { listActiveHabits } from "@/lib/habits/queries";
import { listRoutines } from "@/lib/routines/queries";
import { ROUTINE_LIMITS } from "@/lib/routines/types";

export const metadata: Metadata = { title: "New routine" };

async function NewRoutineContent() {
  const [habits, routines] = await Promise.all([
    listActiveHabits(),
    listRoutines(),
  ]);
  if (routines.length >= ROUTINE_LIMITS.routinesMax) {
    return (
      <Card>
        <p>
          You have {ROUTINE_LIMITS.routinesMax} routines, the most you can have.
          Delete one on Today to make room.
        </p>
      </Card>
    );
  }
  return (
    <RoutineForm
      habits={habits.map((h) => ({
        id: h.id,
        title: h.title,
        icon: h.icon,
        category: h.category,
        template_key: h.template_key,
      }))}
    />
  );
}

export default function NewRoutinePage() {
  return (
    <div className="flex flex-col gap-4">
      <Link
        href="/today"
        className="text-muted min-h-11 self-start py-2 text-sm"
      >
        ← Today
      </Link>
      <h1 className="text-2xl font-bold tracking-wider uppercase">
        New routine
      </h1>
      <Suspense fallback={<Card className="h-80 animate-pulse" />}>
        <NewRoutineContent />
      </Suspense>
    </div>
  );
}
