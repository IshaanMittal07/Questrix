import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { StepChoice } from "@/components/routines/RoutineForm";
import type { RoutineView } from "@/lib/routines/types";

const saveRoutine = vi.fn();
vi.mock("@/lib/routines/actions", () => ({
  saveRoutine: (...a: unknown[]) => saveRoutine(...a),
}));
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const { RoutineForm } = await import("@/components/routines/RoutineForm");

const choice = (
  id: string,
  title: string,
  category: string,
  template_key: string | null = null,
): StepChoice => ({ id, title, icon: "book", category, template_key });

const HABITS: StepChoice[] = [
  choice("plan", "Plan top 3", "career", "plan_top_3"),
  choice("water", "Drink water", "nutrition", "drink_water"),
  choice("stretch", "Stretch", "fitness", "stretch"),
  choice("cream", "Skincare", "self_care"),
  choice("money", "Log spending", "finance"),
];

const stepTitles = () =>
  within(screen.getByTestId("routine-steps"))
    .getAllByRole("listitem")
    .map((li) => li.querySelector(".truncate")?.textContent);
const lastSave = () => saveRoutine.mock.calls.at(-1)!;
const name = () => screen.getByLabelText("Name", { exact: true });
const addSelect = () => screen.getByLabelText("Habit to add");

beforeEach(() => {
  saveRoutine.mockReset();
  saveRoutine.mockResolvedValue({ ok: true, data: { id: "new" } });
  push.mockReset();
});

describe("RoutineForm (create)", { timeout: 20_000 }, () => {
  it("starts empty, with templates and the sun icon", () => {
    render(<RoutineForm habits={HABITS} />);
    expect(
      screen.getByRole("heading", { name: "Start from a template" }),
    ).toBeInTheDocument();
    expect(name()).toHaveValue("");
    expect(screen.getByRole("radio", { name: "Morning" })).toBeChecked();
    expect(screen.getByText(/No steps yet/)).toBeInTheDocument();
    expect(screen.getByText("· 0")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Create routine" }),
    ).toBeInTheDocument();
  });

  it("fills name, icon and suggested steps from a template", async () => {
    const user = userEvent.setup();
    render(<RoutineForm habits={HABITS} />);
    const tpl = screen.getByRole("button", { name: /Morning reset/ });
    await user.click(tpl);
    expect(tpl).toHaveAttribute("aria-pressed", "true");
    expect(name()).toHaveValue("Morning reset");
    expect(screen.getByRole("radio", { name: "Morning" })).toBeChecked();
    // Template matches in its order, then its categories (self_care, health).
    expect(stepTitles()).toEqual([
      "Drink water",
      "Stretch",
      "Plan top 3",
      "Skincare",
    ]);
    expect(screen.getByLabelText("Timer for Stretch")).toHaveValue("300");
    expect(screen.getByLabelText("Timer for Drink water")).toHaveValue("0");
    expect(
      screen.getByText(/Filled in from Morning reset with 4 of your habits/),
    ).toHaveAttribute("role", "status");

    await user.click(screen.getByRole("button", { name: "Create routine" }));
    expect(saveRoutine).toHaveBeenCalledTimes(1);
    expect(lastSave()).toEqual([
      null,
      {
        name: "Morning reset",
        icon: "sun",
        template_key: "morning",
        reminder_time: null,
        reminder_days: [0, 1, 2, 3, 4, 5, 6],
        steps: [
          { habit_id: "water", duration_seconds: null, substeps: [] },
          { habit_id: "stretch", duration_seconds: 300, substeps: [] },
          { habit_id: "plan", duration_seconds: null, substeps: [] },
          { habit_id: "cream", duration_seconds: null, substeps: [] },
        ],
      },
    ]);
    expect(push).toHaveBeenCalledWith("/today");
  });

  it("says so when no habit matches a template", async () => {
    const user = userEvent.setup();
    render(
      <RoutineForm habits={[choice("money", "Log spending", "finance")]} />,
    );
    await user.click(screen.getByRole("button", { name: /Workout/ }));
    expect(name()).toHaveValue("Workout");
    expect(screen.getByRole("radio", { name: "Weights" })).toBeChecked();
    expect(
      screen.getByText(/None of your habits match yet/),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("routine-steps")).toBeNull();
  });

  it("adds, reorders, times and removes steps, then saves them in order", async () => {
    const user = userEvent.setup();
    render(<RoutineForm habits={HABITS} />);
    await user.type(name(), "My mornings");
    const add = screen.getByRole("button", { name: "Add step" });
    expect(add).toBeDisabled();
    for (const v of ["water", "stretch", "money"]) {
      await user.selectOptions(addSelect(), v);
      await user.click(add);
    }
    expect(stepTitles()).toEqual(["Drink water", "Stretch", "Log spending"]);
    expect(screen.getByText("· 3")).toBeInTheDocument();
    // An added habit leaves the picker.
    expect(
      within(addSelect()).queryByRole("option", { name: "Drink water" }),
    ).toBeNull();
    expect(addSelect()).toHaveValue("");

    expect(
      screen.getByRole("button", { name: "Move Drink water up" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Move Log spending down" }),
    ).toBeDisabled();
    await user.click(
      screen.getByRole("button", { name: "Move Log spending up" }),
    );
    expect(stepTitles()).toEqual(["Drink water", "Log spending", "Stretch"]);
    await user.click(
      screen.getByRole("button", { name: "Move Drink water down" }),
    );
    expect(stepTitles()).toEqual(["Log spending", "Drink water", "Stretch"]);

    await user.selectOptions(screen.getByLabelText("Timer for Stretch"), "600");
    await user.selectOptions(
      screen.getByLabelText("Timer for Stretch"),
      "1200",
    );
    await user.selectOptions(
      screen.getByLabelText("Timer for Drink water"),
      "60",
    );
    await user.selectOptions(
      screen.getByLabelText("Timer for Drink water"),
      "0",
    );

    await user.click(
      screen.getByRole("button", { name: "Remove Log spending" }),
    );
    expect(stepTitles()).toEqual(["Drink water", "Stretch"]);
    // Removed, so it can be added again.
    expect(
      within(addSelect()).getByRole("option", { name: "Log spending" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Water" }));
    await user.click(screen.getByRole("button", { name: "Create routine" }));
    expect(lastSave()).toEqual([
      null,
      {
        name: "My mornings",
        icon: "water",
        template_key: null,
        reminder_time: null,
        reminder_days: [0, 1, 2, 3, 4, 5, 6],
        steps: [
          { habit_id: "water", duration_seconds: null, substeps: [] },
          { habit_id: "stretch", duration_seconds: 1200, substeps: [] },
        ],
      },
    ]);
  });

  it("offers each habit once, and says when all are steps", async () => {
    const user = userEvent.setup();
    render(<RoutineForm habits={HABITS.slice(0, 2)} />);
    for (const v of ["plan", "water"]) {
      await user.selectOptions(addSelect(), v);
      await user.click(screen.getByRole("button", { name: "Add step" }));
    }
    expect(addSelect()).toBeDisabled();
    expect(
      within(addSelect()).getByRole("option", {
        name: "Every habit is a step",
      }),
    ).toBeInTheDocument();
  });

  it("stops at 20 steps, one per active habit at most", () => {
    const many = Array.from({ length: 21 }, (_, i) =>
      choice(`h${i}`, `Habit ${i}`, "other"),
    );
    render(<RoutineForm habits={many} />);
    // fireEvent, not userEvent: 40 simulated interactions are slow under load.
    for (let i = 0; i < 20; i++) {
      fireEvent.change(addSelect(), { target: { value: `h${i}` } });
      fireEvent.click(screen.getByRole("button", { name: "Add step" }));
    }
    expect(screen.getByText("· 20")).toBeInTheDocument();
    expect(addSelect()).toBeDisabled();
    expect(
      within(addSelect()).getByRole("option", { name: "This routine is full" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add step" })).toBeDisabled();
  });

  it("links to adding a habit when there are none", () => {
    render(<RoutineForm habits={[]} />);
    expect(screen.getByRole("link", { name: "Add a habit" })).toHaveAttribute(
      "href",
      "/habits/new",
    );
    expect(screen.queryByLabelText("Habit to add")).toBeNull();
  });

  it("shows a name error on the name and focuses it", async () => {
    const user = userEvent.setup();
    saveRoutine.mockResolvedValueOnce({
      ok: false,
      code: "invalid",
      error: "Give the routine a name",
      field: "name",
    });
    render(<RoutineForm habits={HABITS} />);
    await user.click(screen.getByRole("button", { name: "Create routine" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Give the routine a name",
    );
    await waitFor(() => expect(name()).toHaveFocus());
    expect(name()).toHaveAttribute("aria-invalid", "true");
    expect(name()).toHaveAccessibleDescription("Give the routine a name");
    expect(push).not.toHaveBeenCalled();
  });

  it("focuses the step picker on a steps error", async () => {
    const user = userEvent.setup();
    saveRoutine.mockResolvedValueOnce({
      ok: false,
      code: "invalid",
      error: "A step's habit was archived or changed. Refresh and try again.",
      field: "steps",
    });
    render(<RoutineForm habits={HABITS} />);
    await user.type(name(), "R");
    await user.click(screen.getByRole("button", { name: "Create routine" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /archived or changed/,
    );
    expect(addSelect()).toHaveFocus();
    expect(name()).not.toHaveAttribute("aria-invalid");
  });

  it("shows a network error", async () => {
    const user = userEvent.setup();
    saveRoutine.mockRejectedValueOnce(new Error("offline"));
    render(<RoutineForm habits={HABITS} />);
    await user.click(screen.getByRole("button", { name: "Create routine" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't reach the server. Try again.",
    );
  });
});

describe("RoutineForm (edit)", { timeout: 20_000 }, () => {
  const initial: RoutineView = {
    id: "r1",
    name: "Evening",
    icon: "moon",
    templateKey: "evening",
    reminderTime: null,
    reminderDays: [0, 1, 2, 3, 4, 5, 6],
    steps: [
      {
        habitId: "cream",
        title: "Skincare",
        icon: "book",
        kind: "scheduled",
        targetPerDay: 1,
        durationSeconds: 120,
        substeps: [],
      },
      {
        habitId: "plan",
        title: "Plan top 3",
        icon: "book",
        kind: "scheduled",
        targetPerDay: 1,
        durationSeconds: null,
        substeps: [],
      },
    ],
  };

  it("pre-fills, hides templates and saves by id", async () => {
    const user = userEvent.setup();
    render(<RoutineForm habits={HABITS} initial={initial} />);
    expect(screen.queryByText("Start from a template")).toBeNull();
    expect(name()).toHaveValue("Evening");
    expect(screen.getByRole("radio", { name: "Wind down" })).toBeChecked();
    expect(stepTitles()).toEqual(["Skincare", "Plan top 3"]);
    expect(screen.getByLabelText("Timer for Skincare")).toHaveValue("120");
    await user.click(screen.getByRole("button", { name: "Save routine" }));
    expect(lastSave()).toEqual([
      "r1",
      {
        name: "Evening",
        icon: "moon",
        template_key: "evening",
        reminder_time: null,
        reminder_days: [0, 1, 2, 3, 4, 5, 6],
        steps: [
          { habit_id: "cream", duration_seconds: 120, substeps: [] },
          { habit_id: "plan", duration_seconds: null, substeps: [] },
        ],
      },
    ]);
    expect(push).toHaveBeenCalledWith("/today");
  });

  it("labels a saved timer under a minute in seconds", () => {
    render(
      <RoutineForm
        habits={HABITS}
        initial={{
          ...initial,
          steps: [{ ...initial.steps[0], durationSeconds: 45 }],
        }}
      />,
    );
    expect(
      within(screen.getByLabelText("Timer for Skincare")).getByRole("option", {
        name: "45 s",
        selected: true,
      }),
    ).toBeInTheDocument();
  });

  it("keeps a saved timer that isn't on the list as its own option", async () => {
    const user = userEvent.setup();
    render(
      <RoutineForm
        habits={HABITS}
        initial={{
          ...initial,
          steps: [{ ...initial.steps[0], durationSeconds: 150 }],
        }}
      />,
    );
    const timer = screen.getByLabelText("Timer for Skincare");
    expect(timer).toHaveValue("150");
    expect(
      within(timer).getByRole("option", { name: "2 min 30 s", selected: true }),
    ).toBeInTheDocument();
    // In order among the others.
    const labels = within(timer)
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(labels.slice(0, 4)).toEqual([
      "No timer",
      "1 min",
      "2 min",
      "2 min 30 s",
    ]);
    // Only the step's own odd value is added.
    expect(
      within(screen.getByLabelText("Timer for Skincare")).getAllByRole(
        "option",
      ),
    ).toHaveLength(13);
    await user.click(screen.getByRole("button", { name: "Save routine" }));
    expect(lastSave()[1]).toMatchObject({
      steps: [{ habit_id: "cream", duration_seconds: 150 }],
    });
  });
});

describe("RoutineForm (timers and icon group)", { timeout: 20_000 }, () => {
  const firstRow = () =>
    within(screen.getByTestId("icon-picker-category"))
      .getAllByRole("radio")
      .map((r) => r.getAttribute("value"));

  it("offers timers from none to 60 min, including 50 min", async () => {
    const user = userEvent.setup();
    render(<RoutineForm habits={HABITS} />);
    await user.selectOptions(addSelect(), "water");
    await user.click(screen.getByRole("button", { name: "Add step" }));
    const timer = screen.getByLabelText("Timer for Drink water");
    expect(
      within(timer)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual([
      "No timer",
      "1 min",
      "2 min",
      "5 min",
      "10 min",
      "15 min",
      "20 min",
      "25 min",
      "30 min",
      "45 min",
      "50 min",
      "60 min",
    ]);
    await user.selectOptions(timer, "3000");
    await user.type(name(), "R");
    await user.click(screen.getByRole("button", { name: "Create routine" }));
    expect(lastSave()[1]).toMatchObject({
      steps: [{ habit_id: "water", duration_seconds: 3000 }],
    });
  });

  it("keeps the picker's first row when an icon is picked elsewhere", async () => {
    const user = userEvent.setup();
    render(<RoutineForm habits={HABITS} />);
    const before = firstRow();
    expect(before).toContain("sun");
    await user.click(screen.getByRole("radio", { name: "Water" }));
    expect(screen.getByRole("radio", { name: "Water" })).toBeChecked();
    // The picked radio doesn't jump rows (and lose focus).
    expect(firstRow()).toEqual(before);
    expect(screen.getByRole("radio", { name: "Water" })).toHaveFocus();
  });

  it("moves the first row to a template's icon category", async () => {
    const user = userEvent.setup();
    render(<RoutineForm habits={HABITS} />);
    await user.click(screen.getByRole("button", { name: /Workout/ }));
    expect(firstRow()).toContain("dumbbell");
    expect(firstRow()).not.toContain("sun");
    expect(screen.getByRole("radio", { name: "Weights" })).toBeChecked();
  });

  it("starts an edit on the saved icon's category", () => {
    render(
      <RoutineForm
        habits={HABITS}
        initial={{
          id: "r1",
          name: "R",
          icon: "water",
          templateKey: null,
          reminderTime: null,
          reminderDays: [0, 1, 2, 3, 4, 5, 6],
          steps: [],
        }}
      />,
    );
    expect(firstRow()).toContain("water");
    expect(screen.getByRole("radio", { name: "Water" })).toBeChecked();
  });
});

describe("RoutineForm reminder", { timeout: 20_000 }, () => {
  async function withStep() {
    const user = userEvent.setup();
    render(<RoutineForm habits={HABITS} />);
    await user.type(name(), "Morning");
    await user.selectOptions(addSelect(), "water");
    await user.click(screen.getByRole("button", { name: "Add step" }));
    return user;
  }

  it("is off by default and saves no reminder", async () => {
    const user = await withStep();
    expect(
      screen.getByRole("checkbox", { name: /Remind me/ }),
    ).not.toBeChecked();
    expect(screen.queryByLabelText("Reminder time")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Create routine" }));
    expect(lastSave()[1]).toMatchObject({ reminder_time: null });
  });

  it("saves the picked time and days", async () => {
    const user = await withStep();
    await user.click(screen.getByRole("checkbox", { name: /Remind me/ }));
    const time = screen.getByLabelText("Reminder time");
    expect(time).toHaveValue("08:00");
    await user.clear(time);
    await user.type(time, "06:45");
    // Every day by default; turn off Sunday and Saturday.
    await user.click(screen.getByRole("button", { name: "Sunday" }));
    await user.click(screen.getByRole("button", { name: "Saturday" }));
    expect(screen.getByRole("button", { name: "Sunday" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await user.click(screen.getByRole("button", { name: "Create routine" }));
    expect(lastSave()[1]).toMatchObject({
      reminder_time: "06:45",
      reminder_days: [1, 2, 3, 4, 5],
    });
  });

  it("hints when no day is picked", async () => {
    const user = await withStep();
    await user.click(screen.getByRole("checkbox", { name: /Remind me/ }));
    for (const d of [
      "Sunday",
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
    ]) {
      await user.click(screen.getByRole("button", { name: d }));
    }
    expect(screen.getByText(/Pick at least one day/)).toHaveAttribute(
      "role",
      "status",
    );
  });

  it("saves with the reminder off even after every day was unpicked", async () => {
    const user = await withStep();
    const remind = screen.getByRole("checkbox", { name: /Remind me/ });
    await user.click(remind);
    for (const d of [
      "Sunday",
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
    ]) {
      await user.click(screen.getByRole("button", { name: d }));
    }
    await user.click(remind);
    await user.click(screen.getByRole("button", { name: "Create routine" }));
    expect(lastSave()[1]).toMatchObject({
      reminder_time: null,
      reminder_days: [0, 1, 2, 3, 4, 5, 6],
    });
  });

  it("keeps a partial day choice when the reminder is switched off", async () => {
    const user = await withStep();
    const remind = screen.getByRole("checkbox", { name: /Remind me/ });
    await user.click(remind);
    await user.click(screen.getByRole("button", { name: "Sunday" }));
    await user.click(remind);
    await user.click(screen.getByRole("button", { name: "Create routine" }));
    expect(lastSave()[1]).toMatchObject({
      reminder_time: null,
      reminder_days: [1, 2, 3, 4, 5, 6],
    });
  });

  it("pre-fills a saved reminder when editing", () => {
    render(
      <RoutineForm
        habits={HABITS}
        initial={{
          id: "r1",
          name: "R",
          icon: "water",
          templateKey: null,
          reminderTime: "21:15",
          reminderDays: [2],
          steps: [],
        }}
      />,
    );
    expect(screen.getByRole("checkbox", { name: /Remind me/ })).toBeChecked();
    expect(screen.getByLabelText("Reminder time")).toHaveValue("21:15");
    expect(screen.getByRole("button", { name: "Tuesday" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Monday" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });
});

describe("RoutineForm sub-steps", { timeout: 20_000 }, () => {
  const skincare = (substeps: string[]): RoutineView => ({
    id: "r1",
    name: "Evening",
    icon: "moon",
    templateKey: null,
    reminderTime: null,
    reminderDays: [0, 1, 2, 3, 4, 5, 6],
    steps: [
      {
        habitId: "cream",
        title: "Skincare",
        icon: "book",
        kind: "scheduled",
        targetPerDay: 1,
        durationSeconds: null,
        substeps,
      },
      {
        habitId: "plan",
        title: "Plan top 3",
        icon: "book",
        kind: "scheduled",
        targetPerDay: 1,
        durationSeconds: 60,
        substeps: [],
      },
    ],
  });
  const rows = (title: string) =>
    within(screen.getByRole("list", { name: `Sub-steps for ${title}` }))
      .getAllByRole("textbox")
      .map((i) => (i as HTMLInputElement).value);
  const savedSteps = () =>
    (lastSave()[1] as { steps: { habit_id: string; substeps: string[] }[] })
      .steps;

  it("pre-fills saved sub-steps and saves them with their step", async () => {
    const user = userEvent.setup();
    render(
      <RoutineForm
        habits={HABITS}
        initial={skincare(["Cleanse", "Tone", "Moisturise"])}
      />,
    );
    expect(rows("Skincare")).toEqual(["Cleanse", "Tone", "Moisturise"]);
    expect(screen.getByLabelText("Sub-step 2 for Skincare")).toHaveValue(
      "Tone",
    );
    // A step without any stays one row: no list, just the add button.
    expect(
      screen.queryByRole("list", { name: "Sub-steps for Plan top 3" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Add sub-step to Plan top 3" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save routine" }));
    expect(savedSteps()).toEqual([
      {
        habit_id: "cream",
        duration_seconds: null,
        substeps: ["Cleanse", "Tone", "Moisturise"],
      },
      { habit_id: "plan", duration_seconds: 60, substeps: [] },
    ]);
  });

  it("adds a row focused, and Enter adds the next instead of submitting", async () => {
    const user = userEvent.setup();
    render(<RoutineForm habits={HABITS} initial={skincare([])} />);
    await user.click(
      screen.getByRole("button", { name: "Add sub-step to Skincare" }),
    );
    const first = screen.getByLabelText("Sub-step 1 for Skincare");
    expect(first).toHaveAttribute("maxLength", "60");
    await waitFor(() => expect(first).toHaveFocus());
    await user.keyboard("Cleanse{Enter}");
    expect(saveRoutine).not.toHaveBeenCalled();
    const second = screen.getByLabelText("Sub-step 2 for Skincare");
    await waitFor(() => expect(second).toHaveFocus());
    await user.keyboard("Tone");
    expect(rows("Skincare")).toEqual(["Cleanse", "Tone"]);
    // The other step's sub-steps are its own.
    expect(
      screen.queryByRole("list", { name: "Sub-steps for Plan top 3" }),
    ).toBeNull();
  });

  it("drops blank rows on save, and sends the text as typed for the server to clean", async () => {
    const user = userEvent.setup();
    render(<RoutineForm habits={HABITS} initial={skincare(["Cleanse"])} />);
    const add = screen.getByRole("button", {
      name: "Add sub-step to Skincare",
    });
    await user.click(add);
    await user.click(add);
    await user.type(
      screen.getByLabelText("Sub-step 3 for Skincare"),
      "  Tone ",
    );
    await user.click(add);
    await user.type(screen.getByLabelText("Sub-step 4 for Skincare"), "   ");
    // Invisible only: trim() keeps it, but the server would clean it empty.
    const zeroWidth = String.fromCharCode(0x200b, 0xfeff);
    await user.click(add);
    await user.type(
      screen.getByLabelText("Sub-step 5 for Skincare"),
      zeroWidth,
    );
    expect(rows("Skincare")).toEqual([
      "Cleanse",
      "",
      "  Tone ",
      "   ",
      zeroWidth,
    ]);
    await user.click(screen.getByRole("button", { name: "Save routine" }));
    expect(savedSteps()[0]?.substeps).toEqual(["Cleanse", "  Tone "]);
  });

  it("removes the right row", async () => {
    const user = userEvent.setup();
    render(
      <RoutineForm
        habits={HABITS}
        initial={skincare(["One", "Two", "Three"])}
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "Remove sub-step 2 from Skincare" }),
    );
    expect(rows("Skincare")).toEqual(["One", "Three"]);
    await user.click(
      screen.getByRole("button", { name: "Remove sub-step 1 from Skincare" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Remove sub-step 1 from Skincare" }),
    );
    expect(
      screen.queryByRole("list", { name: "Sub-steps for Skincare" }),
    ).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save routine" }));
    expect(savedSteps()[0]?.substeps).toEqual([]);
  });

  it("stops at 10, by the button and by Enter", async () => {
    const user = userEvent.setup();
    const nine = Array.from({ length: 9 }, (_, i) => `S${i + 1}`);
    render(<RoutineForm habits={HABITS} initial={skincare(nine)} />);
    await user.click(
      screen.getByRole("button", { name: "Add sub-step to Skincare" }),
    );
    await user.type(screen.getByLabelText("Sub-step 10 for Skincare"), "S10");
    const full = screen.getByRole("button", {
      name: "Skincare: 10 sub-steps (the most)",
    });
    expect(full).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Add sub-step to Skincare" }),
    ).toBeNull();
    fireEvent.keyDown(screen.getByLabelText("Sub-step 10 for Skincare"), {
      key: "Enter",
    });
    expect(rows("Skincare")).toHaveLength(10);
    expect(saveRoutine).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", { name: "Remove sub-step 1 from Skincare" }),
    );
    expect(
      screen.getByRole("button", { name: "Add sub-step to Skincare" }),
    ).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Save routine" }));
    expect(savedSteps()[0]?.substeps).toEqual([...nine.slice(1), "S10"]);
  });

  it("keeps each step's sub-steps when steps are reordered", async () => {
    const user = userEvent.setup();
    render(<RoutineForm habits={HABITS} initial={skincare(["Cleanse"])} />);
    await user.click(
      screen.getByRole("button", { name: "Move Plan top 3 up" }),
    );
    expect(rows("Skincare")).toEqual(["Cleanse"]);
    await user.click(screen.getByRole("button", { name: "Save routine" }));
    expect(savedSteps().map((s) => [s.habit_id, s.substeps])).toEqual([
      ["plan", []],
      ["cream", ["Cleanse"]],
    ]);
  });

  it("starts a newly added step with none", async () => {
    const user = userEvent.setup();
    render(<RoutineForm habits={HABITS} initial={skincare(["Cleanse"])} />);
    await user.selectOptions(addSelect(), "water");
    await user.click(screen.getByRole("button", { name: "Add step" }));
    expect(
      screen.queryByRole("list", { name: "Sub-steps for Drink water" }),
    ).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save routine" }));
    expect(savedSteps()[2]).toEqual({
      habit_id: "water",
      duration_seconds: null,
      substeps: [],
    });
  });
});
