import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { WeekStrip } from "@/components/today/WeekStrip";
import { buildWeekStrip } from "@/lib/today/week";

const days = buildWeekStrip("2026-12-31", [
  { local_date: "2026-12-20", completed_count: 2, counted_for_streak: true },
  { local_date: "2026-12-21", completed_count: 1, counted_for_streak: false },
  { local_date: "2026-12-31", completed_count: 3, counted_for_streak: true },
]);

const cells = () =>
  within(screen.getByTestId("week-strip")).getAllByRole("listitem");

describe("WeekStrip", () => {
  it("shows 14 days, Sunday first, under day-name headings", () => {
    const { container } = render(<WeekStrip days={days} />);
    expect(
      screen.getByRole("region", { name: "This week and last" }),
    ).toBeInTheDocument();
    expect(cells()).toHaveLength(14);
    const heads = container.querySelector('[aria-hidden="true"].grid')!;
    expect([...heads.children].map((c) => c.textContent)).toEqual([
      "Su",
      "Mo",
      "Tu",
      "We",
      "Th",
      "Fr",
      "Sa",
    ]);
    expect(cells()[0]).toHaveTextContent(/^20/);
    expect(cells()[13]).toHaveTextContent(/^2/);
  });

  it("exposes each day's state and outlines only today", () => {
    render(<WeekStrip days={days} />);
    const c = cells();
    expect(c.map((li) => li.getAttribute("data-state"))).toEqual([
      "counted",
      "active",
      ...Array(9).fill("none"),
      "counted",
      "future",
      "future",
    ]);
    const today = c.filter((li) => li.hasAttribute("data-today"));
    expect(today).toHaveLength(1);
    expect(today[0]).toBe(c[11]);
    expect(today[0]).toHaveClass("outline-2");
    expect(c[10]).not.toHaveClass("outline-2");
  });

  it("dots a day with habits done that didn't count", () => {
    render(<WeekStrip days={days} />);
    const c = cells();
    // The dot is decorative.
    expect(c[1].querySelectorAll('span[aria-hidden="true"]')).toHaveLength(2);
    expect(c[0].querySelectorAll('span[aria-hidden="true"]')).toHaveLength(1);
    expect(c[2].querySelectorAll('span[aria-hidden="true"]')).toHaveLength(1);
  });

  it("reads each day in words, not just a number", () => {
    render(<WeekStrip days={days} />);
    const c = cells();
    expect(c[0]).toHaveTextContent("Sunday 20 December: streak day");
    expect(c[1]).toHaveTextContent(
      "Monday 21 December: habits done, not a streak day",
    );
    expect(c[11]).toHaveTextContent("Thursday 31 December, today: streak day");
    expect(c[12]).toHaveTextContent("Friday 1 January: upcoming");
  });

  it("links to all activity on the profile", () => {
    render(<WeekStrip days={days} />);
    expect(
      // jsdom drops the space before the sr-only word; browsers keep it.
      screen.getByRole("link", { name: /^View all\s*activity$/ }),
    ).toHaveAttribute("href", "/profile#activity");
  });

  it.each([0, 7, 13, 15])("renders nothing for %d days", (n) => {
    const { container } = render(
      <WeekStrip days={[...days, ...days].slice(0, n)} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
