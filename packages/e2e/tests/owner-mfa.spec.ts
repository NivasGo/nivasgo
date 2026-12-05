import { expect, test } from "@playwright/test";
import { generate } from "otplib";
import { WEB_URL, clearRateLimits, messageFromMailpit } from "../stack";
import { cookieNamed, en, loginWithOtp, useEnglish } from "./helpers";

// Owners: an optional authenticator app from Account, then required on owner screens after each login, and a
// "New device logged in" notice. Uses the third seeded owner (no other spec logs in as them) and removes the
// authenticator again at the end, so the test can run repeatedly.
const OWNER = "+919000010003";

test("owner: add an authenticator, log in on a new device, verify, remove it", async ({
  browser,
}) => {
  test.setTimeout(180_000); // waits for two fresh 30-second authenticator steps
  clearRateLimits();
  const first = await browser.newContext();
  await useEnglish(first);
  const page = await first.newPage();
  await loginWithOtp(page, WEB_URL, OWNER);

  // The device id is an httpOnly cookie (never visible to page scripts), kept for about 400 days.
  const device = cookieNamed(await first.cookies(WEB_URL), "ng_dev");
  expect(device.httpOnly).toBe(true);
  expect(device.expires * 1000).toBeGreaterThan(Date.now() + 300 * 86_400_000);

  await page.goto(`${WEB_URL}/account`);
  const box = page.getByTestId("authenticator");
  await box.getByRole("button", { name: en("account.mfa.add") }).click();
  await expect(box.getByAltText(en("account.mfa.qrAlt"))).toBeVisible();
  const secret = (await box.locator("code").innerText()).replace(/\s/g, "");
  await box.getByLabel(en("login.code")).fill(await generate({ secret }));
  await box.getByRole("button", { name: en("mfa.confirm") }).click();
  await expect(box.getByTestId("recovery-codes").locator("li")).toHaveCount(10);
  await box.getByRole("button", { name: en("mfa.continue") }).click();
  await expect(box.getByText(en("account.mfa.on"))).toBeVisible();

  // A second browser = a new device: told by SMS (mirrored to Mailpit locally), and the owner console asks
  // for the authenticator code before it opens.
  const second = await browser.newContext();
  await useEnglish(second);
  const other = await second.newPage();
  const since = new Date();
  clearRateLimits();
  await loginWithOtp(other, WEB_URL, OWNER);
  await other.goto(`${WEB_URL}/owner`);
  await expect(other).toHaveURL(/\/owner\/verify/);
  await expect(other.getByText(en("owner.verify.help"))).toBeVisible();
  // The owner has a verified email, so the notice is an email, not an SMS (ADR 0022, 2026-12-05).
  // Its subject is in the owner's language (this seed owner's is Telugu).
  const notice = await Promise.any([
    messageFromMailpit("NivasGo: new device logged in", since),
    messageFromMailpit("NivasGo: కొత్త పరికరం నుండి లాగిన్", since),
  ]);
  expect(notice).toBeTruthy();

  await other.getByLabel(en("login.code")).fill("000000");
  await other.getByRole("button", { name: en("login.verify"), exact: true }).click();
  await expect(other.locator("form [role=alert]")).toHaveText(en("error.totp_invalid"));
  // A fresh 30-second step: the code used to confirm enrolment cannot be replayed.
  await other.waitForTimeout(31_000 - (Date.now() % 30_000));
  await other.getByLabel(en("login.code")).fill(await generate({ secret }));
  await other.getByRole("button", { name: en("login.verify"), exact: true }).click();
  await expect(other).toHaveURL(`${WEB_URL}/owner`);
  await expect(other.getByRole("navigation", { name: en("oc.menu") })).toBeVisible();

  // Remove it again (needs a current code; the first browser is logged out).
  await other.goto(`${WEB_URL}/account`);
  const box2 = other.getByTestId("authenticator");
  await box2.getByRole("button", { name: en("account.mfa.remove") }).click();
  await other.waitForTimeout(31_000 - (Date.now() % 30_000));
  await box2.getByLabel(en("login.code")).fill(await generate({ secret }));
  await box2.getByRole("button", { name: en("account.mfa.remove") }).click();
  await expect(box2.getByRole("button", { name: en("account.mfa.add") })).toBeVisible();

  await first.close();
  await second.close();
});
