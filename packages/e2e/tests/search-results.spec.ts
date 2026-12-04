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
  await expect(page.getByLabel(en("sort.label"))).toHaveValue("distance");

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

test("result cards: freshness, price line, beds and facts", async ({ page }) => {
  await page.goto(`${WEB_URL}/search?city=hyderabad&locality=gachibowli`);
  const card = page.locator("main article").first();
  await expect(card.getByText(en("updatedToday"))).toBeVisible();
  await expect(card.getByText(/^From ₹[\d,]+ a month/)).toBeVisible();
  await expect(card.getByText(/\d+ beds? available/)).toBeVisible();
  // No text is cut with an ellipsis: the facts carry the detail.
  expect(await card.innerText()).not.toContain("…");
});
