import { expect, test } from "@playwright/test";
import { API_URL, WEB_URL } from "../stack";
import { en, useEnglish } from "./helpers";

// Our own pickers in place of the browser's (docs/design/README.md "Pickers", Srini 2026-12-24): dropdowns are a
// combobox + listbox with the keyboard of a select, the move-in date is a calendar with past days disabled, the
// budget offers range chips and a custom range, and the city list only lets you pick cities with places.

test.beforeEach(async ({ context }) => {
  await useEnglish(context);
});

test("home search: Who's staying, Move in and Budget by keyboard and pointer", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(`${WEB_URL}/`);
  const card = page.locator("[data-home-search]");

  // Who's staying: a combobox; arrows + Enter choose, focus returns to the field, no native select anywhere.
  await expect(page.locator("select")).toHaveCount(0);
  const who = card.getByRole("combobox", { name: en("home.search.who") });
  await who.focus();
  await page.keyboard.press("ArrowDown");
  const list = page.getByRole("listbox", { name: en("home.search.who") });
  await expect(list).toBeVisible();
  await expect(list.getByRole("option", { name: en("who.any") })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(list).toBeHidden();
  await expect(who).toHaveText(en("who.girls"));
  await expect(who).toBeFocused();
  // Esc closes without choosing.
  await page.keyboard.press("Enter");
  await expect(list).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(who).toBeFocused();

  // Move-in: a calendar dialog; yesterday is disabled; a quick pick fills the field with the period's name.
  const move = card.getByRole("button", { name: en("home.search.moveIn") });
  await move.click();
  const cal = page.getByRole("dialog", { name: en("home.search.moveIn") });
  await expect(cal.getByRole("grid")).toBeVisible();
  const today = await page.evaluate(() =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()),
  );
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000)
    .toISOString()
    .slice(0, 10);
  if (yesterday.slice(0, 7) === today.slice(0, 7))
    await expect(cal.locator(`[data-day="${yesterday}"]`)).toBeDisabled();
  await expect(cal.locator(`[data-day="${today}"]`)).toBeEnabled();
  await cal.getByRole("button", { name: en("date.nextWeek") }).click();
  await expect(cal).toBeHidden();
  await expect(move).toHaveText(en("date.nextWeek"));
  await expect(move).toBeFocused();

  // Budget: a chip applies at once; the custom range refuses min >= max.
  const budget = card.getByRole("button", { name: en("home.search.budget"), exact: true });
  await budget.click();
  const sheet = page.getByRole("dialog", { name: en("budget.label") });
  await sheet.getByLabel(en("filters.rentMinShort")).fill("9000");
  await sheet.getByLabel(en("filters.rentMaxShort")).fill("8000");
  await expect(sheet.getByText(en("filters.rentInvalid"))).toBeVisible();
  await expect(sheet.getByRole("button", { name: en("budget.apply") })).toBeDisabled();
  await sheet.getByRole("button", { name: /6,000 – .*9,000/ }).click();
  await expect(sheet).toBeHidden();

  await card.getByRole("button", { name: en("search") }).click();
  await expect(page).toHaveURL(/\/search\?.*gender=girls/);
  await expect(page).toHaveURL(/rent_min=6000/);
  await expect(page).toHaveURL(/rent_max=9000/);
  await expect(page).toHaveURL(/move_in=next-week/);
  // The period stays a period on the results: the active filter names it, and it isn't turned into a date.
  await expect(
    page.getByRole("link", {
      name: en("filters.remove", { filter: `${en("filters.moveIn")}: ${en("date.nextWeek")}` }),
    }),
  ).toBeVisible();
});

test("phones: dropdowns open as a bottom sheet with a check on the chosen row", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(`${WEB_URL}/`);
  const who = page
    .locator("[data-home-search]")
    .getByRole("combobox", { name: en("home.search.who") });
  await who.click();
  const sheet = page.getByRole("dialog", { name: en("home.search.who") });
  await expect(sheet).toBeVisible();
  const box = await sheet.boundingBox();
  expect(box && Math.round(box.y + box.height)).toBeGreaterThanOrEqual(775); // sits on the bottom edge
  await sheet.getByRole("option", { name: en("who.boys"), exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(who).toHaveText(en("who.boys"));
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("city picker: only cities with places can be chosen", async ({ page, request }) => {
  const cities = (await (await request.get(`${API_URL}/v1/public/cities`)).json()) as {
    name: string;
    listings: number;
  }[];
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(`${WEB_URL}/`);
  await page.locator("[data-testid=city-picker]:visible").first().click();
  for (const c of cities) {
    const option = page.getByRole("option", { name: new RegExp(`^${c.name}`) });
    if (c.listings > 0) await expect(option).not.toHaveAttribute("aria-disabled", "true");
    else {
      await expect(option).toHaveAttribute("aria-disabled", "true");
      await expect(option).toContainText(en("city.comingSoon"));
    }
  }
  await page.keyboard.press("Escape");
});
