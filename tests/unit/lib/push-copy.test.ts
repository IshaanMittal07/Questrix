import { describe, expect, it } from "vitest";
import {
  reminderMessage,
  routineReminderMessage,
  streakSaverMessage,
  type ReminderRow,
} from "@/lib/push/copy";

const row = (over: Partial<ReminderRow> = {}): ReminderRow => ({
  habit_id: "11111111-1111-1111-1111-111111111111",
  title: "Read",
  icon: "book",
  category: "learning",
  points: 20,
  streak: 0,
  ...over,
});

describe("reminderMessage", () => {
  it("is deterministic under a fixed random source", () => {
    expect(reminderMessage(row(), () => 0)).toEqual(
      reminderMessage(row(), () => 0),
    );
    expect(reminderMessage(row(), () => 0).body).not.toEqual(
      reminderMessage(row(), () => 0.99).body,
    );
  });

  it("deep-links to the habit and tags by habit", () => {
    const m = reminderMessage(row(), () => 0);
    expect(m.url).toBe("/today?habit=11111111-1111-1111-1111-111111111111");
    expect(m.tag).toBe("habit-11111111-1111-1111-1111-111111111111");
    // #121: the icon is an SVG key, so the title is the habit's alone.
    expect(m.title).toBe("Read");
    expect(m.title).not.toContain("book");
  });

  it("uses the title alone with no icon or an old emoji icon", () => {
    expect(reminderMessage(row({ icon: null }), () => 0).title).toBe("Read");
    expect(
      reminderMessage(row({ icon: String.fromCodePoint(0x1f4da) }), () => 0)
        .title,
    ).toBe("Read");
  });

  it("never claims a streak of 0 or 1, and names a live one", () => {
    for (const r of [0, 0.5, 0.99]) {
      expect(reminderMessage(row({ streak: 0 }), () => r).body).not.toMatch(
        /streak/,
      );
      expect(reminderMessage(row({ streak: 1 }), () => r).body).not.toMatch(
        /streak/,
      );
    }
    expect(reminderMessage(row({ streak: 12 }), () => 0).body).toMatch(
      /12-day streak/,
    );
  });

  it("falls back to generic copy for an unknown category, and never shows a multiplier", () => {
    const m = reminderMessage(row({ category: "weird" }), () => 0);
    expect(m.body).toContain("Read");
    for (const c of [
      "health",
      "fitness",
      "mind",
      "learning",
      "career",
      "self_care",
      "nutrition",
      "finance",
      "social",
      "other",
    ]) {
      for (const r of [0, 0.99]) {
        expect(reminderMessage(row({ category: c }), () => r).body).not.toMatch(
          /×|\bx\d/,
        );
      }
    }
  });

  it("treats inherited property names as unknown categories", () => {
    for (const c of [
      "constructor",
      "toString",
      "__proto__",
      "hasOwnProperty",
    ]) {
      expect(reminderMessage(row({ category: c }), () => 0).body).toContain(
        "Read",
      );
    }
  });

  it("handles a random source that returns 1", () => {
    expect(() => reminderMessage(row(), () => 1)).not.toThrow();
  });
});

describe("reminderMessage for a routine step", () => {
  const ctx = {
    routine_id: "22222222-2222-2222-2222-222222222222",
    routine_name: "Morning",
    step_no: 2,
    step_count: 4,
  };

  it("says where the step sits and opens the player on it", () => {
    for (const r of [0, 0.5, 0.99]) {
      const plain = reminderMessage(row(), () => r);
      const m = reminderMessage(row(ctx), () => r);
      expect(m).toEqual({
        title: plain.title,
        body: `Step 2 of 4 in Morning. ${plain.body}`,
        url: "/today?routine=22222222-2222-2222-2222-222222222222&step=11111111-1111-1111-1111-111111111111",
        tag: plain.tag,
      });
    }
  });

  it("doesn't double the stop after a name ending in punctuation", () => {
    for (const name of ["Morning!", "Ready?", "Wind down."]) {
      const m = reminderMessage(row({ ...ctx, routine_name: name }), () => 0);
      expect(m.body.startsWith(`Step 2 of 4 in ${name} `)).toBe(true);
    }
  });

  it("keeps the streak line after the step prefix", () => {
    const m = reminderMessage(row({ ...ctx, streak: 5 }), () => 0);
    expect(m.body).toMatch(/^Step 2 of 4 in Morning\. /);
    expect(m.body).toMatch(/Keep the 5-day streak alive/);
  });

  it("names step 1 of 1", () => {
    expect(
      reminderMessage(row({ ...ctx, step_no: 1, step_count: 1 }), () => 0).body,
    ).toMatch(/^Step 1 of 1 in Morning\. /);
  });

  it("url-encodes both ids, so neither can add a parameter", () => {
    const m = reminderMessage(
      row({ ...ctx, habit_id: "h&routine=x", routine_id: "r 1#&step=y" }),
      () => 0,
    );
    expect(m.url).toBe(
      "/today?routine=r%201%23%26step%3Dy&step=h%26routine%3Dx",
    );
    const q = new URL(m.url, "https://example.com").searchParams;
    expect(q.getAll("routine")).toEqual(["r 1#&step=y"]);
    expect(q.getAll("step")).toEqual(["h&routine=x"]);
    expect(q.has("habit")).toBe(false);
  });

  it.each([
    ["no context", {}],
    [
      "all null",
      { routine_id: null, routine_name: null, step_no: null, step_count: null },
    ],
    ["no routine id", { ...ctx, routine_id: null }],
    ["no routine name", { ...ctx, routine_name: null }],
    ["an empty routine name", { ...ctx, routine_name: "" }],
    ["no step number", { ...ctx, step_no: null }],
    ["no step count", { ...ctx, step_count: undefined }],
  ])("is the plain habit reminder with %s", (_, over) => {
    for (const r of [0, 0.99]) {
      expect(reminderMessage(row(over), () => r)).toEqual(
        reminderMessage(row(), () => r),
      );
    }
  });

  it("round-trips through JSON as the payload sw.js parses", () => {
    const m = reminderMessage(row(ctx), () => 0);
    expect(JSON.parse(JSON.stringify(m))).toEqual(m);
  });
});

describe("streakSaverMessage", () => {
  it("names the streak and opens Today", () => {
    const m = streakSaverMessage(7, () => 0);
    expect(m.body).toMatch(/7-day/);
    expect(m.url).toBe("/today");
    expect(m.tag).toBe("streak-saver");
  });
});

describe("routineReminderMessage", () => {
  const r = { routine_id: "r 1", name: "Morning", steps: 3 };

  it("names the routine and its steps, and opens its card on Today", () => {
    const m = routineReminderMessage(r, () => 0);
    expect(m).toEqual({
      title: "Morning",
      body: "⏰ Time for Morning: 3 steps. Tap Start and go.",
      url: "/today?routine=r%201",
      tag: "routine-r 1",
    });
  });

  it("says 1 step in the singular", () => {
    expect(routineReminderMessage({ ...r, steps: 1 }, () => 0.99).body).toBe(
      "✨ Ready for Morning? 1 step waiting.",
    );
  });
});
