import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { ToastProvider } from "@/components/ui/Toast";
import type { RoutineView } from "@/lib/routines/types";
import type {
  CompleteEvent,
  Today,
  TodayCompletion,
  TodayHabit,
  UndoEvent,
} from "@/lib/today/types";
import { buildWeekStrip } from "@/lib/today/week";

const completeHabit = vi.fn();
const undoCompletion = vi.fn();
vi.mock("@/lib/today/actions", () => ({
  completeHabit: (...a: unknown[]) => completeHabit(...a),
  undoCompletion: (...a: unknown[]) => undoCompletion(...a),
}));

// RoutinesSection's actions are server-only (#121).
const duplicateRoutine = vi.fn();
const deleteRoutine = vi.fn();
vi.mock("@/lib/routines/actions", () => ({
  duplicateRoutine: (...a: unknown[]) => duplicateRoutine(...a),
  deleteRoutine: (...a: unknown[]) => deleteRoutine(...a),
}));

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const { TodayView, applyPending, undoable } =
  await import("@/components/today/TodayView");

// Typed by code point so no invisible look-alikes end up in the source.
const MINUS = String.fromCharCode(0x2212);
const TIMES = String.fromCharCode(0xd7);

const MIN = 60_000;
const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

const completion = (
  id: string,
  occurrence: number,
  over: Partial<TodayCompletion> = {},
): TodayCompletion => ({
  id,
  occurrence,
  points_awarded: 10,
  completed_at: at(-MIN),
  undoable_until: at(4 * MIN),
  ...over,
});

const habit = (
  id: string,
  title: string,
  over: Partial<TodayHabit> = {},
): TodayHabit => ({
  id,
  title,
  category: "health",
  icon: null,
  color: null,
  difficulty: "medium",
  target: 1,
  done: 0,
  joined_late: false,
  anytime: false,
  habit_streak: 0,
  completions: [],
  ...over,
});

const day = (over: Partial<Today> = {}): Today => ({
  local_date: "2026-11-18",
  local_hour: 9,
  timezone: "UTC",
  username: "ada",
  display_name: "Ada",
  points_balance: 1234,
  lifetime_points: 120,
  level: 2,
  current_streak: 3,
  longest_streak: 5,
  streak_freezes: 0,
  freezes_needed: 0,
  counted_today: false,
  relived: false,
  scheduled_count: 2,
  completed_count: 0,
  at_risk: false,
  undo_window_minutes: 5,
  habits: [
    habit("h1", "Read"),
    habit("h2", "Drink water", { target: 3, habit_streak: 2 }),
  ],
  ...over,
});

const event = (over: Partial<CompleteEvent> = {}): CompleteEvent => ({
  completion_id: "c-new",
  occurrence: 1,
  target: 1,
  points_awarded: 12,
  multiplier: 1.2,
  current_streak: 4,
  habit_streak: 1,
  milestone: null,
  milestone_points: null,
  ...over,
});

const undoEvent = (over: Partial<UndoEvent> = {}): UndoEvent => ({
  undone_id: "c1",
  habit_id: "h1",
  points_removed: 10,
  milestones_revoked: null,
  milestone_points_removed: 0,
  ...over,
});

function renderView(today: Today) {
  const ui = (t: Today) => (
    <ToastProvider>
      <TodayView today={t} />
    </ToastProvider>
  );
  const r = render(ui(today));
  return { ...r, rerender: (t: Today) => r.rerender(ui(t)) };
}

// The screen's own live region (Radix Toast adds its own status regions).
const live = () =>
  document.querySelector<HTMLElement>('p[role="status"][aria-live="polite"]')!;
const card = (id: string) =>
  document.querySelector<HTMLElement>(`[data-habit="${id}"]`)!;

// React keeps all pending async transitions in one scope, and optimistic
// state only reverts once every one settles. Settle the ones a test leaves
// pending, or they leak into the next test.
const pending: Array<(v: unknown) => void> = [];
const hang = () =>
  new Promise((resolve) => {
    pending.push(resolve);
  });
afterEach(async () => {
  await act(async () => {
    for (const resolve of pending.splice(0)) {
      resolve({ ok: false, code: "failed", error: "settled" });
    }
  });
  vi.useRealTimers();
});

beforeEach(() => {
  completeHabit.mockReset();
  undoCompletion.mockReset();
  refresh.mockReset();
});

describe("applyPending", () => {
  const t = day({
    habits: [
      habit("h1", "Read", { done: 1, completions: [completion("c1", 1)] }),
      habit("h2", "Water", { target: 3, done: 1 }),
    ],
  });

  it("adds a pending completion to the habit being completed only", () => {
    const next = applyPending(t, { type: "complete", habitId: "h2" });
    expect(next.habits[1].done).toBe(2);
    expect(next.habits[1].completions.at(-1)).toMatchObject({
      occurrence: 2,
      points_awarded: 0,
    });
    expect(next.habits[0]).toBe(t.habits[0]);
    // Nothing else changes: points are the server's to award.
    expect(next.points_balance).toBe(t.points_balance);
    expect(next.current_streak).toBe(t.current_streak);
  });

  it("never completes past the target", () => {
    const next = applyPending(t, { type: "complete", habitId: "h1" });
    expect(next.habits[0]).toBe(t.habits[0]);
  });

  it("removes the undone completion", () => {
    const next = applyPending(t, { type: "undo", completionId: "c1" });
    expect(next.habits[0]).toMatchObject({ done: 0, completions: [] });
    expect(next.habits[1]).toBe(t.habits[1]);
  });

  it("ignores an unknown completion and never goes below zero", () => {
    expect(
      applyPending(t, { type: "undo", completionId: "nope" }).habits,
    ).toEqual(t.habits);
    const odd = day({
      habits: [habit("h", "X", { done: 0, completions: [completion("c", 1)] })],
    });
    expect(
      applyPending(odd, { type: "undo", completionId: "c" }).habits[0].done,
    ).toBe(0);
  });
});

describe("undoable", () => {
  const now = Date.parse("2026-11-18T09:00:00Z");
  const h = (completions: TodayCompletion[]) =>
    habit("h", "X", { done: completions.length, completions });
  const c = (id: string, until: string) =>
    completion(id, 1, { undoable_until: until });

  it("offers the latest completion while its window is open", () => {
    const last = c("c2", "2026-11-18T09:00:01Z");
    expect(undoable(h([c("c1", "2026-11-18T09:05:00Z"), last]), now)).toBe(
      last,
    );
  });

  it("offers nothing once the window has closed, including at the deadline", () => {
    expect(undoable(h([c("c1", "2026-11-18T09:00:00Z")]), now)).toBeUndefined();
    expect(undoable(h([c("c1", "2026-11-18T08:59:59Z")]), now)).toBeUndefined();
  });

  it("only ever offers the latest completion", () => {
    // An earlier one with an open window is not undoable out of order.
    expect(
      undoable(
        h([c("c1", "2026-11-18T09:05:00Z"), c("c2", "2026-11-18T08:00:00Z")]),
        now,
      ),
    ).toBeUndefined();
  });

  it("offers nothing without completions or while one is pending", () => {
    expect(undoable(h([]), now)).toBeUndefined();
    expect(
      undoable(h([c("pending:1", "2026-11-18T09:05:00Z")]), now),
    ).toBeUndefined();
    expect(undoable(h([c("pending:1", "")]), 0)).toBeUndefined();
  });

  it("shows it before hydration (now = 0); the server re-checks", () => {
    const last = c("c1", "2000-01-01T00:00:00Z");
    expect(undoable(h([last]), 0)).toBe(last);
  });
});

describe("TodayView", () => {
  it("renders the header: name, streak, balance and the level ring", () => {
    renderView(day({ streak_freezes: 2 }));
    expect(screen.getByText("Ada")).toBeInTheDocument();
    expect(screen.getByTestId("streak")).toHaveTextContent("3 days streak");
    expect(screen.getByTestId("balance")).toHaveTextContent("1,234 pts");
    expect(screen.getByText(/2 freezes/)).toBeInTheDocument();

    // 120 lifetime points: level 2 starts at 50, level 3 at 200.
    const ring = screen.getByRole("progressbar", { name: "Level 2 progress" });
    expect(ring).toHaveAttribute("aria-valuenow", "70");
    expect(ring).toHaveAttribute("aria-valuemin", "0");
    expect(ring).toHaveAttribute("aria-valuemax", "150");
    expect(ring).toHaveAttribute(
      "aria-valuetext",
      "Level 2: 70 of 150 points to the next level",
    );
    expect(ring).toHaveTextContent("2");
  });

  it("falls back to the username and singular units", () => {
    renderView(
      day({
        display_name: null,
        current_streak: 1,
        streak_freezes: 1,
        lifetime_points: 0,
      }),
    );
    expect(screen.getByText("ada")).toBeInTheDocument();
    expect(screen.getByTestId("streak")).toHaveTextContent("1 day streak");
    expect(screen.getByText(/1 freeze$/)).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: "Level 1 progress" }),
    ).toHaveAttribute(
      "aria-valuetext",
      "Level 1: 0 of 50 points to the next level",
    );
  });

  it("names each habit card for screen readers and shows pips", () => {
    renderView(
      day({
        habits: [
          habit("h1", "Read", {
            done: 1,
            habit_streak: 4,
            completions: [completion("c1", 1)],
          }),
          habit("h2", "Drink water", { target: 3, done: 1, habit_streak: 1 }),
          habit("h3", "Stretch"),
        ],
      }),
    );
    expect(
      screen.getByRole("heading", { name: "Scheduled · 1 of 3 done" }),
    ).toBeInTheDocument();
    const read = screen.getByRole("button", {
      name: "Read, done for today, 4 days streak",
    });
    expect(read).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.getByRole("button", {
        name: "Complete Drink water, 1 of 3 done, 1 day streak",
      }),
    ).not.toHaveAttribute("aria-disabled");
    expect(
      screen.getByRole("button", { name: "Complete Stretch, 0 of 1 done" }),
    ).toBeInTheDocument();

    // Pips only for multi-target habits, one filled per completion.
    const pips = within(card("h2")).getByTestId("pips").children;
    expect(pips).toHaveLength(3);
    expect([...pips].map((p) => p.className.includes("bg-success"))).toEqual([
      true,
      false,
      false,
    ]);
    expect(within(card("h3")).queryByTestId("pips")).toBeNull();
  });

  it("completes optimistically, then adopts the server's snapshot", async () => {
    const user = userEvent.setup();
    let resolve!: (v: unknown) => void;
    completeHabit.mockReturnValue(new Promise((r) => (resolve = r)));
    renderView(day());

    await user.click(
      screen.getByRole("button", { name: "Complete Read, 0 of 1 done" }),
    );
    expect(completeHabit).toHaveBeenCalledWith("h1");
    // Before the server answers: done, but no points or streak invented.
    expect(
      screen.getByRole("button", { name: "Read, done for today" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Scheduled · 1 of 2 done" }),
    ).toBeVisible();
    expect(screen.getByTestId("balance")).toHaveTextContent("1,234 pts");
    // A pending completion can't be undone yet.
    expect(screen.queryByRole("button", { name: "Undo Read" })).toBeNull();

    const fresh = day({
      points_balance: 1246,
      lifetime_points: 132,
      current_streak: 4,
      habits: [
        habit("h1", "Read", {
          done: 1,
          habit_streak: 1,
          completions: [completion("c-new", 1)],
        }),
        habit("h2", "Drink water", { target: 3, habit_streak: 2 }),
      ],
    });
    await act(async () => resolve({ ok: true, event: event(), today: fresh }));

    expect(screen.getByTestId("balance")).toHaveTextContent("1,246 pts");
    expect(screen.getByTestId("streak")).toHaveTextContent("4 days streak");
    expect(
      screen.getByRole("button", {
        name: "Read, done for today, 1 day streak",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Undo Read" })).toBeVisible();
    expect(within(card("h1")).getByText(`+12 ${TIMES}1.20`)).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(live()).toHaveTextContent(
      "Read: 1 of 1 done. +12 points. 4-day streak.",
    );
    expect(screen.queryByTestId("confetti")).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("removes the floating points text after a moment", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    completeHabit.mockResolvedValue({ ok: true, event: event(), today: null });
    renderView(day());
    await user.click(
      screen.getByRole("button", { name: "Complete Read, 0 of 1 done" }),
    );
    expect(await screen.findByText(`+12 ${TIMES}1.20`)).toBeInTheDocument();
    await act(async () => vi.advanceTimersByTime(1_300));
    expect(screen.queryByText(`+12 ${TIMES}1.20`)).toBeNull();
  });

  it("stacks rapid taps on a multi-target habit without passing the target", async () => {
    const user = userEvent.setup();
    completeHabit.mockImplementation(hang);
    renderView(day());
    const name = (n: number) =>
      `Complete Drink water, ${n} of 3 done, 2 days streak`;
    await user.click(screen.getByRole("button", { name: name(0) }));
    await user.click(screen.getByRole("button", { name: name(1) }));
    await user.click(screen.getByRole("button", { name: name(2) }));
    expect(
      screen.getByRole("button", {
        name: "Drink water, done for today, 2 days streak",
      }),
    ).toBeInTheDocument();
    // A fourth tap on a done card is ignored, not sent.
    await user.click(
      screen.getByRole("button", {
        name: "Drink water, done for today, 2 days streak",
      }),
    );
    expect(completeHabit).toHaveBeenCalledTimes(3);
  });

  it("shows today's points against the daily cap (#116)", () => {
    const { unmount } = renderView(
      day({ points_today: 120, daily_points_cap: 200 }),
    );
    expect(screen.getByTestId("points-today")).toHaveTextContent(
      "120/200 today",
    );
    expect(screen.getByTestId("points-today")).not.toHaveClass("text-warning");
    unmount();
    renderView(day({ points_today: 200, daily_points_cap: 200 }));
    expect(screen.getByTestId("points-today")).toHaveClass("text-warning");
    // Words for screen readers; the visible fraction is hidden from them.
    expect(screen.getByText("200 of 200 daily points earned")).toHaveClass(
      "sr-only",
    );
    expect(screen.getByText("200/200 today")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(screen.getByTestId("points-today")).not.toHaveAttribute(
      "aria-label",
    );
  });

  it("doesn't repeat the cap toast once the day is already capped", async () => {
    const user = userEvent.setup();
    completeHabit.mockResolvedValue({
      ok: true,
      // Already at 200 before this completion.
      event: event({
        points_awarded: 0,
        points_capped: true,
        points_today: 200,
        daily_points_cap: 200,
      }),
      today: day({ points_today: 200, daily_points_cap: 200 }),
    });
    renderView(day({ points_today: 200, daily_points_cap: 200 }));
    await user.click(
      screen.getByRole("button", { name: "Complete Read, 0 of 1 done" }),
    );
    await vi.waitFor(() =>
      expect(live()).toHaveTextContent("Daily points cap reached (200)"),
    );
    expect(screen.queryByText("Daily points cap reached")).toBeNull();
  });

  it("hides the cap chip when the server doesn't send it", () => {
    renderView(day());
    expect(screen.queryByTestId("points-today")).toBeNull();
  });

  it("says when the daily cap cut an award, and that the streak still counts", async () => {
    const user = userEvent.setup();
    completeHabit.mockResolvedValue({
      ok: true,
      event: event({
        points_awarded: 5,
        points_capped: true,
        points_today: 200,
        daily_points_cap: 200,
      }),
      today: day({ points_today: 200, daily_points_cap: 200 }),
    });
    renderView(day());
    await user.click(
      screen.getByRole("button", { name: "Complete Read, 0 of 1 done" }),
    );
    expect(
      await screen.findByText("Daily points cap reached"),
    ).toBeInTheDocument();
    expect(live()).toHaveTextContent(
      "+5 points. 3-day streak. Daily points cap reached (200). Your streak still counts.",
    );
    // The cap cut it, so the floating award doesn't credit the multiplier.
    expect(screen.queryByText(/×1\.20/)).toBeNull();
  });

  it("never promises streak credit for a capped checklist completion", async () => {
    const user = userEvent.setup();
    completeHabit.mockResolvedValue({
      ok: true,
      event: event({
        anytime: true,
        points_awarded: 5,
        points_capped: true,
        points_today: 200,
        daily_points_cap: 200,
      }),
      today: day({ points_today: 200, daily_points_cap: 200 }),
    });
    renderView(day());
    await user.click(
      screen.getByRole("button", { name: "Complete Read, 0 of 1 done" }),
    );
    expect(
      await screen.findByText("Completions still count as done."),
    ).toBeInTheDocument();
    expect(live()).toHaveTextContent("Daily points cap reached (200).");
    expect(live()).not.toHaveTextContent("Your streak still counts");
    expect(
      screen.queryByText("Completions still build your streak."),
    ).toBeNull();
  });

  it("refreshes when the action returns no snapshot", async () => {
    const user = userEvent.setup();
    completeHabit.mockResolvedValue({ ok: true, event: event(), today: null });
    renderView(day());
    await user.click(
      screen.getByRole("button", { name: "Complete Read, 0 of 1 done" }),
    );
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    // The event's streak is announced when there's no snapshot.
    expect(live()).toHaveTextContent("4-day streak.");
  });

  it("celebrates a milestone with confetti, a toast and an announcement", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    completeHabit.mockResolvedValue({
      ok: true,
      event: event({ current_streak: 7, milestone: 7, milestone_points: 50 }),
      today: day({ current_streak: 7 }),
    });
    renderView(day());
    await user.click(
      screen.getByRole("button", { name: "Complete Read, 0 of 1 done" }),
    );

    const confetti = await screen.findByTestId("confetti");
    expect(confetti).toHaveAttribute("aria-hidden", "true");
    expect(await screen.findByText("7-day streak!")).toBeInTheDocument();
    expect(screen.getByText("+50 bonus points")).toBeInTheDocument();
    expect(live()).toHaveTextContent(
      "Read: 1 of 1 done. +12 points. 7-day streak. 7-day milestone, +50 bonus points!",
    );

    // The burst clears itself.
    await act(async () => vi.advanceTimersByTime(2_600));
    expect(screen.queryByTestId("confetti")).toBeNull();
  });

  it("shows a refusal, reverts, and refreshes when the screen is stale", async () => {
    const user = userEvent.setup();
    completeHabit.mockResolvedValue({
      ok: false,
      code: "not_today",
      error: "That habit isn't scheduled today.",
    });
    renderView(day());
    await user.click(
      screen.getByRole("button", { name: "Complete Read, 0 of 1 done" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That habit isn't scheduled today.",
    );
    expect(live()).toHaveTextContent("Couldn't complete Read.");
    expect(refresh).toHaveBeenCalledTimes(1);
    // The optimistic completion is rolled back.
    expect(
      await screen.findByRole("button", { name: "Complete Read, 0 of 1 done" }),
    ).toBeInTheDocument();
  });

  it("treats a raced double tap (done) as benign: no alert, just a refresh", async () => {
    const user = userEvent.setup();
    completeHabit.mockResolvedValue({
      ok: false,
      code: "done",
      error: "Already done for today.",
    });
    renderView(day());
    await user.click(
      screen.getByRole("button", { name: "Complete Read, 0 of 1 done" }),
    );
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(live()).toHaveTextContent("Read is already done for today.");
  });

  it("keeps a saved completion whose event was unreadable", async () => {
    const user = userEvent.setup();
    const next = day({
      habits: [
        habit("h1", "Read", { done: 1, completions: [completion("c9", 1)] }),
      ],
    });
    completeHabit.mockResolvedValue({ ok: true, event: null, today: next });
    renderView(day());
    await user.click(
      screen.getByRole("button", { name: "Complete Read, 0 of 1 done" }),
    );
    expect(
      await screen.findByRole("button", { name: "Read, done for today" }),
    ).toBeInTheDocument();
    expect(live()).toHaveTextContent("Read saved.");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the points without a multiplier when there is no bonus", async () => {
    const user = userEvent.setup();
    completeHabit.mockResolvedValue({
      ok: true,
      event: event({ multiplier: 1, points_awarded: 20 }),
      today: day(),
    });
    renderView(day());
    await user.click(
      screen.getByRole("button", { name: "Complete Read, 0 of 1 done" }),
    );
    expect(await screen.findByText("+20")).toBeInTheDocument();
    expect(screen.queryByText(/×1\.00/)).toBeNull();
  });

  it("marks a habit that joined late while a streak is live (#82)", () => {
    const habits = [
      habit("h1", "Read"),
      habit("h2", "New", { joined_late: true }),
    ];
    const { rerender } = renderView(day({ habits }));
    expect(
      screen.getByRole("button", {
        name: "Complete New, 0 of 1 done, doesn't count toward today's streak",
      }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Not for today's streak")).toHaveLength(1);
    // Irrelevant once today counts, with no live streak, or on a relived day.
    for (const over of [
      { counted_today: true },
      { current_streak: 0 },
      { relived: true },
    ]) {
      rerender(day({ habits, ...over }));
      expect(screen.queryByText("Not for today's streak")).toBeNull();
      expect(
        screen.getByRole("button", { name: "Complete New, 0 of 1 done" }),
      ).toBeInTheDocument();
    }
  });

  it("treats a list of only late habits like an archived day (#82)", () => {
    renderView(
      day({
        at_risk: true,
        freezes_needed: 1,
        streak_freezes: 1,
        habits: [habit("h2", "New", { joined_late: true })],
      }),
    );
    const banner = screen.getByTestId("at-risk");
    expect(banner).toHaveTextContent("Restore one and complete it");
    expect(
      within(banner).queryByRole("link", { name: "Add a habit" }),
    ).toBeNull();
    expect(screen.queryByText(/streak freeze/)).toBeNull();
  });

  it("explains a relived day (#81) and says nothing on a normal one", () => {
    const { unmount } = renderView(day());
    expect(screen.queryByText(/previous timezone/)).toBeNull();
    unmount();
    renderView(day({ relived: true }));
    expect(
      screen.getByText(/already passed this day in your previous timezone/),
    ).toBeInTheDocument();
  });

  it("offers Restore when today's habits were archived (not at risk)", () => {
    renderView(day({ habits: [], scheduled_count: 2 }));
    expect(
      screen.getByRole("link", { name: "Restore a habit" }),
    ).toHaveAttribute("href", "/habits");
  });

  it("refreshes once the local date rolls over", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-11-18T23:59:30Z"));
    renderView(
      day({ local_date: "2026-11-18", local_hour: 23, timezone: "UTC" }),
    );
    expect(refresh).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(refresh).toHaveBeenCalledTimes(1);
    // A focus right after doesn't refresh again (throttled)...
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(refresh).toHaveBeenCalledTimes(1);
    // ...but if the server still sent yesterday (device clock fast, or the
    // refresh failed), it retries a minute later.
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("stops once the server's snapshot has caught up", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-11-19T00:00:30Z"));
    renderView(
      day({ local_date: "2026-11-19", local_hour: 0, timezone: "UTC" }),
    );
    await act(async () => vi.advanceTimersByTime(180_000));
    expect(refresh).not.toHaveBeenCalled();
  });

  it("doesn't refresh when the device clock is behind the snapshot", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-11-18T23:58:00Z"));
    renderView(
      day({ local_date: "2026-11-19", local_hour: 0, timezone: "UTC" }),
    );
    await act(async () => vi.advanceTimersByTime(60_000));
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("doesn't refresh while the page is hidden", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-11-19T08:00:00Z"));
    const vis = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    renderView(
      day({ local_date: "2026-11-18", local_hour: 23, timezone: "UTC" }),
    );
    await act(async () => vi.advanceTimersByTime(120_000));
    expect(refresh).not.toHaveBeenCalled();
    vis.mockReturnValue("visible");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(refresh).toHaveBeenCalledTimes(1);
    vis.mockRestore();
  });

  it("refreshes at 18:00 so the at-risk banner can appear", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-11-18T17:59:30Z"));
    renderView(
      day({ local_date: "2026-11-18", local_hour: 17, timezone: "UTC" }),
    );
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("refreshes when the app comes back on a new day", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-11-19T08:00:00Z"));
    renderView(
      day({ local_date: "2026-11-18", local_hour: 23, timezone: "UTC" }),
    );
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it.each(["not_found", "not_today", "too_late"])(
    "refreshes on stale code %s",
    async (code) => {
      const user = userEvent.setup();
      completeHabit.mockResolvedValue({ ok: false, code, error: "Nope." });
      renderView(day());
      await user.click(
        screen.getByRole("button", { name: "Complete Read, 0 of 1 done" }),
      );
      await screen.findByRole("alert");
      expect(refresh).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["failed", "signed_out", "not_onboarded", "no_balance"])(
    "does not refresh on %s",
    async (code) => {
      const user = userEvent.setup();
      completeHabit.mockResolvedValue({ ok: false, code, error: "Nope." });
      renderView(day());
      await user.click(
        screen.getByRole("button", { name: "Complete Read, 0 of 1 done" }),
      );
      await screen.findByRole("alert");
      expect(refresh).not.toHaveBeenCalled();
    },
  );

  it("clears the error on the next attempt", async () => {
    const user = userEvent.setup();
    completeHabit.mockResolvedValueOnce({
      ok: false,
      code: "failed",
      error: "Couldn't save. Try again.",
    });
    completeHabit.mockImplementationOnce(hang);
    renderView(day());
    const button = () =>
      screen.getByRole("button", { name: "Complete Read, 0 of 1 done" });
    await user.click(button());
    await screen.findByRole("alert");
    await user.click(await vi.waitFor(button));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  describe("undo", () => {
    const withCompletion = (until: string) =>
      day({
        habits: [
          habit("h1", "Read", {
            done: 1,
            completions: [completion("c1", 1, { undoable_until: until })],
          }),
        ],
      });

    it("is offered for the latest completion inside the window", () => {
      renderView(withCompletion(at(4 * MIN)));
      expect(
        screen.getByRole("button", { name: "Undo Read" }),
      ).toBeInTheDocument();
    });

    it("is hidden once the window has passed", () => {
      // Past by more than one 5 s tick of the coarse clock.
      renderView(withCompletion(at(-6_000)));
      expect(screen.queryByRole("button", { name: "Undo Read" })).toBeNull();
    });

    it("disappears when the window closes while on screen", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-11-18T09:00:00Z"));
      renderView(withCompletion("2026-11-18T09:00:07Z"));
      expect(screen.getByRole("button", { name: "Undo Read" })).toBeVisible();
      await act(async () => vi.advanceTimersByTime(5_000));
      // 09:00:05 < 09:00:07: still open.
      expect(screen.getByRole("button", { name: "Undo Read" })).toBeVisible();
      await act(async () => vi.advanceTimersByTime(5_000));
      expect(screen.queryByRole("button", { name: "Undo Read" })).toBeNull();
    });

    it("undoes optimistically, then adopts the snapshot and announces points lost", async () => {
      const user = userEvent.setup();
      let resolve!: (v: unknown) => void;
      undoCompletion.mockReturnValue(new Promise((r) => (resolve = r)));
      renderView(withCompletion(at(4 * MIN)));

      await user.click(screen.getByRole("button", { name: "Undo Read" }));
      expect(undoCompletion).toHaveBeenCalledWith("c1");
      expect(
        screen.getByRole("button", { name: "Complete Read, 0 of 1 done" }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Undo Read" })).toBeNull();

      await act(async () =>
        resolve({
          ok: true,
          event: undoEvent({
            points_removed: 10,
            milestone_points_removed: 50,
          }),
          today: day({
            points_balance: 1174,
            habits: [habit("h1", "Read")],
          }),
        }),
      );
      expect(screen.getByTestId("balance")).toHaveTextContent("1,174 pts");
      expect(live()).toHaveTextContent(`Undid Read. ${MINUS}60 points.`);
      expect(
        screen.getByRole("button", { name: "Complete Read, 0 of 1 done" }),
      ).toBeInTheDocument();
    });

    it("uses the singular for one point", async () => {
      const user = userEvent.setup();
      undoCompletion.mockResolvedValue({
        ok: true,
        event: undoEvent({ points_removed: 1 }),
        today: day({ habits: [habit("h1", "Read")] }),
      });
      renderView(withCompletion(at(4 * MIN)));
      await user.click(screen.getByRole("button", { name: "Undo Read" }));
      await vi.waitFor(() =>
        expect(live()).toHaveTextContent(`Undid Read. ${MINUS}1 point.`),
      );
    });

    it("restores the completion and shows why when refused", async () => {
      const user = userEvent.setup();
      undoCompletion.mockResolvedValue({
        ok: false,
        code: "no_balance",
        error: "You've already spent those points, so this can't be undone.",
      });
      renderView(withCompletion(at(4 * MIN)));
      await user.click(screen.getByRole("button", { name: "Undo Read" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "already spent those points",
      );
      expect(live()).toHaveTextContent("Couldn't undo Read.");
      expect(refresh).not.toHaveBeenCalled();
      expect(
        await screen.findByRole("button", { name: "Read, done for today" }),
      ).toBeInTheDocument();
    });

    it("refreshes when the window has passed on the server", async () => {
      const user = userEvent.setup();
      undoCompletion.mockResolvedValue({
        ok: false,
        code: "too_late",
        error: "The undo window has passed.",
      });
      renderView(withCompletion(at(4 * MIN)));
      await user.click(screen.getByRole("button", { name: "Undo Read" }));
      await screen.findByRole("alert");
      expect(refresh).toHaveBeenCalledTimes(1);
    });
  });

  describe("empty and at-risk states", () => {
    it("offers restore (not add) when today's habits were archived", () => {
      renderView(day({ at_risk: true, habits: [], scheduled_count: 1 }));
      const banner = screen.getByTestId("at-risk");
      expect(banner).toHaveTextContent("Your 3 days streak is at risk");
      expect(
        within(banner).getByRole("link", { name: "Restore a habit" }),
      ).toHaveAttribute("href", "/habits");
      // A habit added now joins late and can't keep the streak (#82).
      expect(screen.queryByRole("link", { name: "Add a habit" })).toBeNull();
    });

    it("warns without links when habits remain", () => {
      renderView(day({ at_risk: true }));
      const banner = screen.getByTestId("at-risk");
      expect(banner).toHaveTextContent(
        "Complete any habit before midnight to keep it.",
      );
      expect(within(banner).queryByRole("link")).toBeNull();
    });

    it("shows a rest day when nothing is scheduled", () => {
      renderView(day({ habits: [], scheduled_count: 0 }));
      expect(screen.queryByTestId("at-risk")).toBeNull();
      expect(
        screen.getByText("Rest day: nothing is scheduled today."),
      ).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Add a habit" })).toHaveAttribute(
        "href",
        "/habits/new",
      );
      expect(screen.queryByRole("heading")).toBeNull();
    });

    // #119: checklist (anytime) habits.
    it("splits Scheduled and Checklist with their own done counts", () => {
      renderView(
        day({
          scheduled_count: 2,
          habits: [
            habit("h1", "Read", { done: 1 }),
            habit("h2", "Run"),
            habit("a1", "Tidy desk", { anytime: true }),
            habit("a2", "Call mum", { anytime: true, done: 1 }),
            habit("a3", "Water plants", {
              anytime: true,
              target: 2,
              done: 1,
            }),
          ],
        }),
      );
      const sched = screen.getByRole("region", {
        name: "Scheduled · 1 of 2 done",
      });
      const list = screen.getByRole("region", {
        name: "Checklist · 1 of 3 done",
      });
      // Scheduled comes first.
      expect(
        sched.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(within(sched).getAllByRole("listitem")).toHaveLength(2);
      expect(within(list).getAllByRole("listitem")).toHaveLength(3);
      expect(within(sched).getByText("Read")).toBeInTheDocument();
      expect(within(list).queryByText("Read")).toBeNull();
      expect(within(list).getByText("Tidy desk")).toBeInTheDocument();
      expect(screen.queryByText(/Rest day/)).toBeNull();
    });

    it("shows no Checklist section without checklist habits", () => {
      renderView(day());
      expect(
        screen.getByRole("heading", { name: "Scheduled · 0 of 2 done" }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: /^Checklist/ })).toBeNull();
    });

    it("calls it a rest day above the checklist when nothing is scheduled", () => {
      renderView(
        day({
          scheduled_count: 0,
          habits: [habit("a1", "Tidy desk", { anytime: true })],
        }),
      );
      const rest = screen.getByText("Rest day: nothing is scheduled today.");
      const list = screen.getByRole("region", {
        name: "Checklist · 0 of 1 done",
      });
      expect(
        rest.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(screen.queryByRole("heading", { name: /^Scheduled/ })).toBeNull();
      expect(screen.queryByTestId("at-risk")).toBeNull();
      // Not the empty-day card: no Add/Restore links.
      expect(screen.queryByRole("link", { name: "Add a habit" })).toBeNull();
      expect(
        screen.queryByRole("link", { name: "Restore a habit" }),
      ).toBeNull();
    });

    it("isn't a rest day when scheduled habits were archived, only checklist left", () => {
      renderView(
        day({
          scheduled_count: 1,
          habits: [habit("a1", "Tidy desk", { anytime: true })],
        }),
      );
      expect(screen.queryByText(/Rest day/)).toBeNull();
      expect(
        screen.getByRole("heading", { name: "Checklist · 0 of 1 done" }),
      ).toBeInTheDocument();
    });

    it("treats a list of only checklist habits like an archived day", () => {
      renderView(
        day({
          at_risk: true,
          scheduled_count: 1,
          freezes_needed: 1,
          streak_freezes: 1,
          habits: [habit("a1", "Tidy desk", { anytime: true })],
        }),
      );
      const banner = screen.getByTestId("at-risk");
      expect(banner).toHaveTextContent("Restore one and complete it");
      expect(
        within(banner).getByRole("link", { name: "Restore a habit" }),
      ).toHaveAttribute("href", "/habits");
      expect(banner).not.toHaveTextContent("Complete any habit");
      // Completing a checklist habit spends no freeze, so no freeze note.
      expect(screen.queryByText(/streak freeze/)).toBeNull();
    });

    it("treats checklist plus late habits as unable to keep the streak", () => {
      renderView(
        day({
          at_risk: true,
          freezes_needed: 1,
          habits: [
            habit("a1", "Tidy desk", { anytime: true }),
            habit("h2", "New", { joined_late: true }),
          ],
        }),
      );
      expect(screen.getByTestId("at-risk")).toHaveTextContent(
        "Restore one and complete it",
      );
      expect(screen.queryByText(/streak freeze/)).toBeNull();
    });

    it("still warns normally and notes freezes when a scheduled habit remains", () => {
      renderView(
        day({
          at_risk: true,
          freezes_needed: 1,
          habits: [
            habit("h1", "Read"),
            habit("a1", "Tidy desk", { anytime: true }),
          ],
        }),
      );
      const banner = screen.getByTestId("at-risk");
      expect(banner).toHaveTextContent(
        "Complete any habit before midnight to keep it.",
      );
      expect(within(banner).queryByRole("link")).toBeNull();
      expect(
        screen.getByText(
          "Your next completion uses 1 streak freeze to keep your streak.",
        ),
      ).toBeInTheDocument();
    });

    it("counts a checklist completion only in the Checklist section", async () => {
      const user = userEvent.setup();
      completeHabit.mockImplementation(hang);
      renderView(
        day({
          habits: [
            habit("h1", "Read"),
            habit("a1", "Tidy desk", { anytime: true }),
          ],
        }),
      );
      await user.click(
        screen.getByRole("button", { name: "Complete Tidy desk, 0 of 1 done" }),
      );
      expect(completeHabit).toHaveBeenCalledWith("a1");
      expect(
        screen.getByRole("heading", { name: "Checklist · 1 of 1 done" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("heading", { name: "Scheduled · 0 of 1 done" }),
      ).toBeInTheDocument();
    });

    it("never marks a checklist habit as late for the streak", () => {
      renderView(
        day({
          habits: [
            habit("h1", "Read"),
            habit("a1", "Tidy desk", { anytime: true, joined_late: true }),
          ],
        }),
      );
      expect(screen.queryByText("Not for today's streak")).toBeNull();
      expect(
        screen.getByRole("button", { name: "Complete Tidy desk, 0 of 1 done" }),
      ).toBeInTheDocument();
    });

    it("explains when the next completion spends freezes", () => {
      const { rerender } = renderView(day({ freezes_needed: 2 }));
      expect(
        screen.getByText(
          "Your next completion uses 2 streak freezes to keep your streak.",
        ),
      ).toBeInTheDocument();
      // No streak to keep: no note.
      rerender(day({ freezes_needed: 2, current_streak: 0 }));
      expect(screen.queryByText(/streak freeze/)).toBeNull();
    });
  });

  it("replaces the view when the server renders a new snapshot", () => {
    const { rerender } = renderView(day());
    rerender(day({ points_balance: 5, habits: [habit("h9", "Walk")] }));
    expect(screen.getByTestId("balance")).toHaveTextContent("5 pts");
    expect(
      screen.getByRole("button", { name: "Complete Walk, 0 of 1 done" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Read")).toBeNull();
  });

  describe("keyboard", () => {
    it("completes with Enter and Space from Tab focus", async () => {
      const user = userEvent.setup();
      completeHabit.mockImplementation(hang);
      renderView(day());

      await user.tab();
      expect(
        screen.getByRole("button", { name: "Complete Read, 0 of 1 done" }),
      ).toHaveFocus();
      await user.keyboard("{Enter}");
      expect(completeHabit).toHaveBeenLastCalledWith("h1");
      // Focus stays on the card, now done.
      expect(
        screen.getByRole("button", { name: "Read, done for today" }),
      ).toHaveFocus();

      await user.tab();
      expect(
        screen.getByRole("button", {
          name: "Complete Drink water, 0 of 3 done, 2 days streak",
        }),
      ).toHaveFocus();
      await user.keyboard(" ");
      expect(completeHabit).toHaveBeenLastCalledWith("h2");
      expect(completeHabit).toHaveBeenCalledTimes(2);
    });

    it("reaches the undo button by Tab and undoes with Enter", async () => {
      const user = userEvent.setup();
      undoCompletion.mockImplementation(hang);
      renderView(
        day({
          habits: [
            habit("h1", "Read", {
              done: 1,
              completions: [completion("c1", 1)],
            }),
          ],
        }),
      );
      await user.tab();
      await user.tab();
      expect(screen.getByRole("button", { name: "Undo Read" })).toHaveFocus();
      await user.keyboard("{Enter}");
      expect(undoCompletion).toHaveBeenCalledWith("c1");
      // Undo disappears; focus lands on the card, not <body>.
      expect(
        screen.getByRole("button", { name: "Complete Read, 0 of 1 done" }),
      ).toHaveFocus();
    });

    it("moves focus to the card when a focused Undo's window closes", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      renderView(
        day({
          habits: [
            habit("h1", "Read", {
              done: 1,
              completions: [completion("c1", 1, { undoable_until: at(2_000) })],
            }),
          ],
        }),
      );
      screen.getByRole("button", { name: "Undo Read" }).focus();
      await act(async () => vi.advanceTimersByTime(3_000));
      expect(screen.queryByRole("button", { name: "Undo Read" })).toBeNull();
      expect(
        screen.getByRole("button", { name: "Read, done for today" }),
      ).toHaveFocus();
    });
  });

  it("announces the streak and revoked milestones after an undo", async () => {
    const user = userEvent.setup();
    undoCompletion.mockResolvedValue({
      ok: true,
      event: undoEvent({
        points_removed: 10,
        milestones_revoked: [3],
        milestone_points_removed: 25,
      }),
      today: day({ current_streak: 2 }),
    });
    renderView(
      day({
        habits: [
          habit("h1", "Read", { done: 1, completions: [completion("c1", 1)] }),
        ],
      }),
    );
    await user.click(screen.getByRole("button", { name: "Undo Read" }));
    await vi.waitFor(() =>
      expect(live()).toHaveTextContent(
        "Undid Read. " +
          MINUS +
          "35 points. 3-day milestone removed. 2-day streak.",
      ),
    );
  });

  describe("offline", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("says you're offline without calling the action", async () => {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      const user = userEvent.setup();
      renderView(day());
      await user.click(
        screen.getByRole("button", { name: "Complete Read, 0 of 1 done" }),
      );
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "You're offline",
      );
      expect(completeHabit).not.toHaveBeenCalled();
      expect(refresh).not.toHaveBeenCalled();
      expect(
        await screen.findByRole("button", {
          name: "Complete Read, 0 of 1 done",
        }),
      ).toBeInTheDocument();
    });

    it("turns a failed request into a message and reverts", async () => {
      completeHabit.mockRejectedValue(new TypeError("Failed to fetch"));
      const user = userEvent.setup();
      renderView(day());
      await user.click(
        screen.getByRole("button", { name: "Complete Read, 0 of 1 done" }),
      );
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Couldn't confirm that saved. Checking…",
      );
      // The response may have been lost after the write committed.
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(
        await screen.findByRole("button", {
          name: "Complete Read, 0 of 1 done",
        }),
      ).toBeInTheDocument();
    });
  });
});

describe("TodayView deep link (?habit=<id>)", () => {
  let scrollIntoView: ReturnType<typeof vi.fn>;
  let reduceMotion = false;
  let replaceState: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    reduceMotion = false;
    scrollIntoView = vi.fn();
    // jsdom has neither scrollIntoView nor matchMedia.
    Element.prototype.scrollIntoView =
      scrollIntoView as unknown as Element["scrollIntoView"];
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: query === "(prefers-reduced-motion: reduce)" && reduceMotion,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      })),
    );
    replaceState = vi.spyOn(window.history, "replaceState");
  });

  afterEach(() => {
    replaceState.mockRestore();
    window.history.replaceState(null, "", "/");
    // @ts-expect-error -- remove the test double from jsdom's prototype.
    delete Element.prototype.scrollIntoView;
    vi.unstubAllGlobals();
  });

  const visit = (search: string) =>
    window.history.replaceState({ k: "nav" }, "", `/today${search}`);

  it("scrolls the habit's card into view, focuses it, and drops the param", () => {
    visit("?habit=h2&tab=x");
    replaceState.mockClear();
    renderView(day());
    expect(scrollIntoView).toHaveBeenCalledOnce();
    expect(scrollIntoView.mock.contexts[0]).toBe(card("h2"));
    expect(scrollIntoView).toHaveBeenCalledWith({
      block: "center",
      behavior: "smooth",
    });
    expect(document.activeElement).toBe(card("h2").querySelector("button"));
    expect(replaceState).toHaveBeenCalledOnce();
    // History state is kept; only the habit param goes.
    expect(replaceState.mock.calls[0]![0]).toEqual({ k: "nav" });
    expect(window.location.pathname).toBe("/today");
    expect(window.location.search).toBe("?tab=x");
  });

  it("scrolls without animation under prefers-reduced-motion", () => {
    reduceMotion = true;
    visit("?habit=h1");
    renderView(day());
    expect(scrollIntoView).toHaveBeenCalledWith({
      block: "center",
      behavior: "auto",
    });
    expect(document.activeElement).toBe(card("h1").querySelector("button"));
    expect(window.location.search).toBe("");
  });

  it("only jumps once: a re-render doesn't scroll again", () => {
    visit("?habit=h1");
    const { rerender } = renderView(day());
    rerender(day({ points_balance: 1300 }));
    expect(scrollIntoView).toHaveBeenCalledOnce();
  });

  it("ignores an unknown id without throwing, but still drops the param", () => {
    visit("?habit=nope");
    replaceState.mockClear();
    expect(() => renderView(day())).not.toThrow();
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
    expect(replaceState).toHaveBeenCalledOnce();
    expect(window.location.search).toBe("");
  });

  it("doesn't match a selector-like id", () => {
    visit(`?habit=${encodeURIComponent('h1"],[data-habit')}`);
    expect(() => renderView(day())).not.toThrow();
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
  });

  it("does nothing without the param", () => {
    visit("?tab=x");
    replaceState.mockClear();
    renderView(day());
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
    expect(window.location.search).toBe("?tab=x");
  });

  it("works where scrollIntoView and matchMedia are missing", () => {
    // @ts-expect-error -- simulate an engine without it.
    delete Element.prototype.scrollIntoView;
    vi.unstubAllGlobals();
    const mm = window.matchMedia;
    // @ts-expect-error -- jsdom has none; make sure of it.
    delete window.matchMedia;
    visit("?habit=h2");
    expect(() => renderView(day())).not.toThrow();
    expect(document.activeElement).toBe(card("h2").querySelector("button"));
    if (mm) window.matchMedia = mm;
  });
});

// #121: the week strip and routines on Today.
describe("TodayView routines and week strip", () => {
  beforeAll(() => {
    const proto = HTMLDialogElement.prototype;
    if (typeof proto.showModal !== "function") {
      proto.showModal = function (this: HTMLDialogElement) {
        this.setAttribute("open", "");
      };
    }
    if (typeof proto.close !== "function") {
      proto.close = function (this: HTMLDialogElement) {
        this.removeAttribute("open");
        this.dispatchEvent(new Event("close"));
      };
    }
  });

  const routine: RoutineView = {
    id: "r1",
    name: "Morning",
    icon: "sun",
    templateKey: null,
    reminderTime: null,
    reminderDays: [0, 1, 2, 3, 4, 5, 6],
    steps: [
      {
        habitId: "h1",
        title: "Read",
        icon: "book",
        kind: "scheduled",
        targetPerDay: 1,
        durationSeconds: null,
        substeps: [],
      },
      {
        habitId: "h2",
        title: "Drink water",
        icon: "water",
        kind: "scheduled",
        targetPerDay: 3,
        durationSeconds: null,
        substeps: [],
      },
    ],
  };
  const week = buildWeekStrip("2026-11-18", [
    { local_date: "2026-11-17", completed_count: 2, counted_for_streak: true },
  ]);

  function renderFull(t: Today = day()) {
    return render(
      <ToastProvider>
        <TodayView today={t} routines={[routine]} week={week} />
      </ToastProvider>,
    );
  }

  it("a ?routine=<id> link focuses that routine's Start and drops the param", () => {
    Element.prototype.scrollIntoView = vi.fn();
    window.history.replaceState(null, "", "/today?routine=r1");
    try {
      renderFull();
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Start Morning" }),
      );
      expect(window.location.search).toBe("");
    } finally {
      window.history.replaceState(null, "", "/");
      // @ts-expect-error -- remove the test double from jsdom's prototype.
      delete Element.prototype.scrollIntoView;
    }
  });

  it("leaves both out when not given", () => {
    renderView(day());
    expect(screen.queryByTestId("week-strip")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Routines" })).toBeNull();
  });

  it("shows the week strip and the routines", () => {
    renderFull();
    const cells = within(screen.getByTestId("week-strip")).getAllByRole(
      "listitem",
    );
    expect(cells).toHaveLength(14);
    expect(cells[10]).toHaveAttribute("data-today");
    expect(cells[9]).toHaveAttribute("data-state", "counted");
    expect(
      screen.getByRole("heading", { name: "Routines" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("article", { name: "Morning" }),
    ).toBeInTheDocument();
  });

  it("starts a routine whose Done goes through completeHabit", async () => {
    const user = userEvent.setup();
    completeHabit.mockResolvedValue({
      ok: true,
      event: event({ points_awarded: 12, milestone: 7, milestone_points: 50 }),
      today: day({
        current_streak: 7,
        habits: [
          habit("h1", "Read", {
            done: 1,
            completions: [completion("c-new", 1)],
          }),
          habit("h2", "Drink water", { target: 3, habit_streak: 2 }),
        ],
      }),
    });
    renderFull();
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Start Morning" }));
    const player = screen.getByRole("dialog", { name: "Morning" });
    expect(player).toHaveTextContent("Step 1 of 2");

    await user.click(
      within(player).getByRole("button", { name: "Done: Read" }),
    );
    expect(completeHabit).toHaveBeenCalledTimes(1);
    expect(completeHabit).toHaveBeenCalledWith("h1");
    await waitFor(() => expect(player).toHaveTextContent("Step 2 of 2"));
    // Today's own card and announcement reflect it too: one shared path.
    expect(
      within(card("h1")).getByRole("button", { name: /^Read, done for today/ }),
    ).toBeInTheDocument();
    expect(live()).toHaveTextContent(
      "Read: 1 of 1 done. +12 points. 7-day streak. 7-day milestone, +50 bonus points!",
    );

    await user.click(within(player).getByRole("button", { name: "Skip" }));
    expect(completeHabit).toHaveBeenCalledTimes(1);
    const done = within(player).getByTestId("routine-finished");
    expect(done).toHaveTextContent("+62");
    expect(done).toHaveTextContent("Streak: 7 days");

    await user.click(
      within(player).getByRole("button", { name: "Back to Today" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("passes over a step whose habit is already done, without a call", async () => {
    const user = userEvent.setup();
    renderFull(
      day({
        habits: [
          habit("h1", "Read", { done: 1, completions: [completion("c1", 1)] }),
          habit("h2", "Drink water", { target: 3 }),
        ],
      }),
    );
    await user.click(screen.getByRole("button", { name: "Start Morning" }));
    const player = screen.getByRole("dialog", { name: "Morning" });
    expect(player).toHaveTextContent("Already done today.");
    await user.click(within(player).getByRole("button", { name: "Next" }));
    expect(player).toHaveTextContent("Step 2 of 2");
    expect(completeHabit).not.toHaveBeenCalled();
  });

  it("keeps the step when completeHabit fails", async () => {
    const user = userEvent.setup();
    completeHabit.mockResolvedValue({
      ok: false,
      code: "failed",
      error: "Couldn't save. Try again.",
    });
    renderFull();
    await user.click(screen.getByRole("button", { name: "Start Morning" }));
    const player = screen.getByRole("dialog", { name: "Morning" });
    await user.click(
      within(player).getByRole("button", { name: "Done: Read" }),
    );
    expect(
      await within(player).findByText(
        "That didn't save. Try again, or skip this step.",
      ),
    ).toBeInTheDocument();
    expect(player).toHaveTextContent("Step 1 of 2");
  });

  describe("today's cell follows the live day", () => {
    const todayState = () =>
      within(screen.getByTestId("week-strip"))
        .getAllByRole("listitem")
        .find((li) => li.hasAttribute("data-today"))!
        .getAttribute("data-state");
    const renderWith = (t: Today, w = week) =>
      render(
        <ToastProvider>
          <TodayView today={t} week={w} />
        </ToastProvider>,
      );

    it("empties today's cell when undo removes the day's only completion", async () => {
      const user = userEvent.setup();
      // The server's strip (rendered before the undo) says counted.
      const served = buildWeekStrip("2026-11-18", [
        {
          local_date: "2026-11-17",
          completed_count: 2,
          counted_for_streak: true,
        },
        {
          local_date: "2026-11-18",
          completed_count: 1,
          counted_for_streak: true,
        },
      ]);
      undoCompletion.mockResolvedValue({
        ok: true,
        event: undoEvent(),
        today: day({ counted_today: false, habits: [habit("h1", "Read")] }),
      });
      renderWith(
        day({
          counted_today: true,
          habits: [
            habit("h1", "Read", {
              done: 1,
              completions: [completion("c1", 1)],
            }),
          ],
        }),
        served,
      );
      expect(todayState()).toBe("counted");
      await user.click(screen.getByRole("button", { name: "Undo Read" }));
      await waitFor(() => expect(todayState()).toBe("none"));
      // Past days keep the server's state.
      const cells = within(screen.getByTestId("week-strip")).getAllByRole(
        "listitem",
      );
      expect(cells[9]).toHaveAttribute("data-state", "counted");
    });

    it("shows a completion as active, then counted, without a reload", () => {
      const { unmount } = renderWith(
        day({ habits: [habit("h1", "Read", { done: 1 }), habit("h2", "W")] }),
      );
      expect(todayState()).toBe("active");
      unmount();
      renderWith(
        day({
          counted_today: true,
          habits: [habit("h1", "Read", { done: 1 })],
        }),
      );
      expect(todayState()).toBe("counted");
    });

    it("matches today by the live local date, not the strip's own flag", () => {
      // A strip built for the 17th while the live day is the 18th.
      const stale = buildWeekStrip("2026-11-17", [
        {
          local_date: "2026-11-17",
          completed_count: 0,
          counted_for_streak: false,
        },
      ]);
      renderWith(day({ counted_today: true, local_date: "2026-11-18" }), stale);
      const cells = within(screen.getByTestId("week-strip")).getAllByRole(
        "listitem",
      );
      const byDate = (d: string) => cells[stale.findIndex((x) => x.date === d)];
      expect(byDate("2026-11-18")).toHaveAttribute("data-state", "counted");
      // The strip's flagged day is the server's, left as it was.
      expect(byDate("2026-11-17")).toHaveAttribute("data-state", "none");
    });
  });
});

// 20261204000100: a step reminder opens /today?routine=<id>&step=<habit id>.
describe("TodayView step link (?routine=<id>&step=<habit id>)", () => {
  let replaceState: ReturnType<typeof vi.spyOn>;
  let scrollIntoView: ReturnType<typeof vi.fn>;

  beforeAll(() => {
    const proto = HTMLDialogElement.prototype;
    if (typeof proto.showModal !== "function") {
      proto.showModal = function (this: HTMLDialogElement) {
        this.setAttribute("open", "");
      };
    }
    if (typeof proto.close !== "function") {
      proto.close = function (this: HTMLDialogElement) {
        this.removeAttribute("open");
        this.dispatchEvent(new Event("close"));
      };
    }
  });

  beforeEach(() => {
    scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView =
      scrollIntoView as unknown as Element["scrollIntoView"];
    replaceState = vi.spyOn(window.history, "replaceState");
  });

  afterEach(() => {
    replaceState.mockRestore();
    window.history.replaceState(null, "", "/");
    // @ts-expect-error -- remove the test double from jsdom's prototype.
    delete Element.prototype.scrollIntoView;
  });

  const morning: RoutineView = {
    id: "r1",
    name: "Morning",
    icon: "sun",
    templateKey: null,
    reminderTime: null,
    reminderDays: [0, 1, 2, 3, 4, 5, 6],
    steps: [
      {
        habitId: "h1",
        title: "Read",
        icon: "book",
        kind: "scheduled",
        targetPerDay: 1,
        durationSeconds: null,
        substeps: [],
      },
      {
        habitId: "h2",
        title: "Drink water",
        icon: "water",
        kind: "scheduled",
        targetPerDay: 3,
        durationSeconds: null,
        substeps: ["Fill the glass", "Drink it"],
      },
    ],
  };
  const evening: RoutineView = {
    ...morning,
    id: "r2",
    name: "Evening",
    steps: [morning.steps[1]!],
  };

  const visit = (search: string) =>
    window.history.replaceState({ k: "nav" }, "", `/today${search}`);
  function renderWith(routines?: RoutineView[]) {
    return render(
      <ToastProvider>
        <TodayView today={day()} routines={routines} />
      </ToastProvider>,
    );
  }
  const player = (name: string) => screen.getByRole("dialog", { name });

  it("opens the routine's player on that step and drops both params", () => {
    visit("?routine=r1&step=h2&tab=x");
    replaceState.mockClear();
    renderWith([morning, evening]);
    expect(player("Morning")).toHaveTextContent("Step 2 of 2");
    expect(player("Morning")).toHaveTextContent("Drink water");
    // The step's sub-steps are there to tick.
    expect(
      within(player("Morning")).getByRole("checkbox", {
        name: "Fill the glass",
      }),
    ).not.toBeChecked();
    expect(screen.queryByRole("dialog", { name: "Evening" })).toBeNull();
    expect(replaceState).toHaveBeenCalledOnce();
    expect(replaceState.mock.calls[0]![0]).toEqual({ k: "nav" });
    expect(window.location.pathname).toBe("/today");
    expect(window.location.search).toBe("?tab=x");
    // Opening the player replaces the card jump.
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("opens the named routine when the habit is in several", () => {
    visit("?routine=r2&step=h2");
    renderWith([morning, evening]);
    expect(player("Evening")).toHaveTextContent("Step 1 of 1");
    expect(screen.queryByRole("dialog", { name: "Morning" })).toBeNull();
  });

  it("completes that step through completeHabit and counts only the steps run", async () => {
    const user = userEvent.setup();
    completeHabit.mockResolvedValue({
      ok: true,
      event: event({ points_awarded: 15 }),
      today: day(),
    });
    visit("?routine=r1&step=h2");
    renderWith([morning]);
    const p = player("Morning");
    await user.click(
      within(p).getByRole("button", { name: "Done: Drink water" }),
    );
    expect(completeHabit).toHaveBeenCalledOnce();
    expect(completeHabit).toHaveBeenCalledWith("h2");
    const done = await within(p).findByTestId("routine-finished");
    const val = (term: string) =>
      within(done).getByText(term, { selector: "dt" }).nextElementSibling!
        .textContent;
    expect([val("Done"), val("Skipped"), val("Points")]).toEqual([
      "1",
      "0",
      "+15",
    ]);
  });

  it("starts from the first step when started again from its card", async () => {
    const user = userEvent.setup();
    visit("?routine=r1&step=h2");
    renderWith([morning]);
    await user.click(
      within(player("Morning")).getByRole("button", { name: "Close routine" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Start Morning" }));
    expect(player("Morning")).toHaveTextContent("Step 1 of 2");
  });

  it("falls back to focusing the routine's Start for a step it doesn't hold", () => {
    visit("?routine=r1&step=nope");
    renderWith([morning]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Start Morning" }),
    );
    expect(window.location.search).toBe("");
  });

  it("ignores an unknown routine, still dropping both params", () => {
    visit("?routine=gone&step=h1");
    replaceState.mockClear();
    expect(() => renderWith([morning])).not.toThrow();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
    expect(replaceState).toHaveBeenCalledOnce();
    expect(window.location.search).toBe("");
  });

  it("ignores a step without routines loaded", () => {
    visit("?routine=r1&step=h1");
    expect(() => renderWith(undefined)).not.toThrow();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(window.location.search).toBe("");
  });

  it("ignores step on a habit link, opening no player", () => {
    visit("?habit=h1&step=h2");
    renderWith([morning]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(card("h1").querySelector("button"));
    expect(window.location.search).toBe("");
  });

  it("only opens once: new routines after the params are gone don't reopen it", async () => {
    const user = userEvent.setup();
    visit("?routine=r1&step=h2");
    const { rerender } = renderWith([morning]);
    await user.click(
      within(player("Morning")).getByRole("button", { name: "Close routine" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    rerender(
      <ToastProvider>
        <TodayView today={day()} routines={[{ ...morning }]} />
      </ToastProvider>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
