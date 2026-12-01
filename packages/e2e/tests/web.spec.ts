import { expect, test } from "@playwright/test";
import { SEED_OWNER_PHONE, WEB_URL, randomPhone } from "../stack";
import { cookieNamed, en, expectSessionCookie, loginWithOtp, useEnglish } from "./helpers";

test.beforeEach(async ({ context }) => {
  await useEnglish(context);
});

test("tenant: OTP login creates an account, Lax session cookies, logout clears them", async ({
  page,
  context,
}) => {
  const phone = randomPhone(); // new number -> a tenant account is created on first login
  await loginWithOtp(page, WEB_URL, phone);

  await expect(page).toHaveURL(`${WEB_URL}/`);
  await expect(page.getByTestId("logged-in-as")).toContainText(phone);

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

test("owner: OTP login opens /owner with properties and photos, then logout", async ({
  page,
  context,
}) => {
  await loginWithOtp(page, WEB_URL, SEED_OWNER_PHONE);

  await expect(page).toHaveURL(/\/owner(\?|$)/);
  await expect(page.getByRole("heading", { level: 1, name: en("owner.title") })).toBeVisible();
  await expect(page.getByTestId("logged-in-as")).toContainText("owner");

  const nav = page.getByRole("navigation", { name: "Owner console" });
  await expect(nav.getByText(en("owner.properties"))).toBeVisible();
  const properties = nav.getByRole("link");
  expect(await properties.count()).toBeGreaterThan(0);

  // Seeded photos went through the real pipeline and were approved: they load as images.
  const images = page.locator("main figure img");
  await expect(images.first()).toBeVisible();
  await expect
    .poll(() =>
      images.first().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth),
    )
    .toBeGreaterThan(0);

  // Opening another property keeps the session.
  if ((await properties.count()) > 1) {
    await properties.nth(1).click();
    await expect(page).toHaveURL(/\/owner\?p=/);
  }

  expectSessionCookie(cookieNamed(await context.cookies(WEB_URL), "ng_at"), "Lax");

  await page.getByRole("button", { name: en("logout") }).click();
  await expect(page).toHaveURL(`${WEB_URL}/`);
  await page.goto(`${WEB_URL}/owner`);
  await expect(page).toHaveURL(/\/login\?next=%2Fowner|\/login\?next=\/owner/);
});
