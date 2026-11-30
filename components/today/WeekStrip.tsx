import Link from "next/link";

import { cn } from "@/lib/cn";
import {
  describeWeekDay,
  WEEK_DAY_NAMES,
  type WeekDay,
} from "@/lib/today/week";

/**
 * Last week and this week, Sunday first (#121): a filled day kept the streak,
 * a dot means habits were done that didn't count it (checklist only, or
 * habits that joined late), today is outlined.
 */
export function WeekStrip({ days }: { days: WeekDay[] }) {
  if (days.length !== 14) return null;
  return (
    <section
      aria-labelledby="week-strip"
      className="bg-surface flex flex-col gap-2 rounded-2xl border border-white/8 p-4"
    >
      <div className="flex items-baseline justify-between">
        <h2 id="week-strip" className="text-sm font-bold tracking-wide">
          This week and last
        </h2>
        <Link
          href="/profile#activity"
          className="text-cyan min-h-11 content-center text-sm font-semibold"
        >
          View all<span className="sr-only"> activity</span>
        </Link>
      </div>
      <div
        aria-hidden="true"
        className="text-muted grid grid-cols-7 gap-1.5 text-center text-xs"
      >
        {WEEK_DAY_NAMES.map(([short]) => (
          <span key={short}>{short}</span>
        ))}
      </div>
      <ol className="grid grid-cols-7 gap-1.5" data-testid="week-strip">
        {days.map((d) => (
          <li
            key={d.date}
            data-state={d.state}
            data-today={d.today || undefined}
            className={cn(
              "relative grid aspect-square place-items-center rounded-xl text-sm tabular-nums",
              d.state === "counted"
                ? "bg-cyan/25 text-text font-semibold"
                : "bg-surface-2",
              d.state === "future" && "text-muted opacity-50",
              d.today && "outline-cyan outline-2 -outline-offset-2",
            )}
          >
            <span aria-hidden="true">{d.day}</span>
            {d.state === "active" ? (
              <span
                aria-hidden="true"
                className="bg-cyan absolute bottom-1 size-1 rounded-full"
              />
            ) : null}
            <span className="sr-only">{describeWeekDay(d)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
