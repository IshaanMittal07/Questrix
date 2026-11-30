import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { HabitIcon } from "@/components/icons/HabitIcon";
import { IconPicker } from "@/components/icons/IconPicker";
import {
  CATEGORY_TINT,
  HABIT_ICON_KEYS,
  ICON_ART,
  type HabitIconKey,
  type IconCategory,
} from "@/lib/habits/icon-art";

describe("HabitIcon", () => {
  it.each(HABIT_ICON_KEYS)(
    "draws %s in the badge, tinted by its category",
    (k) => {
      const { container } = render(<HabitIcon icon={k} />);
      const svg = container.querySelector("svg")!;
      expect(svg).toHaveAttribute("data-icon", k);
      expect(svg).toHaveAttribute("aria-hidden", "true");
      expect(svg).toHaveAttribute("focusable", "false");
      expect(svg).toHaveAttribute("viewBox", "0 0 48 48");
      const tint = CATEGORY_TINT[ICON_ART[k].category];
      // The badge, plus one path per stroke of the glyph.
      const paths = svg.querySelectorAll("path");
      expect(paths).toHaveLength(1 + ICON_ART[k].paths.length);
      expect(paths[0]).toHaveAttribute("fill", tint);
      expect(svg.querySelector("g[stroke]")).toHaveAttribute("stroke", tint);
      expect([...paths].slice(1).map((p) => p.getAttribute("d"))).toEqual(
        ICON_ART[k].paths,
      );
    },
  );

  it.each([
    null,
    undefined,
    "",
    "gamepad",
    String.fromCodePoint(0x1f4da),
    "toString",
  ])("draws the neutral star for %j", (icon) => {
    const { container } = render(<HabitIcon icon={icon} />);
    expect(container.querySelector("svg")).toHaveAttribute("data-icon", "star");
    // Never echoes the raw value.
    expect(container).toHaveTextContent("");
  });

  it("takes a size and class, and can draw the glyph bare", () => {
    const { container } = render(
      <>
        <HabitIcon icon="water" size={24} className="x" />
        <HabitIcon icon="water" size={18} bare />
      </>,
    );
    const [badge, bare] = container.querySelectorAll("svg");
    expect(badge).toHaveAttribute("width", "24");
    expect(badge).toHaveAttribute("height", "24");
    expect(badge).toHaveClass("x");
    expect(bare).toHaveAttribute("width", "18");
    expect(bare).toHaveAttribute("viewBox", "0 0 24 24");
    expect(bare).toHaveAttribute("aria-hidden", "true");
    expect(bare.querySelectorAll("path")).toHaveLength(
      ICON_ART.water.paths.length,
    );
  });

  it("is hidden from the accessibility tree", () => {
    render(
      <button type="button">
        <HabitIcon icon="run" />
        Run
      </button>,
    );
    expect(screen.getByRole("button")).toHaveAccessibleName("Run");
    expect(screen.queryByRole("img")).toBeNull();
  });
});

describe("IconPicker", () => {
  function Harness({
    initial,
    category,
    onChange,
  }: {
    initial: HabitIconKey;
    category: IconCategory;
    onChange?: (k: HabitIconKey) => void;
  }) {
    const [value, setValue] = useState<HabitIconKey>(initial);
    return (
      <IconPicker
        id="p"
        value={value}
        category={category}
        onChange={(k) => {
          onChange?.(k);
          setValue(k);
        }}
      />
    );
  }

  it("is one radio group of all 42 icons, named by their labels", () => {
    render(<Harness initial="run" category="fitness" />);
    const group = screen.getByRole("group", { name: /^Icon/ });
    const radios = within(group).getAllByRole("radio");
    expect(radios).toHaveLength(42);
    expect(new Set(radios.map((r) => r.getAttribute("name")))).toEqual(
      new Set(["p-icon"]),
    );
    for (const k of HABIT_ICON_KEYS) {
      expect(
        within(group).getByRole("radio", { name: ICON_ART[k].label }),
      ).toHaveAttribute("value", k);
    }
    // Exactly one is checked.
    expect(radios.filter((r) => (r as HTMLInputElement).checked)).toHaveLength(
      1,
    );
  });

  it("shows the category's icons first, the rest folded under All icons", () => {
    render(<Harness initial="lotus" category="mind" />);
    const first = screen.getByTestId("icon-picker-category");
    expect(
      within(first)
        .getAllByRole("radio")
        .map((r) => r.getAttribute("value")),
    ).toEqual(["lotus", "journal", "gratitude", "brain"]);
    const details = screen.getByText("All icons").closest("details")!;
    // The pick is in view, so the rest stay folded.
    expect(details).not.toHaveAttribute("open");
    expect(
      within(details).queryByRole("radio", { name: "Meditate" }),
    ).toBeNull();
    expect(within(details).getByText("Fitness")).toBeInTheDocument();
  });

  it("opens All icons when the pick is from another category", () => {
    render(<Harness initial="water" category="mind" />);
    const details = screen.getByText("All icons").closest("details")!;
    expect(details).toHaveAttribute("open");
    expect(screen.getByRole("radio", { name: "Water" })).toBeChecked();
  });

  it("decides All icons' open state once: later picks don't collapse it", async () => {
    const user = userEvent.setup();
    render(<Harness initial="water" category="mind" />);
    const details = screen.getByText("All icons").closest("details")!;
    // A pick in the category, then back out: it stays open throughout.
    await user.click(screen.getByRole("radio", { name: "Meditate" }));
    expect(screen.getByRole("radio", { name: "Meditate" })).toBeChecked();
    expect(details).toHaveAttribute("open");
    await user.click(screen.getByRole("radio", { name: "Money" }));
    expect(details).toHaveAttribute("open");
  });

  it("doesn't open All icons for a later pick elsewhere", async () => {
    const user = userEvent.setup();
    render(<Harness initial="lotus" category="mind" />);
    const details = screen.getByText("All icons").closest("details")!;
    await user.click(screen.getByRole("radio", { name: "Water" }));
    expect(screen.getByRole("radio", { name: "Water" })).toBeChecked();
    // Only the user's own toggle opens it after mount.
    expect(details).not.toHaveAttribute("open");
  });

  it("names the picked icon in the legend and reports changes", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness initial="run" category="fitness" onChange={onChange} />);
    const group = screen.getByRole("group", { name: /^Icon/ });
    expect(group).toHaveAccessibleName(/Run/);
    await user.click(screen.getByRole("radio", { name: "Cycle" }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("bike");
    expect(screen.getByRole("radio", { name: "Cycle" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Run" })).not.toBeChecked();
    expect(group).toHaveAccessibleName(/Cycle/);
  });

  it("marks itself invalid and described when told", () => {
    render(
      <>
        <IconPicker
          id="p"
          value="run"
          category="fitness"
          onChange={vi.fn()}
          invalid
          describedBy="err"
        />
        <p id="err">Pick an icon from the set</p>
      </>,
    );
    const group = screen.getByRole("group", { name: /^Icon/ });
    // Not aria-invalid: unsupported on role=group.
    expect(group).toHaveAttribute("data-invalid", "true");
    expect(group).not.toHaveAttribute("aria-invalid");
    expect(group).toHaveAccessibleDescription("Pick an icon from the set");
  });

  it("is neither invalid nor described by default", () => {
    render(<Harness initial="run" category="fitness" />);
    const group = screen.getByRole("group", { name: /^Icon/ });
    expect(group).not.toHaveAttribute("data-invalid");
    expect(group).not.toHaveAttribute("aria-describedby");
  });
});
