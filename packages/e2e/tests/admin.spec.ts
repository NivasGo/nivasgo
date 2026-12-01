import { expect, test } from "@playwright/test";
import { generate } from "otplib";
import { ADMIN_URL, WEB_URL } from "../stack";
import { cookieNamed, en, expectSessionCookie, loginWithOtp, useEnglish } from "./helpers";

test("admin: OTP + TOTP enrolment -> dashboard; Strict cookies never reach the web app", async ({
  page,
  context,
}) => {
  const phone = process.env.E2E_ADMIN_PHONE;
  expect(phone, "global-setup creates the admin").toBeTruthy();
  await useEnglish(context);

  await loginWithOtp(page, ADMIN_URL, phone!);

  // A platform admin without TOTP is sent to enrolment; the dashboard is not reachable yet.
  await expect(page).toHaveURL(`${ADMIN_URL}/mfa/enroll`);
  await page.goto(`${ADMIN_URL}/dashboard`);
  await expect(page).toHaveURL(`${ADMIN_URL}/mfa/enroll`);

  await page.getByRole("button", { name: en("mfa.start") }).click();
  await expect(page.getByAltText("TOTP QR code")).toBeVisible();
  const secret = (await page.locator("code").first().innerText()).replace(/\s/g, "");
  expect(secret).toMatch(/^[A-Z2-7]{16,}=*$/);

  await page.getByLabel(en("login.code")).fill(await generate({ secret }));
  await page.getByRole("button", { name: en("mfa.confirm") }).click();
  await expect(page.getByTestId("recovery-codes").locator("li")).toHaveCount(10);
  await page.getByRole("button", { name: en("mfa.continue") }).click();

  await expect(page).toHaveURL(`${ADMIN_URL}/dashboard`);
  await expect(page.getByRole("heading", { level: 1, name: en("admin.title") })).toBeVisible();
  await expect(page.getByTestId("logged-in-as")).toContainText("platform_admin");
  await expect(page.getByTestId("logged-in-as")).toContainText("TOTP ✓");

  // Admin cookies: own names, httpOnly, Secure, SameSite=Strict.
  const adminCookies = await context.cookies(ADMIN_URL);
  expectSessionCookie(cookieNamed(adminCookies, "nga_at"), "Strict");
  expectSessionCookie(cookieNamed(adminCookies, "nga_rt"), "Strict");
  expect(adminCookies.map((c) => c.name)).not.toContain("ng_at");

  // Same browser, web origin: the admin cookies are not sent and nobody is logged in there.
  // Only cookie NAMES are collected, so a failure never prints a token.
  const sentToWeb: string[][] = [];
  page.on("request", async (req) => {
    if (!req.url().startsWith(WEB_URL)) return;
    const header = (await req.allHeaders()).cookie ?? "";
    sentToWeb.push(header.split(";").map((part) => part.trim().split("=")[0] ?? ""));
  });
  await page.goto(`${WEB_URL}/`);
  await expect(page.getByRole("link", { name: en("login") })).toBeVisible();
  expect(sentToWeb.length).toBeGreaterThan(0);
  expect(sentToWeb.flat().filter((name) => name.startsWith("nga_"))).toEqual([]);
  expect(
    (await context.cookies(WEB_URL)).map((c) => c.name).filter((n) => n.startsWith("nga_")),
  ).toEqual([]);

  // Back on admin the session is still there; logout ends it.
  await page.goto(`${ADMIN_URL}/dashboard`);
  await expect(page.getByTestId("logged-in-as")).toBeVisible();
  await page.getByRole("button", { name: en("logout") }).click();
  await expect(page).toHaveURL(/\/login/);
  expect((await context.cookies(ADMIN_URL)).map((c) => c.name)).not.toContain("nga_rt");
});
