import { devices, expect, test, type Page } from "@playwright/test";

import {
  signUpAndOnboard,
  skipSplash,
  skipStarterHabits,
} from "./helpers/session";

// #121 acceptance: build a routine from the Morning template, run it with
// the step-by-step player, and manage it from Today, on an iPhone viewport.
// The desktop project ignores this file (playwright.config.ts).

/** A device timezone where it's about midday now (see today.spec.ts). */
function middayZone(now = new Date()) {
  const offset = 12 - now.getUTCHours();
  if (offset === 0) return "Etc/GMT";
  return `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
}

test.use({ timezoneId: middayZone() });
test.beforeEach(async ({ page }) => skipSplash(page));

const FIRST = "Drink a glass";
const SECOND = "Take vitamins";
const ROUTINE = "Morning reset";

async function openTab(page: Page, name: string, url: RegExp) {
  await page.getByRole("link", { name, exact: true }).tap();
  await expect(page).toHaveURL(url);
}

/** Adds a Health habit from Today ("Add a habit") or Habits ("Add habit"). */
async function addHabit(page: Page, title: string, link: string) {
  await page.getByRole("link", { name: link, exact: true }).first().tap();
  await expect(page).toHaveURL(/\/habits\/new$/);
  await page.getByLabel("Name", { exact: true }).fill(title);
  // Health is the default category; its default icon is picked for us.
  await expect(
    page.getByRole("radio", { name: "Heart health", exact: true }),
  ).toBeChecked();
  await page.getByRole("button", { name: "Add habit", exact: true }).tap();
  await expect(page).toHaveURL(/\/habits$/);
}

/** Today's cell in the week strip (.first(): streaming can hold a copy). */
const todayCell = (page: Page) =>
  page.getByTestId("week-strip").first().locator("li[data-today]");

test("create, run, duplicate and delete a routine on iPhone 13", async ({
  page,
}, testInfo) => {
  test.slow();
  expect(page.viewportSize()).toEqual(devices["iPhone 13"].viewport);

  await signUpAndOnboard(page, testInfo);
  await skipStarterHabits(page);
  await addHabit(page, FIRST, "Add a habit");
  await addHabit(page, SECOND, "Add habit");

  // ── The week strip, before anything is done ───────────────────────────────
  await openTab(page, "Today", /\/today$/);
  await expect(
    page.getByTestId("week-strip").first().locator("li"),
  ).toHaveCount(14);
  await expect(todayCell(page)).toHaveCount(1);
  await expect(todayCell(page)).toHaveAttribute("data-state", "none");

  // ── Create from the Morning template ──────────────────────────────────────
  await page
    .getByRole("link", { name: /Create a routine/ })
    .first()
    .tap();
  await expect(page).toHaveURL(/\/routines\/new$/);
  await page.getByRole("button", { name: new RegExp(ROUTINE) }).tap();
  // By role: the hidden (Activity) habit form also has a "Name" field.
  await expect(
    page.getByRole("textbox", { name: "Name", exact: true }),
  ).toHaveValue(ROUTINE);
  await expect(
    page.getByRole("radio", { name: "Morning", exact: true }),
  ).toBeChecked();
  // Both habits are Health, one of the template's categories.
  const steps = page.getByTestId("routine-steps").getByRole("listitem");
  await expect(steps).toHaveCount(2);
  await expect(steps.nth(0)).toContainText(FIRST);
  await expect(steps.nth(1)).toContainText(SECOND);
  await page.getByRole("button", { name: "Create routine" }).tap();
  await expect(page).toHaveURL(/\/today$/);

  // ── The card on Today ─────────────────────────────────────────────────────
  const card = page
    .getByRole("article", { name: ROUTINE, exact: true })
    .first();
  await expect(card).toContainText("2 steps");
  const listed = card.getByRole("list", { name: `${ROUTINE} steps` });
  await expect(listed.getByRole("listitem")).toHaveCount(2);
  await expect(listed).toContainText(FIRST);
  await expect(listed).toContainText(SECOND);

  // ── Run it: Done on step 1, Skip step 2 ───────────────────────────────────
  await card.getByRole("button", { name: `Start ${ROUTINE}` }).tap();
  const player = page.getByRole("dialog", { name: ROUTINE });
  await expect(player).toBeVisible();
  await expect(player).toContainText("Step 1 of 2");
  await player.getByRole("button", { name: `Done: ${FIRST}` }).tap();
  await expect(player).toContainText("Step 2 of 2");
  await expect(player).toContainText(SECOND);
  await player.getByRole("button", { name: "Skip", exact: true }).tap();

  const finished = player.getByTestId("routine-finished");
  await expect(finished).toContainText("Routine complete");
  const total = (term: string) =>
    finished
      .getByRole("term")
      .filter({ hasText: new RegExp(`^${term}$`) })
      .locator("xpath=following-sibling::dd[1]");
  await expect(total("Done")).toHaveText("1");
  await expect(total("Skipped")).toHaveText("1");
  await expect(total("Points")).toHaveText("+20");
  await expect(finished).toContainText("Streak: 1 day");
  await player.getByRole("button", { name: "Back to Today" }).tap();
  await expect(player).toBeHidden();

  // Back on Today: step 1's habit is done, step 2's isn't.
  await expect(
    page
      .getByRole("button", { name: new RegExp(`^${FIRST}, done for today`) })
      .first(),
  ).toBeVisible();
  await expect(
    page
      .getByRole("button", { name: `Complete ${SECOND}, 0 of 1 done` })
      .first(),
  ).toBeVisible();
  await expect(page.getByTestId("balance").first()).toHaveText("20 pts");

  // Today's cell follows the completion at once, and still after a reload.
  await expect(todayCell(page)).toHaveAttribute("data-state", "counted");
  await page.reload();
  await expect(todayCell(page)).toHaveAttribute("data-state", "counted");

  // ── Running it again passes over the done step ────────────────────────────
  await page
    .getByRole("article", { name: ROUTINE, exact: true })
    .first()
    .getByRole("button", { name: `Start ${ROUTINE}` })
    .tap();
  await expect(player).toContainText("Already done today.");
  await player.getByRole("button", { name: "Close routine" }).tap();
  await expect(player).toBeHidden();

  // ── Duplicate via the menu ────────────────────────────────────────────────
  const original = page
    .getByRole("article", { name: ROUTINE, exact: true })
    .first();
  await original.getByLabel(`More for ${ROUTINE}`).tap();
  await original.getByRole("button", { name: "Duplicate" }).tap();
  const copyName = `${ROUTINE} (copy)`;
  const copy = page
    .getByRole("article", { name: copyName, exact: true })
    .first();
  await expect(copy).toBeVisible();
  await expect(copy).toContainText("2 steps");

  // ── Delete the copy, confirming ───────────────────────────────────────────
  await copy.getByLabel(`More for ${copyName}`).tap();
  await copy.getByRole("button", { name: "Delete", exact: true }).first().tap();
  const confirm = copy.getByRole("group", { name: `Delete ${copyName}?` });
  await expect(confirm).toContainText("Its habits stay.");
  await confirm.getByRole("button", { name: "Delete", exact: true }).tap();
  await expect(
    page.getByRole("article", { name: copyName, exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("article", { name: ROUTINE, exact: true }).first(),
  ).toBeVisible();

  // Its habits stayed.
  await openTab(page, "Habits", /\/habits$/);
  for (const title of [FIRST, SECOND]) {
    await expect(
      page
        .getByRole("list", { name: "Your habits" })
        .getByRole("link", { name: new RegExp(`^${title} ?, edit$`) }),
    ).toBeVisible();
  }
});
