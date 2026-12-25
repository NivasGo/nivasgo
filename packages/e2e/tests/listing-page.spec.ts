import { expect, test, type Page } from "@playwright/test";
import { WEB_URL, compose, randomPhone } from "../stack";
import { en, logIn, pickDate, useEnglish } from "./helpers";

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
  // Room choices on a listing no other spec books (Sri Sai's beds are held by the booking specs that run
  // earlier in the same suite): Kaveri keeps four bookable rooms and one full one from the seed.
  await openListing(page, "Kaveri Ladies Hostel");

  // A full room has no Select button (it shows "Full" and Notify me): only bookable rooms are choices.
  const selectButton = page.getByRole("button", { name: /^(Select|Selected)$/ });
  const full = page.locator("#rooms li").filter({ hasNot: selectButton });
  for (const card of await full.all())
    await expect(card.getByText(en("room.fullTag"))).toBeVisible();
  const cards = page.locator("#rooms li").filter({ has: selectButton });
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
  await pickDate(page, panel.getByLabel(en("book.moveIn")), "2027-01-20"); // sent as ISO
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

test("Notify me on a full room: log in, come back, and it is on", async ({ page }) => {
  // A listed place with confirmed availability where one room type has no bed available (the seed
  // fills rooms at random, so ask the database which one).
  const row = compose(
    "db",
    "psql",
    "-U",
    "postgres",
    "-d",
    "nivasgo",
    "-qtAc",
    `SELECT p.slug || '|' || ba.sharing FROM properties p
       JOIN property_vacancy pv ON pv.property_id = p.id
       JOIN bed_availability ba ON ba.property_id = p.id
     WHERE p.listed AND pv.last_verified_at > now() - interval '7 days'
     GROUP BY p.slug, ba.sharing, ba.ac, ba.attached_bath
     HAVING count(*) FILTER (WHERE ba.status = 'available') = 0
     ORDER BY p.slug LIMIT 1`,
  ).trim();
  expect(row).not.toBe("");
  const [slug] = row.split("|");

  await page.goto(`${WEB_URL}/listing/${slug}`);
  const fullCard = page
    .locator("#rooms li")
    .filter({ hasText: en("room.fullTag") })
    .first();
  await fullCard.getByRole("button", { name: en("room.notifyMe") }).click();

  // Visitors log in first and come back to the rooms.
  await expect(page).toHaveURL(/\/login\?next=/);
  await logIn(page, WEB_URL, randomPhone(), { keepUrl: true });
  await expect(page).toHaveURL(new RegExp(`/listing/${slug}`));
  const again = page
    .locator("#rooms li")
    .filter({ hasText: en("room.fullTag") })
    .first();
  await again.getByRole("button", { name: en("room.notifyMe") }).click();
  await expect(again.getByRole("status")).toHaveText(en("room.notifyOn"));
});

test("Notify me works on a full room next to the same room at another rent (Orchid House)", async ({
  page,
}) => {
  // The listing shows rooms by sharing, AC, bathroom and rent. Orchid House (deterministic seed) has a full
  // room next to one with the same sharing/AC/bath at another rent; Notify me on the full one used to fail
  // with "That room has a bed available now".
  const rent = compose(
    "db",
    "psql",
    "-U",
    "postgres",
    "-d",
    "nivasgo",
    "-qtAc",
    `SELECT full_rt.rent FROM (
       SELECT ba.sharing, ba.ac, ba.attached_bath, ba.monthly_rent_paise AS rent,
              count(*) FILTER (WHERE ba.status = 'available') AS available
       FROM properties p JOIN bed_availability ba ON ba.property_id = p.id
       WHERE p.name = 'Orchid House' AND ba.status <> 'repair'
       GROUP BY 1, 2, 3, 4) full_rt
     WHERE full_rt.available = 0 AND EXISTS (
       SELECT 1 FROM properties p JOIN bed_availability ba ON ba.property_id = p.id
       WHERE p.name = 'Orchid House' AND ba.status = 'available' AND ba.sharing = full_rt.sharing
         AND ba.ac = full_rt.ac AND ba.attached_bath = full_rt.attached_bath
         AND ba.monthly_rent_paise <> full_rt.rent)
     ORDER BY 1 LIMIT 1`,
  ).trim();
  expect(rent, "the seed has the Orchid House case").not.toBe("");
  const rentText = new Intl.NumberFormat("en-IN").format(Number(rent) / 100);

  await logIn(page, WEB_URL, randomPhone());
  await openListing(page, "Orchid House");
  const fullCard = page
    .locator("#rooms li")
    .filter({ hasText: en("room.fullTag") })
    .filter({ hasText: rentText })
    .first();
  await fullCard.getByRole("button", { name: en("room.notifyMe") }).click();
  await expect(fullCard.getByRole("status")).toHaveText(en("room.notifyOn"));
  await expect(fullCard.getByRole("alert")).toHaveCount(0);
});
