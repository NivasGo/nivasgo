import { expect, test, type Page } from "@playwright/test";
import { SEED_OWNER_PHONE, WEB_URL, clearRateLimits } from "../stack";
import { en, logIn, openOwnerPage, useEnglish } from "./helpers";

// Bug (2026-12-08): after switching property, the Listing page showed the new property's name over the previous
// property's form values, and Save changes would have written them to the new one. Screens are now remounted
// per property (OwnerShell). The seed owner runs several places; A = girls' hostel, B = boys' PG.

const A = "Sri Sai Ladies Hostel";
const B = "Ashoka Men's PG";

const description = (page: Page) => page.getByLabel(en("oc.le.description"));
const name = (page: Page) => page.getByLabel(en("oc.le.name"));

test("switching property shows that property's listing; a save lands on it only", async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await useEnglish(context);
  const page = await context.newPage();
  clearRateLimits();
  await logIn(page, WEB_URL, SEED_OWNER_PHONE);

  await openOwnerPage(page, "/owner/listing", A);
  await expect(name(page)).toHaveValue(A);
  const aDescription = await description(page).inputValue();

  // Same page, other property: every field belongs to B.
  await openOwnerPage(page, "/owner/listing", B);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(B);
  await expect(name(page)).toHaveValue(B);
  await expect(
    page.getByRole("combobox", { name: new RegExp(`^${en("fact.for")}`) }),
  ).toContainText(en("gender.boys"));
  const bDescription = await description(page).inputValue();
  expect(bDescription).not.toBe(aDescription);

  // Save on B, then A is untouched and B holds the new text (fresh server reads after each switch).
  const text = `Switch test ${Date.now()}`;
  await description(page).fill(text);
  await page.getByRole("button", { name: en("oc.le.save") }).click();
  await expect(page.getByText(en("oc.le.saved"), { exact: true })).toBeVisible();

  await openOwnerPage(page, "/owner/listing", A);
  await expect(name(page)).toHaveValue(A);
  await expect(description(page)).toHaveValue(aDescription);

  await openOwnerPage(page, "/owner/listing", B);
  await expect(name(page)).toHaveValue(B);
  await expect(description(page)).toHaveValue(text);

  // Put B's description back.
  await description(page).fill(bDescription);
  await page.getByRole("button", { name: en("oc.le.save") }).click();
  await expect(page.getByText(en("oc.le.saved"), { exact: true })).toBeVisible();
  await context.close();
});
