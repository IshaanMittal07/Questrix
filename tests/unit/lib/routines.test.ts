// @vitest-environment node
import { describe, expect, it } from "vitest";

import { isHabitIconKey } from "@/lib/habits/icon-art";
import { getTemplate, HABIT_TEMPLATES } from "@/lib/habits/templates";
import {
  getRoutineTemplate,
  ROUTINE_TEMPLATES,
  suggestSteps,
} from "@/lib/routines/templates";
import {
  describeReminder,
  formatClock,
  ROUTINE_LIMITS,
  stepDetail,
  type RoutineStepView,
} from "@/lib/routines/types";
import { routineIdSchema, routineSaveSchema } from "@/lib/validation/routine";

const ID = "3f1c2a4e-8b7d-4c6e-9a1f-2b3c4d5e6f70";
const uuid = (n: number) =>
  `3f1c2a4e-8b7d-4c6e-9a1f-${n.toString(16).padStart(12, "0")}`;

const step = (over: Partial<RoutineStepView> = {}): RoutineStepView => ({
  habitId: "h1",
  title: "Read",
  icon: "book",
  kind: "scheduled",
  targetPerDay: 1,
  durationSeconds: null,
  substeps: [],
  ...over,
});

describe("stepDetail", () => {
  it.each([
    [10, "10 s"],
    [59, "59 s"],
    [60, "1 min"],
    [90, "1 min 30 s"],
    [300, "5 min"],
    [2700, "45 min"],
    [3599, "59 min 59 s"],
    [3600, "60 min"],
  ])("a %d s timer reads %j", (s, text) => {
    expect(stepDetail(step({ durationSeconds: s }))).toBe(text);
  });

  it("falls back to the habit's kind and target", () => {
    expect(stepDetail(step())).toBe("Once a day");
    expect(stepDetail(step({ targetPerDay: 3 }))).toBe(
      `3${String.fromCharCode(0xd7)} a day`,
    );
    expect(stepDetail(step({ kind: "anytime" }))).toBe("Checklist");
    expect(stepDetail(step({ kind: "anytime", targetPerDay: 2 }))).toBe(
      "Checklist",
    );
  });

  it("prefers the timer over the kind", () => {
    expect(
      stepDetail(
        step({ kind: "anytime", targetPerDay: 4, durationSeconds: 600 }),
      ),
    ).toBe("10 min");
  });
});

describe("ROUTINE_TEMPLATES", () => {
  it("have unique slug keys, set icons and real habit templates", () => {
    const keys = ROUTINE_TEMPLATES.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const t of ROUTINE_TEMPLATES) {
      expect(t.key).toMatch(/^[a-z0-9_]{1,40}$/);
      expect(t.name.length).toBeLessThanOrEqual(ROUTINE_LIMITS.nameMax);
      expect(isHabitIconKey(t.icon)).toBe(true);
      for (const k of t.habitTemplates) expect(getTemplate(k), k).toBeDefined();
      for (const [k, s] of Object.entries(t.durations ?? {})) {
        expect(t.habitTemplates, k).toContain(k);
        expect(s).toBeGreaterThanOrEqual(ROUTINE_LIMITS.durationMin);
        expect(s).toBeLessThanOrEqual(ROUTINE_LIMITS.durationMax);
      }
      // Each template is a valid save, as is.
      expect(
        routineSaveSchema.safeParse({
          name: t.name,
          icon: t.icon,
          template_key: t.key,
          steps: [{ habit_id: ID, duration_seconds: null }],
        }).success,
      ).toBe(true);
    }
  });

  it("getRoutineTemplate finds by key", () => {
    expect(getRoutineTemplate("morning")?.name).toBe("Morning reset");
    expect(getRoutineTemplate("nope")).toBeUndefined();
    expect(getRoutineTemplate(null)).toBeUndefined();
    expect(getRoutineTemplate(undefined)).toBeUndefined();
  });
});

describe("suggestSteps", () => {
  type H = { id: string; category: string; template_key: string | null };
  const h = (
    id: string,
    category: string,
    template_key: string | null = null,
  ): H => ({
    id,
    category,
    template_key,
  });
  const morning = getRoutineTemplate("morning")!;
  const workout = getRoutineTemplate("workout")!;

  it("puts habits made from its templates first, in the template's order", () => {
    const habits = [
      h("plan", "career", "plan_top_3"),
      h("water", "nutrition", "drink_water"),
      h("stretch", "fitness", "stretch"),
      h("other", "career"),
    ];
    expect(suggestSteps(morning, habits).map((s) => s.habit.id)).toEqual([
      "water",
      "stretch",
      "plan",
    ]);
  });

  it("then adds habits in its categories, in list order", () => {
    const habits = [
      h("care", "self_care"),
      h("mind", "mind"),
      h("health", "health"),
      h("water", "nutrition", "drink_water"),
    ];
    expect(suggestSteps(morning, habits).map((s) => s.habit.id)).toEqual([
      "water",
      "care",
      "health",
    ]);
  });

  it("never suggests a habit twice", () => {
    const habits = [
      h("s1", "fitness", "stretch"),
      h("s2", "fitness", "stretch"),
      h("w", "fitness", "workout"),
    ];
    const ids = suggestSteps(workout, habits).map((s) => s.habit.id);
    expect(ids).toEqual(["s1", "w", "s2"]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("stops at max (6 by default)", () => {
    const habits = Array.from({ length: 10 }, (_, i) => h(`f${i}`, "fitness"));
    expect(suggestSteps(workout, habits)).toHaveLength(6);
    expect(suggestSteps(workout, habits, 2).map((s) => s.habit.id)).toEqual([
      "f0",
      "f1",
    ]);
    // Template matches beyond max are cut too.
    const many = HABIT_TEMPLATES.map((t) => h(t.key, t.category, t.key));
    expect(suggestSteps(morning, many, 3)).toHaveLength(3);
  });

  it("gives the template's timer to matching habits, else none", () => {
    const habits = [
      h("stretch", "fitness", "stretch"),
      h("workout", "fitness", "workout"),
      h("walk", "fitness", "go_for_walk"),
      h("run", "fitness"),
    ];
    expect(
      suggestSteps(workout, habits).map((s) => [s.habit.id, s.durationSeconds]),
    ).toEqual([
      ["stretch", 300],
      ["workout", 2700],
      ["walk", null],
      ["run", null],
    ]);
  });

  it("suggests nothing when no habit matches", () => {
    expect(
      suggestSteps(workout, [h("a", "finance"), h("b", "social")]),
    ).toEqual([]);
    expect(suggestSteps(workout, [])).toEqual([]);
  });

  it("returns the caller's own habit objects", () => {
    const habits = [{ ...h("x", "fitness"), title: "Run" }];
    expect(suggestSteps(workout, habits)[0].habit).toBe(habits[0]);
  });
});

describe("routineSaveSchema", () => {
  const valid = {
    name: "  Morning  ",
    icon: "sun",
    template_key: "morning",
    steps: [
      { habit_id: uuid(1), duration_seconds: null, substeps: [] },
      {
        habit_id: uuid(2),
        duration_seconds: 300,
        substeps: ["Warm up", "Stretch"],
      },
    ],
  };
  const issue = (input: unknown) =>
    routineSaveSchema.safeParse(input).error?.issues[0];

  it("cleans the name and keeps the steps in order", () => {
    expect(routineSaveSchema.parse(valid)).toEqual({
      ...valid,
      name: "Morning",
      reminder_time: null,
      reminder_days: [0, 1, 2, 3, 4, 5, 6],
    });
  });

  it("strips invisible characters before measuring the name", () => {
    const zw = String.fromCharCode(0x200b);
    expect(
      routineSaveSchema.parse({ ...valid, name: `${zw}${"n".repeat(40)}${zw}` })
        .name,
    ).toBe("n".repeat(40));
  });

  it.each([
    [{ name: "   " }, "name", "Give the routine a name"],
    [{ name: "n".repeat(41) }, "name", "At most 40 characters"],
    [{ icon: "nope" }, "icon", "Pick an icon from the set"],
    [
      { icon: String.fromCodePoint(0x2600) },
      "icon",
      "Pick an icon from the set",
    ],
    [{ steps: [] }, "steps", "Add at least one step"],
    [
      {
        steps: Array.from({ length: 21 }, (_, i) => ({
          habit_id: uuid(i + 1),
          duration_seconds: null,
        })),
      },
      "steps",
      "At most 20 steps",
    ],
    [
      {
        steps: [
          { habit_id: uuid(1), duration_seconds: null },
          { habit_id: uuid(1), duration_seconds: 60 },
        ],
      },
      "steps",
      "Each habit can be a step once",
    ],
    [
      { steps: [{ habit_id: uuid(1), duration_seconds: 9 }] },
      "steps",
      "A timer is at least 10 seconds",
    ],
    [
      { steps: [{ habit_id: uuid(1), duration_seconds: 3601 }] },
      "steps",
      "A timer is at most 60 minutes",
    ],
    [
      { steps: [{ habit_id: "nope", duration_seconds: null }] },
      "steps",
      "Pick a habit for each step",
    ],
  ])("refuses %j on %s", (over, field, message) => {
    expect(issue({ ...valid, ...over })).toMatchObject({
      path: expect.arrayContaining([field]),
      message,
    });
  });

  it.each([
    [
      "a fractional timer",
      { steps: [{ habit_id: uuid(1), duration_seconds: 1.5 }] },
    ],
    [
      "a timer as a string",
      { steps: [{ habit_id: uuid(1), duration_seconds: "60" }] },
    ],
    ["a step with no duration key", { steps: [{ habit_id: uuid(1) }] }],
    [
      "an extra step key",
      { steps: [{ habit_id: uuid(1), duration_seconds: null, points: 9 }] },
    ],
    ["an extra key", { user_id: uuid(9) }],
    ["a bad template key", { template_key: "Morning!" }],
    ["an empty template key", { template_key: "" }],
    ["a missing template key", { template_key: undefined }],
    ["a null icon", { icon: null }],
  ])("refuses %s", (_, over) => {
    expect(routineSaveSchema.safeParse({ ...valid, ...over }).success).toBe(
      false,
    );
  });

  it("accepts the bounds: 20 steps, 10 s and 60 min, a null template", () => {
    const steps = Array.from({ length: 20 }, (_, i) => ({
      habit_id: uuid(i + 1),
      duration_seconds: i === 0 ? 10 : i === 1 ? 3600 : null,
    }));
    expect(
      routineSaveSchema.safeParse({ ...valid, template_key: null, steps })
        .success,
    ).toBe(true);
  });

  it("refuses one habit id twice in different letter cases", () => {
    expect(
      issue({
        ...valid,
        steps: [
          { habit_id: uuid(10), duration_seconds: null },
          { habit_id: uuid(10).toUpperCase(), duration_seconds: null },
        ],
      }),
    ).toMatchObject({ message: "Each habit can be a step once" });
  });

  it("routineIdSchema takes only a uuid", () => {
    expect(routineIdSchema.safeParse(ID).success).toBe(true);
    for (const v of ["", "x", 1, null, `${ID} `]) {
      expect(routineIdSchema.safeParse(v).success).toBe(false);
    }
  });
});

describe("routine step substeps", () => {
  const save = (substeps: unknown) =>
    routineSaveSchema.safeParse({
      name: "Skincare",
      icon: "sun",
      template_key: null,
      steps: [
        {
          habit_id: uuid(1),
          duration_seconds: null,
          ...(substeps === undefined ? {} : { substeps }),
        },
      ],
    });
  const subs = (substeps: unknown) => save(substeps).data?.steps[0]?.substeps;
  const message = (substeps: unknown) =>
    save(substeps).error?.issues[0]?.message;
  const zw = String.fromCharCode(0x200b);
  const bom = String.fromCharCode(0xfeff);

  it("default to none when absent, for older callers", () => {
    expect(save(undefined).success).toBe(true);
    expect(subs(undefined)).toEqual([]);
    expect(subs([])).toEqual([]);
  });

  it("are cleaned and kept in order", () => {
    expect(subs(["  Cleanse  ", `Tone${zw}`, "Moisturise", "a"])).toEqual([
      "Cleanse",
      "Tone",
      "Moisturise",
      "a",
    ]);
  });

  it("accept the bounds: 10 of them, 60 characters each", () => {
    const ten = Array.from({ length: 10 }, (_, i) => "x".repeat(60 - i));
    expect(subs(ten)).toEqual(ten);
  });

  it("refuse an 11th", () => {
    expect(message(Array.from({ length: 11 }, (_, i) => `Step ${i + 1}`))).toBe(
      "At most 10 sub-steps per step",
    );
  });

  it("refuse 61 characters, counted after cleaning", () => {
    expect(message(["x".repeat(61)])).toBe(
      "A sub-step is at most 60 characters",
    );
    expect(subs([`${zw}${"x".repeat(60)}${zw}  `])).toEqual(["x".repeat(60)]);
  });

  it.each([
    ["empty", ""],
    ["blank", "   "],
    ["invisible only", `${zw}${bom}`],
  ])("refuse an %s one", (_, text) => {
    expect(message(["ok", text])).toBe("A sub-step can't be empty");
  });

  it("cap the raw text at 600 characters before cleaning, as save_routine does", () => {
    expect(subs([`${" ".repeat(597)}abc`])).toEqual(["abc"]);
    expect(save([`${" ".repeat(598)}abc`]).success).toBe(false);
  });

  it.each([
    ["a number", [5]],
    ["a null item", ["ok", null]],
    ["a nested array", [["nested"]]],
    ["a string", "Cleanse"],
    ["an object", { 0: "Cleanse" }],
    ["null", null],
  ])("refuse %s", (_, value) => {
    expect(save(value).success).toBe(false);
  });
});

describe("routine reminders", () => {
  const valid = {
    name: "Morning",
    icon: "sun",
    template_key: null,
    steps: [{ habit_id: uuid(1), duration_seconds: null }],
  };

  it("defaults to no reminder, every day", () => {
    const r = routineSaveSchema.parse(valid);
    expect(r.reminder_time).toBeNull();
    expect(r.reminder_days).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it("accepts a time and days", () => {
    const r = routineSaveSchema.parse({
      ...valid,
      reminder_time: "07:30",
      reminder_days: [1, 3, 5],
    });
    expect(r.reminder_time).toBe("07:30");
    expect(r.reminder_days).toEqual([1, 3, 5]);
  });

  it.each(["24:00", "7:30", "07:60", "07:30:00", ""])(
    "refuses the time %j",
    (t) => {
      expect(
        routineSaveSchema.safeParse({ ...valid, reminder_time: t }).success,
      ).toBe(false);
    },
  );

  it.each([[[]], [[7]], [[-1]], [[1, 1]], [[1.5]]])(
    "refuses the days %j",
    (d) => {
      expect(
        routineSaveSchema.safeParse({ ...valid, reminder_days: d }).success,
      ).toBe(false);
    },
  );

  it("formats a clock time", () => {
    expect(formatClock("00:05")).toBe("12:05 AM");
    expect(formatClock("07:30")).toBe("7:30 AM");
    expect(formatClock("12:00")).toBe("12:00 PM");
    expect(formatClock("23:45")).toBe("11:45 PM");
  });

  it("describes a reminder", () => {
    const all = [0, 1, 2, 3, 4, 5, 6];
    expect(describeReminder({ reminderTime: null, reminderDays: all })).toBe(
      null,
    );
    expect(describeReminder({ reminderTime: "07:30", reminderDays: all })).toBe(
      "Every day at 7:30 AM",
    );
    expect(
      describeReminder({
        reminderTime: "18:00",
        reminderDays: [5, 1, 2, 3, 4],
      }),
    ).toBe("Weekdays at 6:00 PM");
    expect(
      describeReminder({ reminderTime: "09:00", reminderDays: [6, 0] }),
    ).toBe("Weekends at 9:00 AM");
    expect(
      describeReminder({ reminderTime: "09:00", reminderDays: [3, 1] }),
    ).toBe("Mon, Wed at 9:00 AM");
  });

  it("allows as many steps as there can be active habits", () => {
    expect(ROUTINE_LIMITS.stepsMax).toBe(20);
    expect(ROUTINE_LIMITS.routinesMax).toBe(50);
  });
});
