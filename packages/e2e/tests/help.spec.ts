import { expect, test } from "@playwright/test";
import { WEB_URL, compose } from "../stack";
import { en, useEnglish } from "./helpers";

// Section 3a: the help centre. Search finds articles by their words, an article opens, and "Was this
// helpful?" is stored (the article and the answer only) and asked once per browser.

test.beforeEach(async ({ context }) => {
  await useEnglish(context);
});

const sql = (q: string) =>
  compose("db", "psql", "-U", "postgres", "-d", "nivasgo", "-qtAc", q).trim();

test("help search finds articles, and owners have their own tab", async ({ page }) => {
  await page.goto(`${WEB_URL}/help`);
  await expect(page.getByRole("heading", { level: 1, name: en("help.heading") })).toBeVisible();
  await page.getByRole("searchbox", { name: en("help.search.label") }).fill("booking amount");
  const result = page.getByRole("link", { name: new RegExp(en("help.a.booking-amount.title")) });
  await expect(result.first()).toBeVisible();
  await page.getByRole("searchbox", { name: en("help.search.label") }).fill("zzqx nothing");
  await expect(page.getByText(en("help.search.none", { q: "zzqx nothing" }))).toBeVisible();

  await page.getByRole("tab", { name: en("help.tab.owner") }).click();
  await expect(page.getByRole("heading", { name: en("help.topic.payouts") })).toBeVisible();
  await page.getByRole("link", { name: en("help.a.platform-fee.title") }).click();
  await expect(page).toHaveURL(/\/help\/platform-fee$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en("help.a.platform-fee.title"));
});

test("was this helpful? is stored without personal data and asked once", async ({ page }) => {
  const before = Number(sql("SELECT count(*) FROM help_feedback WHERE slug = 'refunds'"));
  await page.goto(`${WEB_URL}/help/refunds`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en("help.a.refunds.title"));
  await page.getByRole("button", { name: en("help.feedback.yes"), exact: true }).click();
  await expect(page.getByText(en("help.feedback.thanks"))).toBeVisible();
  await expect
    .poll(() => Number(sql("SELECT count(*) FROM help_feedback WHERE slug = 'refunds'")))
    .toBe(before + 1);
  expect(
    sql(
      "SELECT helpful, language FROM help_feedback WHERE slug = 'refunds' ORDER BY id DESC LIMIT 1",
    ),
  ).toBe("t|en");
  await page.reload();
  await expect(page.getByText(en("help.feedback.thanks"))).toBeVisible(); // remembered in this browser
});

test("an unknown article is a 404", async ({ page }) => {
  const r = await page.goto(`${WEB_URL}/help/no-such-article`);
  expect(r?.status()).toBe(404);
});
