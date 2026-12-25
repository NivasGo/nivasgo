import { expect, test } from "@playwright/test";
import { WEB_URL } from "../stack";
import { en, useEnglish } from "./helpers";

// Search part B: "Distance from" an office or college (distance on each card and sorted by it), the
// freshness labels and the result card's facts.

test.beforeEach(async ({ context }) => {
  await useEnglish(context);
});

const metres = (text: string) => {
  const m = text.match(/([\d.]+)\s*(km|m)\b/);
  if (!m) return Number.NaN;
  return m[2] === "km" ? Number(m[1]) * 1000 : Number(m[1]);
};

test("distance from an office: each card says how far, and they are nearest first", async ({
  page,
}) => {
  await page.goto(`${WEB_URL}/search?city=hyderabad`);
  await page.getByRole("button", { name: new RegExp(en("distFrom.add")) }).click();
  await page.getByLabel(en("distFrom.label"), { exact: true }).fill("Financial District");
  await page
    .getByRole("button", { name: /^Financial District/ })
    .first()
    .click();
  await expect(page).toHaveURL(/from_landmark=financial-district/);
  await expect(page).toHaveURL(/sort=distance/);
  await expect(page.getByLabel(en("sort.label"))).toContainText(en("sort.chip.distance"));

  const lines = page.locator("main article").getByText(/ from Financial District$/);
  await expect(lines.first()).toBeVisible();
  const distances = (await lines.allInnerTexts()).map(metres);
  expect(distances.length).toBeGreaterThan(2);
  expect([...distances].sort((a, b) => a - b)).toEqual(distances);

  // Removing the place goes back to the default order, and nothing about it is kept.
  await page.getByRole("link", { name: en("distFrom.remove") }).click();
  await expect(page).not.toHaveURL(/from_landmark/);
  await expect(page.getByRole("button", { name: new RegExp(en("distFrom.add")) })).toBeVisible();
});

test("searching a place: every card's distance is from that place, not its own nearest stop", async ({
  page,
}) => {
  await page.goto(`${WEB_URL}/search?city=hyderabad&q=Hitech%20City`);
  const cards = page.locator("main article");
  await expect(cards.first()).toBeVisible();
  const n = await cards.count();
  expect(n).toBeGreaterThan(2);
  // Each card has exactly one distance line, and it names the searched place.
  for (let i = 0; i < n; i++) {
    await expect(cards.nth(i).getByText(/^[\d.]+ k?m from /)).toHaveText(/ from Hitech City$/);
  }
});

test("distance from my location: asked only on tap, and only the nearest area goes into the URL", async ({
  page,
  context,
}) => {
  // A device in Madhapur (near the seeded locality centre). Count position requests made by the page.
  await context.grantPermissions(["geolocation"], { origin: WEB_URL });
  await context.setGeolocation({ latitude: 17.4489, longitude: 78.3907 });
  await page.addInitScript(() => {
    const w = window as unknown as { __positionAsks: number };
    w.__positionAsks = 0;
    const real = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
    navigator.geolocation.getCurrentPosition = (...args) => {
      w.__positionAsks += 1;
      return real(...args);
    };
  });
  const asks = () =>
    page.evaluate(() => (window as unknown as { __positionAsks: number }).__positionAsks);

  await page.goto(`${WEB_URL}/search?city=hyderabad`);
  await page.getByRole("button", { name: new RegExp(en("distFrom.add")) }).click();
  expect(await asks()).toBe(0); // opening the panel asks for nothing
  await page.getByRole("button", { name: en("distFrom.useLocation") }).click();
  await expect(page).toHaveURL(/from_locality=madhapur/);
  expect(await asks()).toBe(1);
  // The device's position never leaves the browser: no coordinates in the URL, only the locality.
  expect(page.url()).not.toMatch(/from_lat|from_lng|17\.44|78\.39/);
  await expect(
    page
      .locator("main article")
      .getByText(/ from Madhapur$/)
      .first(),
  ).toBeVisible();
});

test("result cards: freshness, price line, beds and facts", async ({ page }) => {
  await page.goto(`${WEB_URL}/search?city=hyderabad&locality=gachibowli`);
  const card = page.locator("main article").first();
  await expect(card.getByText(en("updatedToday"))).toBeVisible();
  await expect(card.getByText(/^From ₹[\d,]+ per bed \/ month/)).toBeVisible();
  await expect(card.getByText(/\d+ beds? available/)).toBeVisible();
  // No text is cut with an ellipsis: the facts carry the detail.
  expect(await card.innerText()).not.toContain("…");
});

test("search result card: the property-name link is a 44px touch target", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(`${WEB_URL}/search?city=hyderabad`);
  // On phones the name link stretches over the whole card (its ::after covers the article), so the tap area is
  // the card, far more than 44px, while the name itself stays one compact line.
  const link = page.locator("main article h2 a").first();
  await expect(link).toBeVisible();
  const stretched = await link.evaluate((el) => {
    const after = getComputedStyle(el, "::after");
    return after.position === "absolute" && after.content !== "none";
  });
  expect(stretched).toBe(true);
  const box = await page.locator("main article").first().boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
});
