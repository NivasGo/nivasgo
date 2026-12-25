import { expect, test } from "@playwright/test";
import { SEED_OWNER_PHONE, WEB_URL, clearRateLimits, randomPhone } from "../stack";
import { cookieNamed, en, expectSessionCookie, logIn, useEnglish } from "./helpers";

test.beforeEach(async ({ context }) => {
  await useEnglish(context);
});

test("tenant: signs up by email, Lax session cookies, logout clears them", async ({
  page,
  context,
}) => {
  const phone = randomPhone(); // new number -> signs up by email (name, email, mobile, password, terms)
  await logIn(page, WEB_URL, phone, { name: "Lakshmi E2E" });

  await expect(page).toHaveURL(`${WEB_URL}/`);
  await expect(page.getByTestId("logged-in-as")).toContainText("Lakshmi E2E");

  const cookies = await context.cookies(WEB_URL);
  expectSessionCookie(cookieNamed(cookies, "ng_at"), "Lax");
  expectSessionCookie(cookieNamed(cookies, "ng_rt"), "Lax");
  // Tokens are not visible to page JavaScript.
  expect(await page.evaluate(() => document.cookie)).not.toMatch(/ng_(at|rt)=/);

  await page.getByRole("button", { name: en("logout") }).click();
  await expect(page.getByRole("link", { name: en("login") })).toBeVisible();
  const after = (await context.cookies(WEB_URL)).map((c) => c.name);
  expect(after).not.toContain("ng_at");
  expect(after).not.toContain("ng_rt");
});

test("owner: email login opens the owner console, switching PG keeps the session, then logout", async ({
  page,
  context,
}) => {
  clearRateLimits();
  await logIn(page, WEB_URL, SEED_OWNER_PHONE);

  await expect(page).toHaveURL(/\/owner(\?|$)/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    /Good (morning|afternoon|evening)/,
  );
  const nav = page.getByRole("navigation", { name: en("oc.menu") });
  await expect(nav.getByRole("link", { name: en("oc.nav.beds") })).toBeVisible();

  // Switching to another PG (the one-line switcher in the header) keeps the session.
  const switcher = page.getByLabel(en("oc.switchProperty"));
  await switcher.click();
  const options = page.getByRole("option").filter({ hasNotText: en("oc.addProperty") });
  if ((await options.count()) > 1) {
    await options.nth(1).click();
    await expect(page).toHaveURL(/\/owner/);
    await expect(nav).toBeVisible();
  } else {
    await page.keyboard.press("Escape");
  }

  expectSessionCookie(cookieNamed(await context.cookies(WEB_URL), "ng_at"), "Lax");

  await nav.getByRole("button", { name: en("logout") }).click();
  await expect(page).toHaveURL(`${WEB_URL}/`);
  await page.goto(`${WEB_URL}/owner`);
  await expect(page).toHaveURL(/\/login\?next=%2Fowner|\/login\?next=\/owner/);
});
