import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
  RoutinePlayer,
  type StepOutcome,
} from "@/components/routines/RoutinePlayer";
import type { RoutineStepView, RoutineView } from "@/lib/routines/types";
import type { TodayHabit } from "@/lib/today/types";

// jsdom's <dialog> may lack showModal/close; give it the minimum.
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

afterEach(() => {
  vi.useRealTimers();
});

const step = (
  id: string,
  over: Partial<RoutineStepView> = {},
): RoutineStepView => ({
  habitId: id,
  title: `Habit ${id}`,
  icon: "book",
  kind: "scheduled",
  targetPerDay: 1,
  durationSeconds: null,
  substeps: [],
  ...over,
});

const habit = (id: string, over: Partial<TodayHabit> = {}): TodayHabit => ({
  id,
  title: `Habit ${id}`,
  category: "health",
  icon: "book",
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

const routine = (steps: RoutineStepView[]): RoutineView => ({
  id: "r1",
  name: "Morning",
  icon: "sun",
  templateKey: null,
  reminderTime: null,
  reminderDays: [0, 1, 2, 3, 4, 5, 6],
  steps,
});

function play(
  steps: RoutineStepView[],
  habits: TodayHabit[],
  onComplete: (h: TodayHabit) => Promise<StepOutcome> = vi.fn(async () => ({
    ok: true as const,
    points: 10,
  })),
) {
  const onClose = vi.fn();
  const r = render(
    <RoutinePlayer
      routine={routine(steps)}
      habits={habits}
      streak={3}
      onComplete={onComplete}
      onClose={onClose}
    />,
  );
  return { ...r, onComplete, onClose };
}

const dialog = () => screen.getByRole("dialog", { name: "Morning" });
const doneBtn = (title: string) =>
  screen.getByRole("button", { name: `Done: ${title}` });
const at = (n: number, of: number) =>
  expect(dialog()).toHaveTextContent(`Step ${n} of ${of}`);
const totals = () => {
  const f = screen.getByTestId("routine-finished");
  const val = (term: string) =>
    within(f).getByText(term, { selector: "dt" }).nextElementSibling!
      .textContent;
  return { done: val("Done"), skipped: val("Skipped"), points: val("Points") };
};

describe("RoutinePlayer", () => {
  it("opens as a modal dialog on the first step", () => {
    play([step("a"), step("b")], [habit("a"), habit("b")]);
    expect(dialog()).toHaveAttribute("open");
    at(1, 2);
    expect(dialog()).toHaveTextContent("Habit a");
    expect(dialog()).toHaveTextContent("Once a day");
    // One progress segment per step, decorative: the visible "Step 1 of 2"
    // text is what's read.
    const bar = dialog().querySelector("ol")!;
    expect(bar).toHaveAttribute("aria-hidden", "true");
    expect(bar).not.toHaveAttribute("aria-label");
    expect(bar.children).toHaveLength(2);
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("Done completes the step's habit once and moves on", async () => {
    const user = userEvent.setup();
    const { onComplete } = play(
      [step("a"), step("b")],
      [habit("a"), habit("b")],
    );
    await user.click(doneBtn("Habit a"));
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith(
      expect.objectContaining({ id: "a" }),
    );
    at(2, 2);
    expect(dialog()).toHaveTextContent("Habit b");
  });

  it("ignores a second tap while the first is saving", async () => {
    let resolve!: (o: StepOutcome) => void;
    const onComplete = vi.fn(
      () =>
        new Promise<StepOutcome>((r) => {
          resolve = r;
        }),
    );
    play([step("a"), step("b")], [habit("a"), habit("b")], onComplete);
    const btn = doneBtn("Habit a");
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(btn).toBeDisabled();
    expect(btn).toHaveTextContent(/^Saving/);
    expect(screen.getByRole("button", { name: "Skip" })).toBeDisabled();
    await act(async () => resolve({ ok: true, points: 5 }));
    expect(onComplete).toHaveBeenCalledTimes(1);
    at(2, 2);
  });

  it("Skip moves on without saving", async () => {
    const user = userEvent.setup();
    const { onComplete } = play(
      [step("a"), step("b")],
      [habit("a"), habit("b")],
    );
    await user.click(screen.getByRole("button", { name: "Skip" }));
    expect(onComplete).not.toHaveBeenCalled();
    at(2, 2);
  });

  it("passes over a step already done today with Next, without saving", async () => {
    const user = userEvent.setup();
    const { onComplete } = play(
      [step("a", { targetPerDay: 2 }), step("b")],
      [habit("a", { target: 2, done: 2 }), habit("b")],
    );
    expect(screen.getByRole("status")).toHaveTextContent("Already done today.");
    expect(screen.queryByRole("button", { name: /^Done/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(onComplete).not.toHaveBeenCalled();
    at(2, 2);
  });

  it("passes over a step not on today's list with Next", async () => {
    const user = userEvent.setup();
    const { onComplete } = play(
      [step("gone", { durationSeconds: 60 }), step("b")],
      [habit("b")],
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Not on today's list, so it can't be completed today.",
    );
    // No timer for a step that can't be done.
    expect(screen.queryByRole("timer")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(onComplete).not.toHaveBeenCalled();
    at(2, 2);
  });

  it("keeps the step on an error, and Done can be tried again", async () => {
    const user = userEvent.setup();
    const onComplete = vi
      .fn<(h: TodayHabit) => Promise<StepOutcome>>()
      .mockResolvedValueOnce({ ok: false, reason: "error" })
      .mockResolvedValueOnce({ ok: true, points: 12 });
    play([step("a"), step("b")], [habit("a"), habit("b")], onComplete);
    await user.click(doneBtn("Habit a"));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "That didn't save. Try again, or skip this step.",
    );
    at(1, 2);
    await user.click(doneBtn("Habit a"));
    expect(onComplete).toHaveBeenCalledTimes(2);
    at(2, 2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("moves on when the server says it was already done", async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn(async () => ({
      ok: false as const,
      reason: "done" as const,
    }));
    play([step("a")], [habit("a")], onComplete);
    await user.click(doneBtn("Habit a"));
    expect(totals()).toEqual({ done: "1", skipped: "0", points: "+0" });
  });

  it("shows progress toward a multi-target habit", () => {
    play(
      [step("a", { targetPerDay: 3 })],
      [habit("a", { target: 3, done: 1 })],
    );
    expect(dialog()).toHaveTextContent("1 of 3 done today");
    expect(dialog()).toHaveTextContent(`3${String.fromCharCode(0xd7)} a day`);
  });

  it("finishes with totals: done (incl. already), skipped (incl. not today), points", async () => {
    const user = userEvent.setup();
    const onComplete = vi
      .fn<(h: TodayHabit) => Promise<StepOutcome>>()
      .mockResolvedValueOnce({ ok: true, points: 12 })
      .mockResolvedValueOnce({ ok: true, points: 30 });
    const { onClose } = play(
      [step("a"), step("b"), step("c"), step("d"), step("e")],
      [habit("a"), habit("b"), habit("c", { done: 1 }), habit("e")],
      onComplete,
    );
    await user.click(doneBtn("Habit a"));
    await user.click(screen.getByRole("button", { name: "Skip" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(doneBtn("Habit e"));
    expect(screen.getByText("Routine complete")).toBeInTheDocument();
    expect(totals()).toEqual({ done: "3", skipped: "2", points: "+42" });
    expect(dialog()).toHaveTextContent("Streak: 3 days");
    // Every segment is past: done/already filled, skipped/not-today dimmed.
    const segs = [...dialog().querySelector("ol")!.children];
    expect(segs.map((li) => li.classList.contains("bg-cyan"))).toEqual([
      true,
      false,
      true,
      false,
      true,
    ]);
    expect(dialog()).not.toHaveTextContent(/Step \d of 5/);
    expect(onComplete).toHaveBeenCalledTimes(2);

    await user.click(screen.getByRole("button", { name: "Back to Today" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("closes from the header at any step", async () => {
    const user = userEvent.setup();
    const { onClose, onComplete } = play([step("a")], [habit("a")]);
    await user.click(screen.getByRole("button", { name: "Close routine" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("runs a step's timer only as a guide", async () => {
    vi.useFakeTimers();
    const onComplete = vi.fn(async () => ({ ok: true as const, points: 1 }));
    play(
      [step("a", { durationSeconds: 65 }), step("b", { durationSeconds: 10 })],
      [habit("a"), habit("b")],
      onComplete,
    );
    const timer = () => screen.getByRole("timer");
    expect(timer()).toHaveTextContent("1:05");
    expect(timer()).toHaveAccessibleName("1:05 left");
    expect(dialog()).toHaveTextContent("1 min 5 s");

    // Nothing ticks until it's started.
    act(() => vi.advanceTimersByTime(5_000));
    expect(timer()).toHaveTextContent("1:05");

    fireEvent.click(screen.getByRole("button", { name: "Start timer" }));
    act(() => vi.advanceTimersByTime(3_000));
    expect(timer()).toHaveTextContent("1:02");

    fireEvent.click(screen.getByRole("button", { name: "Pause timer" }));
    act(() => vi.advanceTimersByTime(10_000));
    expect(timer()).toHaveTextContent("1:02");

    fireEvent.click(screen.getByRole("button", { name: "Start timer" }));
    act(() => vi.advanceTimersByTime(120_000));
    expect(timer()).toHaveTextContent("0:00");
    expect(screen.getByRole("button", { name: "Time's up" })).toBeDisabled();
    // Reaching zero completes nothing.
    expect(onComplete).not.toHaveBeenCalled();

    // Done works whether or not the timer ran; the next step starts fresh.
    await act(async () => {
      fireEvent.click(doneBtn("Habit a"));
    });
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(timer()).toHaveTextContent("0:10");
    expect(
      screen.getByRole("button", { name: "Start timer" }),
    ).not.toBeDisabled();
  });

  it("starts a fresh run each time it's mounted", async () => {
    const user = userEvent.setup();
    const steps = [step("a"), step("b")];
    const habits = [habit("a"), habit("b")];
    const { unmount } = play(steps, habits);
    await user.click(screen.getByRole("button", { name: "Skip" }));
    at(2, 2);
    unmount();
    play(steps, habits);
    at(1, 2);
  });
});

describe("RoutinePlayer startAt (a step reminder)", () => {
  function playFrom(
    startAt: number,
    steps: RoutineStepView[],
    habits: TodayHabit[],
  ) {
    const onComplete = vi.fn(async () => ({ ok: true as const, points: 10 }));
    render(
      <RoutinePlayer
        routine={routine(steps)}
        habits={habits}
        streak={3}
        onComplete={onComplete}
        onClose={vi.fn()}
        startAt={startAt}
      />,
    );
    return { onComplete };
  }
  const four = ["a", "b", "c", "d"];
  const segs = () => [...dialog().querySelector("ol")!.children];

  it("opens on that step, and earlier steps count as neither done nor skipped", async () => {
    const user = userEvent.setup();
    const { onComplete } = playFrom(
      2,
      four.map((x) => step(x)),
      four.map((x) => habit(x)),
    );
    at(3, 4);
    expect(dialog()).toHaveTextContent("Habit c");
    // The steps before are untouched; this one is current.
    expect(segs().map((li) => li.className)).toEqual([
      expect.stringContaining("bg-surface-2"),
      expect.stringContaining("bg-surface-2"),
      expect.stringContaining("bg-cyan/50"),
      expect.stringContaining("bg-surface-2"),
    ]);
    await user.click(doneBtn("Habit c"));
    at(4, 4);
    await user.click(screen.getByRole("button", { name: "Skip" }));
    expect(totals()).toEqual({ done: "1", skipped: "1", points: "+10" });
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete.mock.calls[0]).toEqual([habit("c")]);
    // Finished: the two never shown aren't marked done or skipped.
    expect(segs().map((li) => li.className)).toEqual([
      expect.stringContaining("bg-surface-2"),
      expect.stringContaining("bg-surface-2"),
      expect.stringMatching(/^bg-cyan /),
      expect.stringContaining("bg-white/30"),
    ]);
  });

  it("counts not-today and already-done steps after startAt as before", async () => {
    const user = userEvent.setup();
    playFrom(
      1,
      four.map((x) => step(x)),
      [habit("a"), habit("b", { done: 1 }), habit("d")],
    );
    at(2, 4);
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(doneBtn("Habit d"));
    expect(totals()).toEqual({ done: "2", skipped: "1", points: "+10" });
  });

  it.each([
    [-3, 1],
    [0, 1],
    [1.9, 2],
    [3, 3],
    [99, 3],
    [Number.NaN, 1],
    [Number.POSITIVE_INFINITY, 3],
    [Number.NEGATIVE_INFINITY, 1],
  ])("clamps startAt %s to step %i", (startAt, shown) => {
    playFrom(
      startAt,
      ["a", "b", "c"].map((x) => step(x)),
      ["a", "b", "c"].map((x) => habit(x)),
    );
    at(shown, 3);
  });
});

describe("RoutinePlayer sub-steps", () => {
  const legend = () => dialog().querySelector("fieldset legend");
  const box = (name: string) => screen.getByRole("checkbox", { name });

  it("lists a step's sub-steps to tick, counting what's left", async () => {
    const user = userEvent.setup();
    const { onComplete } = play(
      [step("a", { substeps: ["Cleanse", "Tone", "Moisturise"] })],
      [habit("a")],
    );
    expect(screen.getByRole("group")).toBeInTheDocument();
    expect(legend()).toHaveTextContent("Habit a: 3 of 3 to go");
    expect(box("Tone")).not.toBeChecked();
    await user.click(box("Tone"));
    expect(box("Tone")).toBeChecked();
    expect(legend()).toHaveTextContent("Habit a: 2 of 3 to go");
    await user.click(box("Cleanse"));
    await user.click(box("Moisturise"));
    expect(legend()).toHaveTextContent("Habit a: all sub-steps ticked");
    await user.click(box("Tone"));
    expect(legend()).toHaveTextContent("Habit a: 1 of 3 to go");
    // Ticks save nothing.
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("lets Done complete the step with sub-steps left", async () => {
    const user = userEvent.setup();
    const { onComplete } = play(
      [step("a", { substeps: ["One", "Two"] }), step("b")],
      [habit("a"), habit("b")],
    );
    await user.click(doneBtn("Habit a"));
    expect(onComplete).toHaveBeenCalledTimes(1);
    at(2, 2);
    // A step without sub-steps shows no list.
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("starts each step's ticks clear, even with the same sub-steps", async () => {
    const user = userEvent.setup();
    play(
      [
        step("a", { substeps: ["Rinse", "Dry"] }),
        step("b", { substeps: ["Rinse", "Dry"] }),
      ],
      [habit("a"), habit("b")],
    );
    await user.click(box("Rinse"));
    await user.click(box("Dry"));
    expect(legend()).toHaveTextContent("all sub-steps ticked");
    await user.click(screen.getByRole("button", { name: "Skip" }));
    at(2, 2);
    expect(legend()).toHaveTextContent("Habit b: 2 of 2 to go");
    expect(box("Rinse")).not.toBeChecked();
    expect(box("Dry")).not.toBeChecked();
  });
  it("shows a timer and sub-steps together without a key clash", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      play(
        [step("a", { durationSeconds: 60, substeps: ["Warm up"] })],
        [habit("a")],
      );
      expect(screen.getByRole("timer")).toBeInTheDocument();
      expect(box("Warm up")).toBeInTheDocument();
      expect(
        err.mock.calls.some((c) => String(c[0]).includes("same key")),
      ).toBe(false);
    } finally {
      err.mockRestore();
    }
  });

  it("hides sub-steps on a step that can't be done", () => {
    play(
      [step("a", { substeps: ["Cleanse"] })],
      [habit("a", { done: 1, target: 1 })],
    );
    expect(screen.getByText("Already done today.")).toBeInTheDocument();
    expect(screen.queryByRole("group")).toBeNull();
  });
});
