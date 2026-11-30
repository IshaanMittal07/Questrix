"use client";

import { useState } from "react";

import { HabitIcon } from "@/components/icons/HabitIcon";
import { CATEGORY_LABELS } from "@/lib/habits/display";
import {
  HABIT_ICON_CATEGORIES,
  ICON_ART,
  iconsInCategory,
  type HabitIconKey,
  type IconCategory,
} from "@/lib/habits/icon-art";

type Props = {
  /** Used for ids and the radio group's name. */
  id: string;
  value: HabitIconKey;
  onChange: (icon: HabitIconKey) => void;
  /** Its icons are shown first; the rest fold under "All icons". */
  category: IconCategory;
  invalid?: boolean;
  describedBy?: string;
};

/**
 * Pick one icon from the Questrix set (#121). A single native radio group,
 * so arrow keys move through it and the selection is announced; the badges
 * are decorative and each option is named by its label.
 */
export function IconPicker({
  id,
  value,
  onChange,
  category,
  invalid,
  describedBy,
}: Props) {
  const option = (k: HabitIconKey) => (
    <label
      key={k}
      title={ICON_ART[k].label}
      className="has-[:checked]:border-cyan has-[:checked]:bg-surface-2 has-[:focus-visible]:outline-cyan flex size-12 cursor-pointer items-center justify-center rounded-xl border border-transparent has-[:focus-visible]:outline-2"
    >
      <input
        type="radio"
        // The picked option holds the field's id, so a form can focus it.
        id={value === k ? id : undefined}
        name={`${id}-icon`}
        value={k}
        checked={value === k}
        onChange={() => onChange(k)}
        className="sr-only"
      />
      <HabitIcon icon={k} size={40} />
      <span className="sr-only">{ICON_ART[k].label}</span>
    </label>
  );
  const others = HABIT_ICON_CATEGORIES.filter((c) => c !== category);
  // Decided once: later picks mustn't collapse the section under the user.
  const [openAtFirst] = useState(ICON_ART[value].category !== category);

  return (
    <fieldset
      className="flex flex-col gap-2"
      data-invalid={invalid || undefined}
      aria-describedby={describedBy}
    >
      <legend className="mb-1 text-sm font-semibold">
        Icon{" "}
        <span className="text-muted font-normal">
          · {ICON_ART[value].label}
        </span>
      </legend>
      <div className="flex flex-wrap gap-1" data-testid="icon-picker-category">
        {iconsInCategory(category).map(option)}
      </div>
      <details open={openAtFirst || undefined}>
        <summary className="text-cyan min-h-11 cursor-pointer py-2 text-sm font-semibold">
          All icons
        </summary>
        <div className="flex flex-col gap-3">
          {others.map((c) => (
            <div key={c}>
              <p className="text-muted mb-1 text-xs font-semibold">
                {CATEGORY_LABELS[c]}
              </p>
              <div className="flex flex-wrap gap-1">
                {iconsInCategory(c).map(option)}
              </div>
            </div>
          ))}
        </div>
      </details>
    </fieldset>
  );
}
