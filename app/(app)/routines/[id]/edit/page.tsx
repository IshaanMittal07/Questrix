import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { RoutineForm } from "@/components/routines/RoutineForm";
import { Card } from "@/components/ui/Card";
import { listActiveHabits } from "@/lib/habits/queries";
import { getRoutine } from "@/lib/routines/queries";

export const metadata: Metadata = { title: "Edit routine" };

async function EditRoutineContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [routine, habits] = await Promise.all([
    getRoutine(id.toLowerCase()),
    listActiveHabits(),
  ]);
  if (!routine) notFound();
  return (
    <RoutineForm
      initial={routine}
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

export default function EditRoutinePage(
  props: PageProps<"/routines/[id]/edit">,
) {
  return (
    <div className="flex flex-col gap-4">
      <Link
        href="/today"
        className="text-muted min-h-11 self-start py-2 text-sm"
      >
        ← Today
      </Link>
      <h1 className="text-2xl font-bold tracking-wider uppercase">
        Edit routine
      </h1>
      {/* params are runtime data under cacheComponents: read them in Suspense. */}
      <Suspense fallback={<Card className="h-80 animate-pulse" />}>
        <EditRoutineContent params={props.params} />
      </Suspense>
    </div>
  );
}
