// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  CATEGORY_DEFAULT_ICON,
  CATEGORY_TINT,
  HABIT_ICON_CATEGORIES,
  HABIT_ICON_KEYS,
  ICON_ART,
  iconsInCategory,
  isHabitIconKey,
} from "@/lib/habits/icon-art";
import { HABIT_TEMPLATES } from "@/lib/habits/templates";
import { ROUTINE_TEMPLATES } from "@/lib/routines/templates";
import { Constants } from "@/lib/supabase/types";

const MIGRATION = path.join(
  process.cwd(),
  "supabase/migrations/20261202000100_icons_and_routines.sql",
);
const sql = readFileSync(MIGRATION, "utf8");

/** The quoted strings inside one SQL function's body. */
function sqlFunctionBody(name: string) {
  const start = sql.indexOf(`create function public.${name}(`);
  expect(start, `${name} is in the migration`).toBeGreaterThanOrEqual(0);
  const open = sql.indexOf("$$", start);
  const close = sql.indexOf("$$", open + 2);
  return sql.slice(open + 2, close);
}

describe("ICON_ART", () => {
  it("has 42 icons", () => {
    expect(HABIT_ICON_KEYS).toHaveLength(42);
    expect(new Set(HABIT_ICON_KEYS).size).toBe(42);
  });

  it.each(HABIT_ICON_KEYS)(
    "%s has paths, a label and a known category",
    (k) => {
      const art = ICON_ART[k];
      expect(k).toMatch(/^[a-z_]{1,32}$/);
      expect(art.label.trim()).not.toBe("");
      expect(HABIT_ICON_CATEGORIES).toContain(art.category);
      expect(art.paths.length).toBeGreaterThan(0);
      for (const d of art.paths) {
        // Plain SVG path data only: commands, numbers and separators.
        expect(d).toMatch(/^M[0-9MmLlHhVvCcSsQqTtAaZz .,-]+$/);
      }
    },
  );

  it("gives every icon a unique label", () => {
    const labels = HABIT_ICON_KEYS.map((k) => ICON_ART[k].label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("puts every category's icons in iconsInCategory, in set order", () => {
    const all = HABIT_ICON_CATEGORIES.flatMap((c) => iconsInCategory(c));
    expect([...all].sort()).toEqual([...HABIT_ICON_KEYS].sort());
    for (const c of HABIT_ICON_CATEGORIES) {
      const keys = iconsInCategory(c);
      expect(keys.length, c).toBeGreaterThan(0);
      expect(keys).toEqual(HABIT_ICON_KEYS.filter((k) => keys.includes(k)));
      for (const k of keys) expect(ICON_ART[k].category).toBe(c);
    }
  });

  it("has a tint for every category", () => {
    for (const c of HABIT_ICON_CATEGORIES) {
      expect(CATEGORY_TINT[c]).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("covers exactly the database's habit categories", () => {
    expect([...HABIT_ICON_CATEGORIES].sort()).toEqual(
      [...Constants.public.Enums.habit_category].sort(),
    );
  });
});

describe("CATEGORY_DEFAULT_ICON", () => {
  it.each(HABIT_ICON_CATEGORIES)(
    "%s defaults to a valid key from its own category",
    (c) => {
      const k = CATEGORY_DEFAULT_ICON[c];
      expect(isHabitIconKey(k)).toBe(true);
      expect(ICON_ART[k].category).toBe(c);
    },
  );

  it("matches habit_icon_default() in the migration", () => {
    const body = sqlFunctionBody("habit_icon_default");
    const pairs = Object.fromEntries(
      [...body.matchAll(/when '([a-z_]+)' then '([a-z_]+)'/g)].map((m) => [
        m[1],
        m[2],
      ]),
    );
    const otherwise = body.match(/else '([a-z_]+)'/)?.[1];
    for (const c of HABIT_ICON_CATEGORIES) {
      expect(pairs[c] ?? otherwise, c).toBe(CATEGORY_DEFAULT_ICON[c]);
    }
  });
});

describe("isHabitIconKey", () => {
  it.each(HABIT_ICON_KEYS)("accepts %s", (k) => {
    expect(isHabitIconKey(k)).toBe(true);
  });

  it.each([
    "",
    "Run",
    " run",
    "run ",
    "toString",
    "constructor",
    "__proto__",
    "hasOwnProperty",
    String.fromCodePoint(0x1f3c3),
    null,
    undefined,
    42,
    {},
    ["run"],
  ])("refuses %o", (v) => {
    expect(isHabitIconKey(v)).toBe(false);
  });
});

describe("habit_icon_keys() parity", () => {
  it("lists exactly HABIT_ICON_KEYS, in the same order", () => {
    const body = sqlFunctionBody("habit_icon_keys");
    const keys = [...body.matchAll(/'([^']*)'/g)].map((m) => m[1]);
    expect(keys).toEqual([...HABIT_ICON_KEYS]);
  });

  it("maps every emoji only to known keys", () => {
    const body = sqlFunctionBody("habit_icon_normalize");
    const mapped = [
      ...body.matchAll(/\(U&'\\\+[0-9A-F]{6}', '([a-z_]+)'\)/g),
    ].map((m) => m[1]);
    expect(mapped.length).toBeGreaterThan(30);
    for (const k of mapped) expect(isHabitIconKey(k), k).toBe(true);
  });
});

describe("templates use the set", () => {
  it.each(HABIT_TEMPLATES.map((t) => [t.key, t.icon]))(
    "habit template %s uses a key (%s)",
    (_, icon) => {
      expect(isHabitIconKey(icon)).toBe(true);
    },
  );

  it.each(ROUTINE_TEMPLATES.map((t) => [t.key, t.icon]))(
    "routine template %s uses a key (%s)",
    (_, icon) => {
      expect(isHabitIconKey(icon)).toBe(true);
    },
  );
});
