import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { FeedPost, WeeklySummary } from "@/lib/social/types";

// The card only calls these on interaction; none of these tests interact.
vi.mock("@/lib/social/actions", () => ({
  addComment: vi.fn(),
  deleteComment: vi.fn(),
  deletePost: vi.fn(),
  loadComments: vi.fn(),
  report: vi.fn(),
  setBlocked: vi.fn(),
  setLike: vi.fn(),
}));

const { PostCard } = await import("@/components/social/PostCard");

const summary = (over: Partial<WeeklySummary> = {}): WeeklySummary => ({
  streak: 4,
  completions: 12,
  points: 1500,
  level: 3,
  habits: [],
  ...over,
});

const post = (attachment: WeeklySummary | null): FeedPost => ({
  id: "p1",
  body: "Good week",
  attachment,
  likeCount: 0,
  commentCount: 0,
  createdAt: new Date().toISOString(),
  mine: false,
  liked: false,
  author: {
    id: "a",
    username: "alice",
    displayName: "Alice",
    layers: {},
    nameColor: null,
    nameStyle: null,
  },
});

const renderCard = (attachment: WeeklySummary | null) =>
  render(
    <PostCard
      post={post(attachment)}
      onRemoved={vi.fn()}
      onAnnounce={vi.fn()}
    />,
  );

const publicList = () =>
  screen.queryByRole("list", { name: "Public habits this week" });

// #119: the weekly summary names only habits the author made public.
describe("PostCard public habits", () => {
  it("lists each public habit with days/7 and a streak", () => {
    renderCard(
      summary({
        habits: [
          { title: "Run 5 km", anytime: false, daysDone: 5, streak: 12 },
          { title: "Tidy desk", anytime: true, daysDone: 7, streak: null },
          { title: "Stretch", anytime: false, daysDone: 0, streak: 0 },
        ],
      }),
    );
    const list = publicList()!;
    expect(list).toHaveAttribute("data-testid", "summary-habits");
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(3);

    expect(items[0]).toHaveTextContent("Run 5 km");
    expect(items[0]).toHaveTextContent("5/7 days");
    expect(items[0]).toHaveTextContent("5 of 7 days");
    expect(items[0]).toHaveTextContent(/12 day streak$/);
    // The flame is decorative; the streak is spelled out for screen readers.
    expect(within(items[0]!).getByText("🔥")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(
      within(items[0]!).getByText("day streak", { exact: false }),
    ).toHaveClass("sr-only");

    // A checklist habit has no streak (null), and a broken one shows none.
    for (const [i, title, days] of [
      [1, "Tidy desk", "7/7 days"],
      [2, "Stretch", "0/7 days"],
    ] as const) {
      expect(items[i]).toHaveTextContent(title);
      expect(items[i]).toHaveTextContent(days);
      expect(items[i]).not.toHaveTextContent(/streak/);
      expect(within(items[i]!).queryByText("🔥")).toBeNull();
    }
  });

  it("keeps the totals and renders titles as text, not markup", () => {
    renderCard(
      summary({
        habits: [
          { title: "<b>Read</b>", anytime: false, daysDone: 3, streak: 1 },
        ],
      }),
    );
    const totals = screen.getByLabelText("Weekly summary");
    expect(totals.tagName).toBe("DL");
    expect(totals).toHaveTextContent("1,500");
    const list = publicList()!;
    expect(within(list).getByText("<b>Read</b>")).toBeInTheDocument();
    expect(list.querySelector("b")).toBeNull();
  });

  it("shows no list when no habit is public, but keeps the totals", () => {
    renderCard(summary({ habits: [] }));
    expect(publicList()).toBeNull();
    expect(screen.queryByTestId("summary-habits")).toBeNull();
    expect(screen.getByLabelText("Weekly summary")).toHaveTextContent("1,500");
  });

  it("shows neither without an attachment", () => {
    renderCard(null);
    expect(publicList()).toBeNull();
    expect(screen.queryByLabelText("Weekly summary")).toBeNull();
  });
});
