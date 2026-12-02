import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { PAGE, RunError, runReminders } from "@/lib/push/run";
import { ZERO, fakeAdmin, gone, reminder, saver, sub } from "./push-fakes";

describe("runReminders", () => {
  it("sends reminders and savers to every device, records successes and drops gone devices", async () => {
    const { admin, calls } = fakeAdmin({
      due_reminders: [{ data: [reminder("h1", [sub("a"), sub("b")])] }],
      due_streak_savers: [{ data: [saver(4, [sub("c")])] }],
    });
    const send = vi.fn(async (s: { endpoint: string }, _payload: string) => {
      void _payload;
      if (s.endpoint.endsWith("/b")) throw gone;
    });
    const out = await runReminders({
      admin,
      send,
      now: new Date("2026-12-01T18:00:30Z"),
      random: () => 0,
    });
    expect(out).toEqual({ ...ZERO, sent: 2, removed: 1 });
    expect(calls.rpc).toEqual([
      ["due_streak_savers", { p_now: "2026-12-01T18:00:30.000Z" }],
      [
        "due_routine_reminders",
        { p_now: "2026-12-01T18:00:30.000Z", p_limit: PAGE },
      ],
      ["due_reminders", { p_now: "2026-12-01T18:00:30.000Z", p_limit: PAGE }],
    ]);
    // Savers first and recorded on their own, then the reminders page.
    expect(calls.writes.map((w) => [w.op, w.ids])).toEqual([
      ["update", ["c"]],
      ["update", ["a"]],
      ["delete", ["b"]],
    ]);
    expect(calls.writes.find((w) => w.op === "delete")?.select).toBe("id");
    const payloads = send.mock.calls.map((c) => JSON.parse(c[1]));
    expect(payloads.map((p) => p.tag)).toEqual([
      "streak-saver",
      "habit-h1",
      "habit-h1",
    ]);
  });

  it("sends routine reminders before habit reminders, opening the routine", async () => {
    const { admin } = fakeAdmin({
      due_routine_reminders: [
        {
          data: [
            {
              user_id: "u1",
              routine_id: "r1",
              local_date: "2026-12-01",
              reminder_time: "07:30:00",
              name: "Morning",
              steps: 2,
              subscriptions: [sub("a")],
            },
            { routine_id: "bad" },
          ],
        },
      ],
      due_reminders: [{ data: [reminder("h1", [sub("a")])] }],
    });
    const send = vi.fn(async () => {});
    const out = await runReminders({ admin, send, random: () => 0 });
    expect(out).toEqual({ ...ZERO, sent: 2, malformed: 1 });
    const payloads = send.mock.calls.map((c) =>
      JSON.parse((c as unknown as [unknown, string])[1]),
    );
    expect(payloads.map((p) => [p.tag, p.url])).toEqual([
      ["routine-r1", "/today?routine=r1"],
      ["habit-h1", "/today?habit=h1"],
    ]);
  });

  it("opens the player on a routine step, and treats null context as none", async () => {
    const ctx = {
      routine_id: "33333333-3333-4333-8333-333333333333",
      routine_name: "Morning",
      step_no: 2,
      step_count: 3,
    };
    const { admin } = fakeAdmin({
      due_reminders: [
        {
          data: [
            { ...reminder("h1", [sub("a")]), ...ctx },
            {
              ...reminder("h2", [sub("b")]),
              routine_id: null,
              routine_name: null,
              step_no: null,
              step_count: null,
            },
            // An older function's row, without the new columns.
            reminder("h3", [sub("c")]),
            // A bad context still sends, as the plain habit reminder: the row
            // is already logged, so dropping it would lose the push.
            { ...reminder("h4", [sub("d")]), ...ctx, step_no: "2" },
            { ...reminder("h5", [sub("e")]), ...ctx, step_count: 1.5 },
            { ...reminder("h6", [sub("f")]), ...ctx, routine_id: "r1" },
            { ...reminder("h7", [sub("g")]), ...ctx, step_no: 0 },
          ],
        },
      ],
    });
    const send = vi.fn(async () => {});
    const out = await runReminders({ admin, send, random: () => 0 });
    expect(out).toEqual({ ...ZERO, sent: 7, malformed: 0 });
    const payloads = send.mock.calls.map((c) =>
      JSON.parse((c as unknown as [unknown, string])[1]),
    );
    expect(payloads.map((p) => [p.tag, p.url])).toEqual([
      [
        "habit-h1",
        "/today?routine=33333333-3333-4333-8333-333333333333&step=h1",
      ],
      ["habit-h2", "/today?habit=h2"],
      ["habit-h3", "/today?habit=h3"],
      ["habit-h4", "/today?habit=h4"],
      ["habit-h5", "/today?habit=h5"],
      ["habit-h6", "/today?habit=h6"],
      ["habit-h7", "/today?habit=h7"],
    ]);
    expect(payloads[0].body).toMatch(/^Step 2 of 3 in Morning\. /);
    for (const p of payloads.slice(1)) expect(p.body).not.toMatch(/^Step /);
  });

  it("reports a due_routine_reminders error and still sends habit reminders", async () => {
    const { admin } = fakeAdmin({
      due_routine_reminders: [{ error: { code: "57014" } }],
      due_reminders: [{ data: [reminder("h1")] }],
    });
    const err = await runReminders({
      admin,
      send: vi.fn(async () => {}),
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RunError);
    expect((err as RunError).steps).toEqual(["due_routine_reminders (57014)"]);
    expect((err as RunError).result.sent).toBe(1);
  });

  it("pages due_reminders until a short page", async () => {
    const full = Array.from({ length: PAGE }, (_, i) => reminder(`h${i}`));
    const { admin, calls } = fakeAdmin({
      due_reminders: [{ data: full }, { data: [reminder("last")] }],
    });
    const out = await runReminders({ admin, send: vi.fn(async () => {}) });
    expect(calls.rpc.filter(([n]) => n === "due_reminders")).toHaveLength(2);
    expect(out.sent).toBe(PAGE + 1);
  });

  it("sends the savers, then each page, recording each before the next fetch", async () => {
    const full = Array.from({ length: PAGE }, (_, i) => reminder(`h${i}`));
    const { admin, calls } = fakeAdmin({
      due_streak_savers: [{ data: [saver(5, [sub("c")])] }],
      due_reminders: [{ data: full }, { data: [] }],
    });
    const send = vi.fn(async () => {
      if (calls.log.at(-1) !== "send") calls.log.push("send");
    });
    await runReminders({ admin, send });
    expect(calls.log).toEqual([
      "rpc due_streak_savers",
      "send",
      "update",
      "rpc due_routine_reminders",
      "rpc due_reminders",
      "send",
      "update",
      "rpc due_reminders",
    ]);
  });

  it("skips a malformed row and a user without devices, not the page", async () => {
    const { admin } = fakeAdmin({
      due_reminders: [
        { data: [{ nonsense: true }, reminder("h1", []), reminder("h2")] },
      ],
    });
    const send = vi.fn(async () => {});
    expect(await runReminders({ admin, send })).toEqual({
      ...ZERO,
      sent: 1,
      malformed: 1,
    });
  });

  it("reports a due_reminders error after the saver ran, with a result", async () => {
    const { admin, calls } = fakeAdmin({
      due_reminders: [{ error: { code: "PGRST301" } }],
      due_streak_savers: [{ data: [saver(5, [sub("c")])] }],
    });
    const send = vi.fn(async () => {});
    const err = await runReminders({ admin, send }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RunError);
    expect((err as RunError).message).toBe(
      "reminders: due_reminders (PGRST301) failed",
    );
    expect((err as RunError).steps).toEqual(["due_reminders (PGRST301)"]);
    expect((err as RunError).result).toEqual({ ...ZERO, sent: 1 });
    expect(calls.rpc.map(([n]) => n)).toEqual([
      "due_streak_savers",
      "due_routine_reminders",
      "due_reminders",
    ]);
  });

  it("still sends the reminders when the saver fails, then reports it", async () => {
    const { admin } = fakeAdmin({
      due_reminders: [{ data: [reminder("h1")] }],
      due_streak_savers: [{ error: { code: "57014" } }],
    });
    const send = vi.fn(async () => {});
    const err = await runReminders({ admin, send }).catch((e: RunError) => e);
    expect(send).toHaveBeenCalledTimes(1);
    expect(err).toBeInstanceOf(RunError);
    expect((err as RunError).message).toBe(
      "reminders: due_streak_savers (57014) failed",
    );
    expect((err as RunError).result).toEqual({ ...ZERO, sent: 1 });
  });

  it("never puts an endpoint or key in an error message", async () => {
    const { admin } = fakeAdmin(
      { due_reminders: [{ data: [reminder("h1")] }] },
      { updateError: () => ({ code: "42501" }) },
    );
    const err = await runReminders({
      admin,
      send: vi.fn(async () => {}),
    }).catch((e: Error) => e);
    expect((err as Error).message).toBe(
      "reminders: record successes (42501) failed",
    );
    expect((err as Error).message).not.toMatch(/googleapis|p256dh|auth-/);
  });
});
