// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/**
 * A fake supabase-js client: every builder call is recorded, and awaiting the
 * chain (or rpc) resolves to the next queued result.
 */
type Result = { data?: unknown; error?: unknown };
const calls: Array<[string, ...unknown[]]> = [];
let results: Result[] = [];
let userId: string | null = "u1";

function chain(): unknown {
  const settle = () => {
    const r = results.shift() ?? {};
    return Promise.resolve({ data: r.data ?? null, error: r.error ?? null });
  };
  const proxy: unknown = new Proxy(
    {},
    {
      get(_, prop: string) {
        if (prop === "then") {
          const p = settle();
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
    rpc: (fn: string, args: unknown) => {
      calls.push(["rpc", fn, args]);
      const r = results.shift() ?? {};
      return Promise.resolve({ data: r.data ?? null, error: r.error ?? null });
    },
  }),
}));

const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath }));

const { saveRoutine, duplicateRoutine, deleteRoutine } =
  await import("@/lib/routines/actions");

const ID = "3f1c2a4e-8b7d-4c6e-9a1f-2b3c4d5e6f70";
const H1 = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const H2 = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6e";
const NEW = "11111111-2222-4333-8444-555555555555";

const valid = {
  name: "  Morning reset ",
  icon: "sun",
  template_key: "morning",
  steps: [
    { habit_id: H1, duration_seconds: 300, substeps: ["Fill a glass"] },
    { habit_id: H2, duration_seconds: null, substeps: [] },
  ],
};

const op = (name: string) => calls.find((c) => c[0] === name);

beforeEach(() => {
  calls.length = 0;
  results = [];
  userId = "u1";
  revalidatePath.mockReset();
});

const SQLSTATES: Array<[string, Record<string, unknown>]> = [
  [
    "QX310",
    {
      code: "at_cap",
      error: "You can have up to 50 routines. Delete one first.",
    },
  ],
  [
    "P0002",
    { code: "not_found", error: "That routine doesn't exist any more." },
  ],
  ["28000", { code: "signed_out", error: "You're signed out." }],
  [
    "QX311",
    {
      code: "invalid",
      error: "A step's habit was archived or changed. Refresh and try again.",
      field: "steps",
    },
  ],
  [
    "QX312",
    {
      code: "invalid",
      error:
        "None of this routine's habits are active, so there's nothing to copy.",
    },
  ],
  ["22023", { code: "invalid", error: "Check the routine's details." }],
  [
    "QX001",
    {
      code: "rate_limited",
      error: "Too many routine changes. Try again in an hour.",
    },
  ],
  [
    "40P01",
    {
      code: "failed",
      error: "Something else was saving at the same time. Try again.",
    },
  ],
  ["23505", { code: "failed", error: "Couldn't save. Try again." }],
  ["XX000", { code: "failed", error: "Couldn't save. Try again." }],
];

describe("saveRoutine", () => {
  it("creates with the parsed input and no id", async () => {
    results = [{ data: NEW }];
    expect(await saveRoutine(null, valid)).toEqual({
      ok: true,
      data: { id: NEW },
    });
    expect(op("rpc")).toEqual([
      "rpc",
      "save_routine",
      {
        p_id: undefined,
        p_name: "Morning reset",
        p_icon: "sun",
        p_template_key: "morning",
        p_steps: valid.steps,
        p_reminder_time: undefined,
        p_reminder_days: [0, 1, 2, 3, 4, 5, 6],
      },
    ]);
    expect(revalidatePath).toHaveBeenCalledWith("/today");
    expect(revalidatePath).toHaveBeenCalledWith("/routines", "layout");
  });

  it("updates by id, and omits a null template key", async () => {
    results = [{ data: ID }];
    await saveRoutine(ID, { ...valid, template_key: null });
    expect(op("rpc")?.[2]).toMatchObject({
      p_id: ID,
      p_template_key: undefined,
    });
  });

  it("refuses a bad id as not found, before any database call", async () => {
    for (const id of ["nope", "", `${ID}x`]) {
      expect(await saveRoutine(id, valid)).toEqual({
        ok: false,
        code: "not_found",
        error: "That routine doesn't exist any more.",
      });
    }
    expect(calls).toEqual([]);
  });

  it("names the invalid field without touching the database", async () => {
    expect(await saveRoutine(null, { ...valid, name: " " })).toEqual({
      ok: false,
      code: "invalid",
      error: "Give the routine a name",
      field: "name",
    });
    expect(await saveRoutine(null, { ...valid, steps: [] })).toMatchObject({
      code: "invalid",
      field: "steps",
    });
    expect(await saveRoutine(null, { ...valid, icon: "nope" })).toMatchObject({
      code: "invalid",
      field: "icon",
    });
    expect(await saveRoutine(null, { ...valid, user_id: "u2" })).toMatchObject({
      code: "invalid",
    });
    expect(await saveRoutine(null, "junk")).toMatchObject({ code: "invalid" });
    expect(calls).toEqual([]);
  });

  it("refuses a template key that isn't a routine template, before any call", async () => {
    for (const template_key of ["nope", "drink_water", "morning_2"]) {
      expect(await saveRoutine(null, { ...valid, template_key })).toEqual({
        ok: false,
        code: "invalid",
        error: "Unknown template.",
      });
    }
    expect(calls).toEqual([]);
  });

  it("accepts every routine template key", async () => {
    for (const template_key of [
      "morning",
      "workout",
      "evening",
      "study",
      "focus",
    ]) {
      results = [{ data: NEW }];
      expect(await saveRoutine(null, { ...valid, template_key })).toMatchObject(
        { ok: true },
      );
      expect(calls.at(-1)?.[2]).toMatchObject({ p_template_key: template_key });
    }
  });

  it("is signed_out with no session", async () => {
    userId = null;
    expect(await saveRoutine(null, valid)).toEqual({
      ok: false,
      code: "signed_out",
      error: "You're signed out.",
    });
    expect(op("rpc")).toBeUndefined();
  });

  it.each(SQLSTATES)("maps SQLSTATE %s", async (code, mapped) => {
    results = [{ error: { code, message: "raw database text" } }];
    const res = await saveRoutine(null, valid);
    expect(res).toEqual({ ok: false, ...mapped });
    // Never the database's own message.
    expect(JSON.stringify(res)).not.toContain("raw database text");
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe("duplicateRoutine", () => {
  it("calls duplicate_routine and returns the copy's id", async () => {
    results = [{ data: NEW }];
    expect(await duplicateRoutine(ID)).toEqual({ ok: true, data: { id: NEW } });
    expect(op("rpc")).toEqual(["rpc", "duplicate_routine", { p_id: ID }]);
    expect(revalidatePath).toHaveBeenCalledWith("/today");
  });

  it("refuses a bad id without a call", async () => {
    for (const id of [null, 1, "x", { id: ID }]) {
      expect(await duplicateRoutine(id)).toMatchObject({ code: "not_found" });
    }
    expect(calls).toEqual([]);
  });

  it("is signed_out with no session", async () => {
    userId = null;
    expect(await duplicateRoutine(ID)).toMatchObject({ code: "signed_out" });
    expect(op("rpc")).toBeUndefined();
  });

  it.each(SQLSTATES)("maps SQLSTATE %s", async (code, mapped) => {
    results = [{ error: { code } }];
    expect(await duplicateRoutine(ID)).toEqual({ ok: false, ...mapped });
  });
});

describe("deleteRoutine", () => {
  it("deletes the caller's routine by id and user", async () => {
    results = [{ data: [{ id: ID }] }];
    expect(await deleteRoutine(ID)).toEqual({ ok: true, data: undefined });
    expect(calls).toEqual([
      ["from", "routines"],
      ["delete"],
      ["eq", "id", ID],
      ["eq", "user_id", "u1"],
      ["select", "id"],
    ]);
    expect(revalidatePath).toHaveBeenCalledWith("/today");
    expect(revalidatePath).toHaveBeenCalledWith("/routines", "layout");
  });

  it.each([[[]], [null]])(
    "is not_found when no row was deleted (%j: gone, or another user's)",
    async (data) => {
      results = [{ data }];
      expect(await deleteRoutine(ID)).toEqual({
        ok: false,
        code: "not_found",
        error: "That routine doesn't exist any more.",
      });
      expect(revalidatePath).not.toHaveBeenCalled();
    },
  );

  it("refuses a bad id without a call", async () => {
    expect(await deleteRoutine("x")).toMatchObject({ code: "not_found" });
    expect(calls).toEqual([]);
  });

  it("is signed_out with no session", async () => {
    userId = null;
    expect(await deleteRoutine(ID)).toMatchObject({ code: "signed_out" });
    expect(calls).toEqual([]);
  });

  it("maps a database error", async () => {
    results = [{ error: { code: "42501" } }];
    expect(await deleteRoutine(ID)).toEqual({
      ok: false,
      code: "failed",
      error: "Couldn't save. Try again.",
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
