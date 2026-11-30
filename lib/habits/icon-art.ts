/**
 * Questrix's own habit icon set (#121). Each icon is drawn on a 24×24 grid
 * as stroke-only paths: 1.75 stroke, round caps and joins, no fills, so the
 * whole set reads as one hand. Rendered inside a hex badge tinted by the
 * habit's category (components/icons/HabitIcon.tsx).
 *
 * Pure data (no React) so the preview script and tests can read it too.
 */

/** A circle as a path, so every icon is just a list of `d` strings. */
function c(cx: number, cy: number, r: number): string {
  return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
}

export const HABIT_ICON_CATEGORIES = [
  "fitness",
  "health",
  "mind",
  "learning",
  "career",
  "self_care",
  "nutrition",
  "finance",
  "social",
  "other",
] as const;
export type IconCategory = (typeof HABIT_ICON_CATEGORIES)[number];

type IconDef = { label: string; category: IconCategory; paths: string[] };

export const ICON_ART = {
  // ── Fitness ──────────────────────────────────────────────────────────────
  run: {
    label: "Run",
    category: "fitness",
    paths: [
      c(15, 4.5, 1.8),
      "M12.5 8.5 10 13l3.5 2.5L12 21",
      "M10 13l-2 3.5H4.5",
      "M7 10.5l3-2.5h4l2 3.5h3",
    ],
  },
  dumbbell: {
    label: "Weights",
    category: "fitness",
    paths: [
      "M6.5 6.5v11",
      "M17.5 6.5v11",
      "M3.5 9v6",
      "M20.5 9v6",
      "M6.5 12h11",
    ],
  },
  bike: {
    label: "Cycle",
    category: "fitness",
    paths: [
      c(6, 16, 3.5),
      c(18, 16, 3.5),
      "M6 16l3.5-7h6L18 16",
      "M9.5 9l3 7H6",
      "M15.5 9l-1.5-3h2.5",
      "M8 6h3",
    ],
  },
  stretch: {
    label: "Stretch",
    category: "fitness",
    paths: [
      c(12, 4.5, 1.8),
      "M5 8l7 2 7-2",
      "M12 10v5",
      "M12 15l-4 6",
      "M12 15l4 6",
    ],
  },
  walk: {
    label: "Walk",
    category: "fitness",
    paths: [
      c(13, 4.5, 1.8),
      "M12 8l-1.5 6 3 2.5V21",
      "M10.5 14 8 21",
      "M8.5 11.5 11.5 8.5l3 2 2.5 1",
    ],
  },
  // ── Health ───────────────────────────────────────────────────────────────
  pill: {
    label: "Medicine",
    category: "health",
    paths: [
      "M10.5 20a4.95 4.95 0 0 1-7-7l6.5-6.5a4.95 4.95 0 0 1 7 7z",
      "M6.75 9.75l7.5 7.5",
    ],
  },
  heart: {
    label: "Heart health",
    category: "health",
    paths: [
      "M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z",
      "M7.5 12.5h2l1.5-2 2 3.5 1.5-1.5h2",
    ],
  },
  stethoscope: {
    label: "Check-up",
    category: "health",
    paths: [
      "M6 3.5v5a4 4 0 0 0 8 0v-5",
      "M6 3.5H4.5",
      "M14 3.5h1.5",
      "M10 12.5V15a5 5 0 0 0 10 0v-2.5",
      c(20, 10.5, 2),
    ],
  },
  sleep: {
    label: "Sleep",
    category: "health",
    paths: [
      "M3 18.5V6",
      "M3 14.5h18v4",
      "M21 14.5V12a3 3 0 0 0-3-3h-7v5.5",
      c(7, 11.5, 1.8),
    ],
  },
  // ── Mind ─────────────────────────────────────────────────────────────────
  lotus: {
    label: "Meditate",
    category: "mind",
    paths: [
      "M12 20c-4 0-8-2-9-6 3 0 6 1 9 4 3-3 6-4 9-4-1 4-5 6-9 6z",
      "M12 18c-2.5-2.5-3-6 0-11 3 5 2.5 8.5 0 11z",
    ],
  },
  journal: {
    label: "Journal",
    category: "mind",
    paths: [
      "M6 3.5h11a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5H6z",
      "M9.5 3.5v17",
      "M12.5 8h3",
      "M12.5 11h3",
    ],
  },
  gratitude: {
    label: "Gratitude",
    category: "mind",
    paths: [
      "M12 11.5s-3.5-2.1-3.5-4.6A1.9 1.9 0 0 1 12 6a1.9 1.9 0 0 1 3.5.9c0 2.5-3.5 4.6-3.5 4.6z",
      "M3 15h3l3.5 2h4a1.5 1.5 0 0 0 0-3H10",
      "M13.5 17l5-2.5a1.5 1.5 0 0 1 1.5 2.5L14 20H8l-5-1",
    ],
  },
  brain: {
    label: "Think",
    category: "mind",
    paths: [
      "M12 5v14",
      "M12 5a3 3 0 0 0-5.5 1.5A3 3 0 0 0 4.5 11a3 3 0 0 0 1 4.5A3 3 0 0 0 9 19.5a3 3 0 0 0 3-.5",
      "M12 5a3 3 0 0 1 5.5 1.5A3 3 0 0 1 19.5 11a3 3 0 0 1-1 4.5A3 3 0 0 1 15 19.5a3 3 0 0 1-3-.5",
      "M8 10h2",
      "M14 13.5h2",
    ],
  },
  // ── Learning ─────────────────────────────────────────────────────────────
  book: {
    label: "Read",
    category: "learning",
    paths: [
      "M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5z",
      "M12 6.5v13",
    ],
  },
  flashcards: {
    label: "Flashcards",
    category: "learning",
    paths: [
      "M7 7.5h11.5A1.5 1.5 0 0 1 20 9v8.5a1.5 1.5 0 0 1-1.5 1.5H7a1.5 1.5 0 0 1-1.5-1.5V9A1.5 1.5 0 0 1 7 7.5z",
      "M3.5 15.5V6A1.5 1.5 0 0 1 5 4.5h11",
      "M9 13.5h7.5",
    ],
  },
  language: {
    label: "Language",
    category: "learning",
    paths: [
      "M4 5.5h16v10h-9l-4.5 3.5v-3.5H4z",
      "M9.5 13l2.5-5.5 2.5 5.5",
      "M10.4 11h3.2",
    ],
  },
  puzzle: {
    label: "Puzzle",
    category: "learning",
    paths: ["M5 8.5h3.5a2 2 0 1 1 4 0H16V12a2 2 0 1 1 0 4v3.5H5z"],
  },
  // ── Career ───────────────────────────────────────────────────────────────
  briefcase: {
    label: "Work",
    category: "career",
    paths: [
      "M5 8h14a1.5 1.5 0 0 1 1.5 1.5v8.5a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18V9.5A1.5 1.5 0 0 1 5 8z",
      "M9 8V5.5h6V8",
      "M3.5 13h17",
    ],
  },
  target: {
    label: "Goal",
    category: "career",
    paths: [c(12, 12, 8), c(12, 12, 4.5), "M12 12l7-7", "M16.5 4.5v3h3"],
  },
  inbox: {
    label: "Inbox",
    category: "career",
    paths: ["M3.5 13.5 6 5.5h12l2.5 8V19h-17z", "M3.5 13.5H9l1 2h4l1-2h5.5"],
  },
  laptop: {
    label: "Deep work",
    category: "career",
    paths: ["M5.5 6h13v9h-13z", "M3 18.5h18l-2.5-3.5h-13z"],
  },
  // ── Self-care ────────────────────────────────────────────────────────────
  moon: {
    label: "Wind down",
    category: "self_care",
    paths: [
      "M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z",
      "M17 3.5v3",
      "M15.5 5h3",
    ],
  },
  skincare: {
    label: "Skincare",
    category: "self_care",
    paths: [
      "M10 3.5h4v3",
      "M10 3.5v3",
      "M8 9a2.5 2.5 0 0 1 2.5-2.5h3A2.5 2.5 0 0 1 16 9v9.5a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2z",
      "M12 11.5s-1.5 1.7-1.5 2.7a1.5 1.5 0 0 0 3 0c0-1-1.5-2.7-1.5-2.7z",
    ],
  },
  tooth: {
    label: "Teeth",
    category: "self_care",
    paths: [
      "M12 6c-1.5-1.5-6-2.5-6.5 2-.3 3 1 4.5 1.5 7s.5 4.5 1.8 4.5 1.5-4 3.2-4 1.9 4 3.2 4 1.3-2 1.8-4.5 1.8-4 1.5-7C17.9 3.5 13.5 4.5 12 6z",
    ],
  },
  phone_off: {
    label: "Screen break",
    category: "self_care",
    paths: [
      "M8 3.5h8a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5H8A1.5 1.5 0 0 1 6.5 19V5A1.5 1.5 0 0 1 8 3.5z",
      "M11 17.5h2",
      "M3.5 3.5l17 17",
    ],
  },
  // ── Nutrition ────────────────────────────────────────────────────────────
  salad: {
    label: "Eat well",
    category: "nutrition",
    paths: [
      "M3.5 12h17a8.5 8.5 0 0 1-17 0z",
      "M7.5 12a4 4 0 0 1 4-4.5",
      "M12 12c.5-3 2.5-5 5.5-5-.2 2.5-1.5 4.3-3.5 5",
    ],
  },
  water: {
    label: "Water",
    category: "nutrition",
    paths: [
      "M6 4h12l-1.5 16h-9z",
      "M6.5 9h11",
      "M12 12.5s-1.6 1.8-1.6 2.9a1.6 1.6 0 0 0 3.2 0c0-1.1-1.6-2.9-1.6-2.9z",
    ],
  },
  apple: {
    label: "Fruit",
    category: "nutrition",
    paths: [
      "M12 7.5c-2-1.5-7-1.5-7 4.5 0 4.5 3 8.5 5 8.5 1 0 1.5-.5 2-.5s1 .5 2 .5c2 0 5-4 5-8.5 0-6-5-6-7-4.5z",
      "M12 7.5c0-2 1-3.5 2.5-4",
    ],
  },
  no_soda: {
    label: "No soda",
    category: "nutrition",
    paths: ["M8 5h8l.5 2v11.5L16 20H8l-.5-1.5V7z", "M7.5 8.5h9", "M4 4l16 16"],
  },
  // ── Finance ──────────────────────────────────────────────────────────────
  coin: {
    label: "Money",
    category: "finance",
    paths: [
      c(12, 12, 8.5),
      "M14.5 9.5c-.5-1-1.5-1.5-2.5-1.5-1.5 0-2.5.8-2.5 2s1 1.6 2.5 2 2.5.8 2.5 2-1 2-2.5 2c-1 0-2-.5-2.5-1.5",
      "M12 6.5V8",
      "M12 16v1.5",
    ],
  },
  piggy: {
    label: "Save",
    category: "finance",
    paths: [
      "M5 12c0-3 3-5.5 6.5-5.5 2 0 3.6.5 4.8 1.5L19 7v3l1.5 1v3l-2 .5c-.5 1-1.3 1.8-2.5 2.5v2.5h-2.5V18h-4v1.5H7v-3c-1.3-1.2-2-2.8-2-4.5z",
      "M10 6.5c.5-1.3 1.7-2 3-2",
      "M15.5 10.5h.01",
    ],
  },
  wallet: {
    label: "Budget",
    category: "finance",
    paths: [
      "M4 7.5h15a1.5 1.5 0 0 1 1.5 1.5v9.5a1.5 1.5 0 0 1-1.5 1.5H5.5A1.5 1.5 0 0 1 4 18.5V6.5a2 2 0 0 1 2-2h11v3",
      "M20.5 11.5H16a2 2 0 0 0 0 4h4.5",
      "M16.25 13.5h.01",
    ],
  },
  chart: {
    label: "Invest",
    category: "finance",
    paths: ["M4 4v16h16", "M7.5 15.5l4-4.5 3 2.5 5-6", "M16 7.5h3.5V11"],
  },
  // ── Social ───────────────────────────────────────────────────────────────
  chat: {
    label: "Reach out",
    category: "social",
    paths: [
      "M4 5.5h16v10h-9l-5 4v-4H4z",
      "M9 10.5h.01",
      "M12 10.5h.01",
      "M15 10.5h.01",
    ],
  },
  call: {
    label: "Call",
    category: "social",
    paths: [
      "M5 4.5h3.5l1.5 4-2 1.5a10 10 0 0 0 5 5l1.5-2 4 1.5v3.5a1.5 1.5 0 0 1-1.5 1.5C10.5 19.5 4.5 13.5 3.5 6A1.5 1.5 0 0 1 5 4.5z",
    ],
  },
  people: {
    label: "Friends",
    category: "social",
    paths: [
      c(9, 8, 3),
      "M3.5 19.5a5.5 5.5 0 0 1 11 0",
      c(16.5, 9, 2.5),
      "M15.5 14.5a4.5 4.5 0 0 1 5 4.5",
    ],
  },
  gift: {
    label: "Kindness",
    category: "social",
    paths: [
      "M4 9.5h16V13H4z",
      "M5.5 13v7h13v-7",
      "M12 9.5V20",
      "M12 9.5C10.5 6 7 5.5 7 7.5s3 2 5 2c2 0 5 0 5-2s-3.5-1.5-5 2z",
    ],
  },
  // ── Other ────────────────────────────────────────────────────────────────
  broom: {
    label: "Tidy up",
    category: "other",
    paths: [
      "M20 4l-7.5 7.5",
      "M10 9.5l4.5 4.5",
      "M10 9.5 4 15.5 8.5 20l6-6",
      "M6.5 18l2.5-2.5",
    ],
  },
  plant: {
    label: "Plants",
    category: "other",
    paths: [
      "M7.5 14.5h9l-1.3 6H8.8z",
      "M12 14.5V8",
      "M12 10.5c-3.5 0-5-2-5-5 3.5 0 5 2 5 5z",
      "M12 8c0-3 1.5-4.5 5-4.5 0 3-1.5 4.5-5 4.5z",
    ],
  },
  check: {
    label: "To-do",
    category: "other",
    paths: [c(12, 12, 8.5), "M8 12.5l2.7 2.7 5.8-5.7"],
  },
  star: {
    label: "Special",
    category: "other",
    paths: [
      "M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z",
    ],
  },
  sun: {
    label: "Morning",
    category: "other",
    paths: [
      c(12, 12, 4),
      "M12 3v2",
      "M12 19v2",
      "M3 12h2",
      "M19 12h2",
      "M5.6 5.6 7 7",
      "M17 17l1.4 1.4",
      "M5.6 18.4 7 17",
      "M17 7l1.4-1.4",
    ],
  },
} satisfies Record<string, IconDef>;

export type HabitIconKey = keyof typeof ICON_ART;
export const HABIT_ICON_KEYS = Object.keys(ICON_ART) as [
  HabitIconKey,
  ...HabitIconKey[],
];

export function isHabitIconKey(v: unknown): v is HabitIconKey {
  return typeof v === "string" && Object.hasOwn(ICON_ART, v);
}

/** The keys of one category, in the set's order (for the picker). */
export function iconsInCategory(category: IconCategory): HabitIconKey[] {
  return HABIT_ICON_KEYS.filter((k) => ICON_ART[k].category === category);
}

/** Each category's badge colour, from the brand palette. */
export const CATEGORY_TINT: Record<IconCategory, string> = {
  fitness: "#22e5ff",
  health: "#ff4d6d",
  mind: "#8b5cff",
  learning: "#ffb03d",
  career: "#5c8dff",
  self_care: "#ff3dcb",
  nutrition: "#3dffa8",
  finance: "#ffd93d",
  social: "#ff8a3d",
  other: "#9fb4ff",
};

/** The icon a habit gets when none was picked. */
export const CATEGORY_DEFAULT_ICON: Record<IconCategory, HabitIconKey> = {
  fitness: "run",
  health: "heart",
  mind: "lotus",
  learning: "book",
  career: "briefcase",
  self_care: "moon",
  nutrition: "salad",
  finance: "coin",
  social: "chat",
  other: "star",
};

/** A rounded hexagon, the Questrix badge shape, on a 48×48 box. */
export const HEX_BADGE_PATH =
  "M21 3.7a6 6 0 0 1 6 0l12.6 7.3a6 6 0 0 1 3 5.2v14.6a6 6 0 0 1-3 5.2L27 44.3a6 6 0 0 1-6 0L8.4 37a6 6 0 0 1-3-5.2V16.2a6 6 0 0 1 3-5.2z";
