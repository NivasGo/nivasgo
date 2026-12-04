import { expect, test, type Page } from "@playwright/test";
import { WEB_URL, compose } from "../stack";
import { en, useEnglish } from "./helpers";

// Listing page part C: choosing a room updates the booking panel, the cost box adds up from the room's real
// rent and deposit, the request link carries the room and date, and the freshness labels.

test.beforeEach(async ({ context }) => {
  await useEnglish(context);
});

const rupees = (text: string) => Number(text.replace(/[^\d]/g, ""));

async function openListing(page: Page, name: string): Promise<void> {
  await page.goto(`${WEB_URL}/search?city=hyderabad&q=${encodeURIComponent(name)}`);
  await page.getByRole("link", { name, exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
}

test("choosing a room updates the panel; the cost box adds up", async ({ page }) => {
  await openListing(page, "Sri Sai Ladies Hostel");
  await expect(page.getByText(en("listing.bedsUpdated.today")).first()).toBeVisible();

  const cards = page.locator("#rooms li");
  const count = await cards.count();
  expect(count).toBeGreaterThan(1);
  const panel = page.getByRole("complementary", { name: en("listing.bookCard") });

  for (let i = 0; i < count; i++) {
    const card = cards.nth(i);
    await card.getByRole("button", { name: /^(Select|Selected)$/ }).click();
    await expect(card.getByRole("button", { name: en("room.selected") })).toBeVisible();
    const cardPrice = rupees(await card.locator("b").nth(1).innerText());
    await expect(panel.getByTestId("panel-price")).toHaveText(
      `₹${cardPrice.toLocaleString("en-IN")}`,
    );
    const rent = rupees(await panel.getByTestId("cost-rent").innerText());
    const deposit = rupees(await panel.getByTestId("cost-deposit").innerText());
    const total = rupees(await panel.getByTestId("cost-total").innerText());
    expect(rent).toBe(cardPrice);
    expect(total).toBe(rent + deposit);
  }

  // The request carries the chosen room and move-in date (a room with a bed available).
  await cards
    .filter({ hasText: /\d+ beds? available/ })
    .first()
    .getByRole("button", { name: /^(Select|Selected)$/ })
    .click();
  await panel.getByLabel(en("book.moveIn")).fill("2027-01-20");
  const href = await panel.getByRole("link", { name: en("requestToBook") }).getAttribute("href");
  expect(href).toMatch(/type=book&room=\d-[01]-[01]-\d+&move_in=2027-01-20$/);
  await expect(
    panel.getByText(/booking amount after the owner accepts, the rest at move-in/),
  ).toBeVisible();
  await expect(panel.getByText(en("book.payNothing"))).toBeVisible();
});

test("a listing not confirmed for 7+ days says availability may be out of date", async ({
  page,
}) => {
  // The seed keeps one place stale ("Godavari Men's Residency"): hidden from search, but its page opens.
  const slug = compose(
    "db",
    "psql",
    "-U",
    "postgres",
    "-d",
    "nivasgo",
    "-qtAc",
    "SELECT slug FROM properties WHERE name = 'Godavari Men''s Residency'",
  ).trim();
  expect(slug).not.toBe("");
  await page.goto(`${WEB_URL}/listing/${slug}`);
  await expect(page.getByText(en("listing.outOfDate")).first()).toBeVisible();
  await expect(page.getByText(en("listing.bedsUpdated.today"))).toHaveCount(0);
});
