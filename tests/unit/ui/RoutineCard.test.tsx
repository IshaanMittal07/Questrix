import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { RoutineStepView, RoutineView } from "@/lib/routines/types";

const duplicateRoutine = vi.fn();
const deleteRoutine = vi.fn();
vi.mock("@/lib/routines/actions", () => ({
  duplicateRoutine: (...a: unknown[]) => duplicateRoutine(...a),
  deleteRoutine: (...a: unknown[]) => deleteRoutine(...a),
}));

const { RoutineCard } = await import("@/components/routines/RoutineCard");
const { RoutinesSection } =
  await import("@/components/routines/RoutinesSection");

const step = (
  n: number,
  over: Partial<RoutineStepView> = {},
): RoutineStepView => ({
  habitId: `h${n}`,
  title: `Step ${n}`,
  icon: "book",
  kind: "scheduled",
  targetPerDay: 1,
  durationSeconds: null,
  substeps: [],
  ...over,
});

const routine = (n: number, over: Partial<RoutineView> = {}): RoutineView => ({
  id: "r1",
  name: "Morning",
  icon: "sun",
  templateKey: "morning",
  reminderTime: null,
  reminderDays: [0, 1, 2, 3, 4, 5, 6],
  steps: Array.from({ length: n }, (_, i) => step(i + 1)),
  ...over,
});

const handlers = () => ({
  onStart: vi.fn(),
  onDuplicate: vi.fn(),
  onDelete: vi.fn(),
});

beforeEach(() => {
  duplicateRoutine.mockReset();
  deleteRoutine.mockReset();
});

describe("RoutineCard", () => {
  it("shows the reminder when there is one", () => {
    const { rerender } = render(
      <RoutineCard routine={routine(2)} {...handlers()} />,
    );
    expect(screen.queryByText(/Reminder:/)).toBeNull();
    rerender(
      <RoutineCard
        routine={routine(2, { reminderTime: "07:30", reminderDays: [1, 3] })}
        {...handlers()}
      />,
    );
    expect(screen.getByText(/Mon, Wed at 7:30 AM/)).toBeInTheDocument();
  });

  it("lists the first 3 steps and says how many more", () => {
    const r = routine(5, {
      steps: [
        step(1, { durationSeconds: 300 }),
        step(2, { kind: "anytime" }),
        step(3, { targetPerDay: 2 }),
        step(4),
        step(5),
      ],
    });
    render(<RoutineCard routine={r} {...handlers()} />);
    const card = screen.getByRole("article", { name: "Morning" });
    expect(card).toHaveTextContent("5 steps");
    const list = within(card).getByRole("list", { name: "Morning steps" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual([
      "Step 15 min",
      "Step 2Checklist",
      `Step 3${"2"}${String.fromCharCode(0xd7)} a day`,
    ]);
    expect(card).toHaveTextContent(/and 2 more/);
    expect(card.querySelector("svg[data-icon]")).toHaveAttribute(
      "data-icon",
      "sun",
    );
  });

  it.each([
    [1, "1 step"],
    [3, "3 steps"],
  ])("with %d steps says %s and nothing more", (n, count) => {
    render(<RoutineCard routine={routine(n)} {...handlers()} />);
    const card = screen.getByRole("article", { name: "Morning" });
    expect(card).toHaveTextContent(count);
    expect(card).not.toHaveTextContent(/more/);
  });

  it("starts the routine", async () => {
    const user = userEvent.setup();
    const h = handlers();
    render(<RoutineCard routine={routine(2)} {...h} />);
    await user.click(screen.getByRole("button", { name: "Start Morning" }));
    expect(h.onStart).toHaveBeenCalledTimes(1);
  });

  it("can't start with no active steps, and links to edit it", async () => {
    const user = userEvent.setup();
    const h = handlers();
    render(<RoutineCard routine={routine(0)} {...h} />);
    const start = screen.getByRole("button", { name: "Start Morning" });
    expect(start).toBeDisabled();
    await user.click(start);
    expect(h.onStart).not.toHaveBeenCalled();
    expect(screen.getByText(/their habits were archived/)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Edit the routine" }),
    ).toHaveAttribute("href", "/routines/r1/edit");
    expect(screen.queryByRole("list", { name: "Morning steps" })).toBeNull();
  });

  it("has a menu to edit and duplicate", async () => {
    const user = userEvent.setup();
    const h = handlers();
    render(<RoutineCard routine={routine(2)} {...h} />);
    await user.click(screen.getByLabelText("More for Morning"));
    expect(screen.getByRole("link", { name: "Edit" })).toHaveAttribute(
      "href",
      "/routines/r1/edit",
    );
    await user.click(screen.getByRole("button", { name: "Duplicate" }));
    expect(h.onDuplicate).toHaveBeenCalledTimes(1);
  });

  it("asks before deleting, and can cancel", async () => {
    const user = userEvent.setup();
    const h = handlers();
    render(<RoutineCard routine={routine(2)} {...h} />);
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(h.onDelete).not.toHaveBeenCalled();
    const confirm = screen.getByRole("group", { name: "Delete Morning?" });
    expect(confirm).toHaveTextContent("Its habits stay.");
    // The confirm replaces Start.
    expect(screen.queryByRole("button", { name: "Start Morning" })).toBeNull();

    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: "Delete Morning?" })).toBeNull();
    expect(h.onDelete).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(
      within(screen.getByRole("group", { name: "Delete Morning?" })).getByRole(
        "button",
        { name: "Delete" },
      ),
    );
    expect(h.onDelete).toHaveBeenCalledTimes(1);
  });

  it("disables duplicate and delete while busy", () => {
    render(<RoutineCard routine={routine(2)} busy {...handlers()} />);
    expect(screen.getByRole("button", { name: "Duplicate" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
  });
});

describe("RoutinesSection", () => {
  it("invites creating one when there are none", () => {
    render(<RoutinesSection routines={[]} onStart={vi.fn()} />);
    expect(
      screen.getByRole("heading", { name: "Routines" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Create a routine/ }),
    ).toHaveAttribute("href", "/routines/new");
    // The header "+" only shows once there's a routine.
    expect(screen.queryByRole("link", { name: "New routine" })).toBeNull();
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("lists routines with a New routine link, and hands Start up", async () => {
    const user = userEvent.setup();
    const onStart = vi.fn();
    const a = routine(2);
    const b = routine(1, { id: "r2", name: "Evening" });
    render(<RoutinesSection routines={[a, b]} onStart={onStart} />);
    expect(screen.getByRole("link", { name: "New routine" })).toHaveAttribute(
      "href",
      "/routines/new",
    );
    expect(screen.getAllByRole("article")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Start Evening" }));
    expect(onStart).toHaveBeenCalledWith(b);
  });

  it("duplicates and announces it", async () => {
    const user = userEvent.setup();
    duplicateRoutine.mockResolvedValue({ ok: true, data: { id: "r9" } });
    render(<RoutinesSection routines={[routine(2)]} onStart={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Duplicate" }));
    expect(duplicateRoutine).toHaveBeenCalledWith("r1");
    expect(await screen.findByText("Duplicated Morning.")).toHaveAttribute(
      "role",
      "status",
    );
  });

  it("deletes after confirming", async () => {
    const user = userEvent.setup();
    deleteRoutine.mockResolvedValue({ ok: true, data: undefined });
    render(<RoutinesSection routines={[routine(2)]} onStart={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(deleteRoutine).not.toHaveBeenCalled();
    await user.click(
      within(screen.getByRole("group", { name: "Delete Morning?" })).getByRole(
        "button",
        { name: "Delete" },
      ),
    );
    expect(deleteRoutine).toHaveBeenCalledWith("r1");
    expect(await screen.findByText("Deleted Morning.")).toBeInTheDocument();
  });

  it("shows a server error, and a network error", async () => {
    const user = userEvent.setup();
    duplicateRoutine.mockResolvedValueOnce({
      ok: false,
      code: "at_cap",
      error: "You can have up to 10 routines. Delete one first.",
    });
    render(<RoutinesSection routines={[routine(2)]} onStart={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Duplicate" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You can have up to 10 routines. Delete one first.",
    );

    duplicateRoutine.mockRejectedValueOnce(new Error("offline"));
    await user.click(await screen.findByRole("button", { name: "Duplicate" }));
    await act(async () => {});
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't reach the server. Try again.",
    );
  });
});
