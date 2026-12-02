// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Result = { data?: unknown; error?: unknown };
const calls: Array<[string, ...unknown[]]> = [];
let result: Result = {};
let userId: string | null = "u1";

function chain(): unknown {
  const proxy: unknown = new Proxy(
    {},
    {
      get(_, prop: string) {
        if (prop === "then") {
          const p = Promise.resolve({
            data: result.data ?? null,
            error: result.error ?? null,
          });
          return p.then.bind(p);
        }
        return (...args: unknown[]) => {
          calls.push([prop, ...args]);
          return proxy;
        };
      },
    },
  );
  return proxy;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getClaims: async () => ({
        data: userId ? { claims: { sub: userId } } : null,
      }),
    },
    from: (table: string) => {
      calls.push(["from", table]);
      return chain();
    },
  }),
}));

const { listRoutines, getRoutine } = await import("@/lib/routines/queries");
const { getWeekStrip } = await import("@/lib/today/week-queries");

const habit = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  title: `Habit ${id}`,
  icon: "book",
  kind: "scheduled",
  target_per_day: 1,
  archived_at: null,
  ...over,
});

beforeEach(() => {
  calls.length = 0;
  result = {};
  userId = "u1";
});

describe("listRoutines", () => {
  it("orders steps by position and leaves out archived or missing habits", async () => {
    result = {
      data: [
        {
          id: "r1",
          name: "Morning",
          icon: "sun",
          template_key: "morning",
          reminder_time: "07:30:00",
          reminder_days: [5, 1, 3],
          routine_steps: [
            { position: 2, duration_seconds: null, habits: habit("c") },
            {
              position: 0,
              duration_seconds: 300,
              habits: habit("a", { kind: "anytime", icon: "water" }),
            },
            {
              position: 1,
              duration_seconds: null,
              habits: habit("b", { archived_at: "2026-11-29T10:00:00Z" }),
            },
            { position: 3, duration_seconds: 60, habits: null },
            {
              position: 4,
              duration_seconds: null,
              habits: habit("d", { kind: "weird", target_per_day: 3 }),
            },
          ],
        },
      ],
    };
    expect(await listRoutines()).toEqual([
      {
        id: "r1",
        name: "Morning",
        icon: "sun",
        templateKey: "morning",
        reminderTime: "07:30",
        reminderDays: [1, 3, 5],
        steps: [
          {
            habitId: "a",
            title: "Habit a",
            icon: "water",
            kind: "anytime",
            targetPerDay: 1,
            durationSeconds: 300,
            substeps: [],
          },
          {
            habitId: "c",
            title: "Habit c",
            icon: "book",
            kind: "scheduled",
            targetPerDay: 1,
            durationSeconds: null,
            substeps: [],
          },
          {
            habitId: "d",
            title: "Habit d",
            icon: "book",
            kind: "scheduled",
            targetPerDay: 3,
            durationSeconds: null,
            substeps: [],
          },
        ],
      },
    ]);
  });

  it("keeps a routine whose habits are all archived, with no steps", async () => {
    result = {
      data: [
        {
          id: "r1",
          name: "Old",
          icon: "moon",
          template_key: null,
          routine_steps: [
            {
              position: 0,
              duration_seconds: null,
              habits: habit("a", { archived_at: "2026-11-29T10:00:00Z" }),
            },
          ],
        },
      ],
    };
    expect(await listRoutines()).toMatchObject([{ id: "r1", steps: [] }]);
  });

  it("draws the star for an icon outside the set", async () => {
    result = {
      data: [
        {
          id: "r1",
          name: "R",
          icon: "gamepad",
          template_key: null,
          routine_steps: [],
        },
      ],
    };
    expect((await listRoutines())[0].icon).toBe("star");
  });

  it("scopes to the user and orders by sort_order, created_at, id", async () => {
    result = { data: [] };
    await listRoutines();
    expect(calls[0]).toEqual(["from", "routines"]);
    expect(calls).toContainEqual(["eq", "user_id", "u1"]);
    expect(calls.filter((c) => c[0] === "order").map((c) => c[1])).toEqual([
      "sort_order",
      "created_at",
      "id",
    ]);
  });

  it("is empty when signed out, without a query", async () => {
    userId = null;
    expect(await listRoutines()).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("logs a database error and returns no routines, so Today still loads", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    result = { error: { message: "boom" } };
    expect(await listRoutines()).toEqual([]);
    expect(log).toHaveBeenCalledWith("Couldn't load routines: boom");
    log.mockRestore();
  });

  it("getRoutine finds one of the user's routines, else null", async () => {
    result = {
      data: [
        {
          id: "r1",
          name: "A",
          icon: "sun",
          template_key: null,
          routine_steps: [],
        },
      ],
    };
    expect((await getRoutine("r1"))?.name).toBe("A");
    expect(await getRoutine("r2")).toBeNull();
  });
});

describe("getWeekStrip", () => {
  it("queries the 14 days around the server's local date for the user", async () => {
    result = {
      data: [
        {
          local_date: "2026-11-16",
          completed_count: 2,
          counted_for_streak: true,
        },
      ],
    };
    const days = await getWeekStrip("2026-11-18");
    expect(days).toHaveLength(14);
    expect(days.find((d) => d.date === "2026-11-16")?.state).toBe("counted");
    expect(calls).toEqual([
      ["from", "daily_progress"],
      ["select", "local_date, completed_count, counted_for_streak"],
      ["eq", "user_id", "u1"],
      ["gte", "local_date", "2026-11-08"],
      ["lte", "local_date", "2026-11-21"],
    ]);
  });

  it("shows an empty strip on a database error, not a failure", async () => {
    result = { error: { message: "boom" } };
    const days = await getWeekStrip("2026-11-18");
    expect(days).toHaveLength(14);
    expect(days.every((d) => d.state === "none" || d.state === "future")).toBe(
      true,
    );
  });

  it("is empty when signed out", async () => {
    userId = null;
    expect(await getWeekStrip("2026-11-18")).toEqual([]);
    expect(calls).toEqual([]);
  });
});
