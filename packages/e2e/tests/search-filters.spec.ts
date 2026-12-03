import { expect, test, type Page } from "@playwright/test";
import { WEB_URL } from "../stack";
import { en, useEnglish } from "./helpers";

// Section 8: typed search finds the same places as choosing the place; every filter applies, shows as a
// removable chip and is reflected in the URL; sort; the phone filter sheet says "Show N places".

test.beforeEach(async ({ context }) => {
  await useEnglish(context);
});

const summary = (page: Page) =>
  page.locator("main").getByText(/(places?|place) · \d+ beds available/);

test("typed place = chosen place (name, lower case, typo, alias)", async ({ page }) => {
  await page.goto(`${WEB_URL}/search?city=hyderabad&locality=madhapur`);
  const chosen = await summary(page).innerText();
  const chosenNames = await page.locator("main article h2").allInnerTexts();
  expect(chosenNames.length).toBeGreaterThan(0);

  for (const typed of ["Madhapur", "madhapur", "Madhapr"]) {
    await page.goto(`${WEB_URL}/search?city=hyderabad&q=${encodeURIComponent(typed)}`);
    await expect(summary(page), typed).toHaveText(chosen);
    expect((await page.locator("main article h2").allInnerTexts()).sort(), typed).toEqual(
      [...chosenNames].sort(),
    );
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Madhapur");
  }

  // "Hitech City" covers Madhapur, Kondapur and Gachibowli: at least what Madhapur has.
  await page.goto(`${WEB_URL}/search?city=hyderabad&q=${encodeURIComponent("Hitech City")}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Hitech City");
  const hitech = await page.locator("main article h2").allInnerTexts();
  for (const n of chosenNames) expect(hitech).toContain(n);
});

test("every filter applies, shows as a chip, and the chips remove it", async ({ page }) => {
  await page.goto(`${WEB_URL}/search?city=hyderabad`);
  const sidebar = page.getByRole("complementary", { name: en("filters.title") });
  const chips = page.getByRole("group", { name: en("filters.active") });

  const steps: [() => Promise<void>, RegExp, string][] = [
    [() => sidebar.getByLabel(en("kind.hostel")).check(), /kind=hostel/, en("kind.hostel")],
    [() => sidebar.getByLabel(en("gender.girls")).check(), /gender=girls/, en("who.girls")],
    [
      () => sidebar.getByLabel(en("sharing.n", { n: 3 })).check(),
      /sharing=3/,
      en("sharing.n", { n: 3 }),
    ],
    [() => sidebar.getByLabel(en("room.ac"), { exact: true }).check(), /ac=1/, en("room.ac")],
    [() => sidebar.getByLabel(en("room.attachedBath")).check(), /bath=1/, en("room.attachedBath")],
    [
      () => sidebar.getByLabel(en("food.included")).check(),
      /food=included/,
      en("card.foodIncluded"),
    ],
    [() => sidebar.getByLabel(en("food.vegOnly")).check(), /veg=1/, en("food.vegOnly")],
    [() => sidebar.getByLabel(en("amenity.wifi")).check(), /amenities=wifi/, en("amenity.wifi")],
    [
      () => sidebar.getByLabel(en("filters.verifiedOnly")).check(),
      /verified=1/,
      en("filters.verifiedOnly"),
    ],
  ];
  for (const [act, url, chip] of steps) {
    await act();
    await expect(page).toHaveURL(url);
    await expect(
      chips.getByRole("link", { name: en("filters.remove", { filter: chip }) }),
    ).toBeVisible();
  }

  // Rent and move-in date.
  await sidebar.getByLabel(en("filters.rentMin")).fill("5000");
  await sidebar.getByLabel(en("filters.rentMax")).fill("12000");
  await sidebar.getByLabel(en("filters.rentMax")).blur();
  await expect(page).toHaveURL(/rent_min=5000.*rent_max=12000|rent_max=12000.*rent_min=5000/);
  await sidebar.getByLabel(en("filters.moveIn")).fill("2027-01-15");
  await expect(page).toHaveURL(/move_in=2027-01-15/);

  // A chip removes just its filter; "Clear all" removes them all.
  await chips
    .getByRole("link", { name: en("filters.remove", { filter: en("kind.hostel") }) })
    .click();
  await expect(page).not.toHaveURL(/kind=hostel/);
  await expect(page).toHaveURL(/gender=girls/);
  await chips.getByRole("link", { name: en("filters.clear") }).click();
  await expect(page).toHaveURL(`${WEB_URL}/search?city=hyderabad`);
  await expect(chips).toHaveCount(0);
});

test("sort: relevance, price, newest, top rated", async ({ page }) => {
  await page.goto(`${WEB_URL}/search?city=hyderabad`);
  const sort = page.getByLabel(en("sort.label"));
  await expect(sort.locator("option")).toHaveText([
    en("sort.relevance"),
    en("sort.price"),
    en("sort.newest"),
    en("sort.rating"),
  ]);
  await sort.selectOption("newest");
  await expect(page).toHaveURL(/sort=newest/);
  await sort.selectOption("rent");
  await expect(page).toHaveURL(/sort=rent/);
});

test.describe("phone (390px)", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("typed search and the filter sheet with Show N places", async ({ page }) => {
    await page.goto(`${WEB_URL}/search?city=hyderabad&q=Madhapur`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Madhapur");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);

    await page.getByRole("button", { name: new RegExp(en("filters.title")) }).click();
    const sheet = page.getByRole("dialog", { name: en("filters.title") });
    await sheet.getByLabel(en("kind.hostel")).check();
    const show = sheet.getByRole("button", {
      name: /^Show (\d+ places|1 place)$|^No places match$/,
    });
    await expect(show).toBeVisible();
    await show.click();
    await expect(page).toHaveURL(/kind=hostel/);
  });
});
