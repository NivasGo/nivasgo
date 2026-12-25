import { expect, test, type Page } from "@playwright/test";
import { WEB_URL } from "../stack";
import { chooseOption, en, pickDate, useEnglish, openPhoneFilters } from "./helpers";

// Section 8: typed search finds the same places as choosing the place; every filter applies, shows as a
// removable chip and is reflected in the URL; sort; the phone filter sheet says "Show N places".

test.beforeEach(async ({ context }) => {
  await useEnglish(context);
});

// The count shows in the folded search bar below 1024px and next to the h1 from 1024px: take the visible one.
const summary = (page: Page) =>
  page
    .locator("main")
    .getByText(/places?\s·\s\d+\sbeds\savailable/)
    .locator("visible=true");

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
  const row = page.getByRole("group", { name: en("chip.label") });
  const chips = page.getByRole("group", { name: en("filters.active") });
  // Open a filter chip (its name is the filter, or its current value) and pick an option.
  const pick = (chip: string | RegExp, option: string) => async () => {
    await row.getByRole("button", { name: chip }).click();
    await row.getByRole("link", { name: option, exact: true }).click();
  };

  const steps: [() => Promise<void>, RegExp, string][] = [
    [pick(en("filters.type"), en("kind.hostel")), /kind=hostel/, en("kind.hostel")],
    [pick(en("chip.who"), en("audience.girls")), /gender=girls/, en("who.girls")],
    [pick(en("filters.room"), en("sharing.n", { n: 3 })), /sharing=3/, en("sharing.n", { n: 3 })],
    [pick(/^Room · 1/, en("room.ac")), /ac=1/, en("room.ac")],
    [pick(/^Room · 2/, en("room.attachedBath")), /bath=1/, en("room.attachedBath")],
    [pick(en("filters.food"), en("food.included")), /food=included/, en("card.foodIncluded")],
    [pick(/^Food \u00b7 1/, en("food.vegOnly")), /veg=1/, en("food.vegOnly")],
  ];
  for (const [act, url, chip] of steps) {
    await act();
    await expect(page).toHaveURL(url);
    await expect(
      chips.getByRole("link", { name: en("filters.remove", { filter: chip }) }),
    ).toBeVisible();
  }

  // Budget and move-in date from their chips.
  await row.getByRole("button", { name: en("chip.budget") }).click();
  await row.getByRole("link", { name: /6,000 – ₹9,000/ }).click();
  await expect(page).toHaveURL(/rent_min=6000.*rent_max=9000|rent_max=9000.*rent_min=6000/);
  await row.getByRole("button", { name: en("chip.moveIn") }).click();
  await pickDate(
    page,
    row.getByRole("button", { name: en("filters.moveIn"), exact: true }),
    "2027-01-15",
  ); // sent as ISO
  await row.getByRole("button", { name: en("chip.apply") }).click();
  await expect(page).toHaveURL(/move_in=2027-01-15/);

  // The rest in More filters (applied with its button).
  await page.getByRole("button", { name: new RegExp(en("chip.more")) }).click();
  const more = page.getByRole("dialog", { name: en("filters.title") });
  await more.getByLabel(en("amenity.wifi")).check();
  await more.getByLabel(en("filters.verifiedOnly")).check();
  await more
    .getByRole("button", { name: /^Show (\d+ places|1 place)$|^No places match$|^Apply$/ })
    .click();
  await expect(page).toHaveURL(/amenities=wifi/);
  await expect(page).toHaveURL(/verified=1/);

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

test("sort: recommended, price, newest (and distance once there is a place)", async ({ page }) => {
  await page.goto(`${WEB_URL}/search?city=hyderabad`);
  const sort = page.getByLabel(en("sort.label"));
  await sort.click();
  await expect(page.getByRole("option")).toHaveText([
    en("sort.chip.relevance"),
    en("sort.chip.rent"),
    en("sort.chip.newest"),
  ]);
  await page.keyboard.press("Escape");
  await chooseOption(sort, en("sort.chip.newest"));
  await expect(page).toHaveURL(/sort=newest/);
  await chooseOption(page.getByLabel(en("sort.label")), en("sort.chip.rent"));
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

    await openPhoneFilters(page);
    await page.getByRole("button", { name: new RegExp(en("chip.more")) }).click();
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

test("search at 360px: chips scroll sideways in one row, each with a 44px tap area; no field is cut off", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(`${WEB_URL}/search?city=hyderabad`);
  await openPhoneFilters(page);
  const chips = page.getByRole("group", { name: en("chip.label") });
  await expect(chips).toBeVisible();
  const row = await chips.evaluate((g) => {
    const scroller = g.querySelector("[style*='--fade']") as HTMLElement;
    const buttons = [...scroller.querySelectorAll(".filter-chip")].filter(
      (b) => (b as HTMLElement).offsetParent && b.closest("[role=dialog], [data-panel]") === null,
    ) as HTMLElement[];
    const tops = buttons.map((b) => Math.round(b.getBoundingClientRect().top));
    return {
      scrolls: scroller.scrollWidth > scroller.clientWidth,
      lines: Math.max(...tops) - Math.min(...tops) < 8 ? 1 : 2,
      tap: Math.min(...buttons.map((b) => parseFloat(getComputedStyle(b, "::before").height) || 0)),
      visual: Math.max(...buttons.map((b) => b.getBoundingClientRect().height)),
    };
  });
  expect(row.scrolls).toBe(true);
  expect(row.lines).toBe(1);
  expect(row.tap).toBeGreaterThanOrEqual(44);
  expect(row.visual).toBeLessThan(44);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(wide).toBe(false);
  for (const sel of await page.locator("main form[role=search] select").all()) {
    expect(await sel.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  }
});
