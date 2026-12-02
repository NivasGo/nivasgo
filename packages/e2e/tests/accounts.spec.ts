import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { WEB_URL, emailFromMailpit, otpFromMailpit, randomPhone } from "../stack";
import { en, loginWithOtp, useEnglish } from "./helpers";

// Accounts without passwords (docs/adr/0022): guest requests, sign-up, email login, owner sign-up.

const PG = "Sri Sai Ladies Hostel";

const shot = (page: Page, name: string) =>
  page.screenshot({
    path: `screenshots/accounts/${name}.jpg`,
    type: "jpeg",
    quality: 70,
    fullPage: true,
  });

const opened: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

async function newPage(browser: Browser, viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({ viewport });
  opened.push(context);
  await useEnglish(context);
  return context.newPage();
}

const randomEmail = () => `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;

test("guest: schedule a visit without an account, then log in with that number to track it", async ({
  browser,
}) => {
  const page = await newPage(browser, { width: 390, height: 844 });
  const phone = randomPhone();
  await page.goto(`${WEB_URL}/search?city=hyderabad&q=sri%20sai%20ladies`);
  await page.locator("main article h2 a", { hasText: PG }).first().click();
  await page
    .getByRole("link", { name: en("scheduleVisit") })
    .first()
    .click();

  // Not logged in: "Log in" or "Continue as guest".
  await expect(page.getByText(en("guest.choose"))).toBeVisible();
  await expect(page.getByRole("link", { name: en("login"), exact: true }).last()).toBeVisible();
  await page.getByRole("button", { name: en("guest.continue") }).click();

  await page
    .getByRole("group", { name: en("visit.hours") })
    .getByRole("button")
    .first()
    .click();
  await page.getByLabel(en("signup.name")).fill("Guest Anjali");
  await page.getByLabel(en("login.phone")).fill(phone.slice(3));
  await page.getByLabel(en("auth.emailLabel")).fill(randomEmail());
  await page.getByLabel(en("login.acceptTerms")).check();
  const since = new Date();
  await page
    .locator("main form")
    .getByRole("button", { name: en("login.sendOtp") })
    .click();
  await page.getByLabel(en("login.code")).fill(await otpFromMailpit(phone, since));
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
  await shot(page, "guest-visit-code");
  await page
    .locator("main form")
    .getByRole("button", { name: /Schedule visit · / })
    .click();

  const saved = en("guest.saved", { phone: `+91 XXXXX X${phone.slice(-4)}` });
  await expect(page.getByRole("status")).toContainText(saved);
  await shot(page, "guest-visit-sent");

  // No session was kept: the header still offers "Log in".
  await page.goto(`${WEB_URL}/bookings`);
  await expect(page).toHaveURL(/\/login/);
  await loginWithOtp(page, WEB_URL, phone, { keepUrl: true });
  await expect(page).toHaveURL(/\/bookings/);
  await expect(page.locator("main")).toContainText(PG);
});

test("sign up with mobile and email, verify the email by link, then log in by email", async ({
  browser,
}) => {
  const page = await newPage(browser);
  const phone = randomPhone();
  const email = randomEmail();
  await page.goto(`${WEB_URL}/login`);
  await page.getByRole("link", { name: en("signup") }).click();
  await expect(page).toHaveURL(/\/signup/);
  await page.getByLabel(en("signup.name")).fill("Sravya E2E");
  await page.getByLabel(en("login.phone")).fill(phone.slice(3));
  await page.getByLabel(en("signup.emailOptional")).fill(email);
  await page.getByLabel(en("login.acceptTerms")).check();
  let since = new Date();
  await page.getByRole("button", { name: en("login.sendOtp") }).click();
  await page.getByLabel(en("login.code")).fill(await otpFromMailpit(phone, since));
  await page.getByRole("button", { name: en("login.verify"), exact: true }).click();
  await expect(page).not.toHaveURL(/\/signup/);

  // The email got a code and a link; the link verifies it (one press, no login needed).
  const { link } = await emailFromMailpit(email, since);
  expect(link).toContain("/verify-email?token=");
  await page.goto(link!);
  await page.getByRole("button", { name: en("login.verify"), exact: true }).click();
  await expect(page.getByRole("status")).toHaveText(en("email.verified"));
  await page.goto(`${WEB_URL}/account`);
  await expect(page.getByText(en("account.emailVerified"), { exact: true })).toBeVisible();
  await shot(page, "account-contact");

  // Log out, then log in with the email.
  await page
    .getByRole("button", { name: en("logout") })
    .first()
    .click();
  await page.goto(`${WEB_URL}/login`);
  await page.getByRole("button", { name: en("auth.email"), exact: true }).click();
  await page.getByLabel(en("auth.emailLabel")).fill(email);
  since = new Date();
  await page.getByRole("button", { name: en("login.sendOtp") }).click();
  await expect(page.getByRole("status")).toHaveText(en("login.codeSent", { phone: email }));
  await shot(page, "login-email-code");
  const { code } = await emailFromMailpit(email, since);
  await page.getByLabel(en("login.code")).fill(code);
  await page.getByRole("button", { name: en("login.verify"), exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto(`${WEB_URL}/account`);
  await expect(page.locator("main")).toContainText(email);
});

test("an unknown email gets the same answer, then 'Finish creating your account'", async ({
  browser,
}) => {
  const page = await newPage(browser);
  const email = randomEmail();
  const phone = randomPhone();
  await page.goto(`${WEB_URL}/login`);
  await page.getByRole("button", { name: en("auth.email"), exact: true }).click();
  await page.getByLabel(en("auth.emailLabel")).fill(email);
  let since = new Date();
  await page.getByRole("button", { name: en("login.sendOtp") }).click();
  await expect(page.getByRole("status")).toHaveText(en("login.codeSent", { phone: email }));
  await page.getByLabel(en("login.code")).fill((await emailFromMailpit(email, since)).code);
  await page.getByRole("button", { name: en("login.verify"), exact: true }).click();

  await expect(page.getByRole("heading", { name: en("finish.title") })).toBeVisible();
  await page.getByLabel(en("signup.name")).fill("Finish E2E");
  await page.getByLabel(en("login.phone")).fill(phone.slice(3));
  await page.getByLabel(en("login.acceptTerms")).check();
  since = new Date();
  await page.getByRole("button", { name: en("login.sendOtp") }).click();
  await page.getByLabel(en("login.code")).fill(await otpFromMailpit(phone, since));
  await shot(page, "finish-account");
  await page.getByRole("button", { name: en("finish.submit") }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto(`${WEB_URL}/account`);
  await expect(page.getByText(en("account.emailVerified"), { exact: true })).toBeVisible();
});

test("owner sign-up from 'List your PG' continues straight to adding the PG", async ({
  browser,
}) => {
  const page = await newPage(browser, { width: 360, height: 780 });
  const phone = randomPhone();
  await page.goto(`${WEB_URL}/list-your-pg`);
  await page
    .getByRole("link", { name: en("signup") })
    .first()
    .click();
  await expect(page).toHaveURL(/\/owner\/signup/);
  await page.getByLabel(en("signup.name")).fill("Owner E2E");
  await page.getByLabel(en("login.phone")).fill(phone.slice(3));
  await page.getByLabel(en("auth.emailLabel")).fill(randomEmail());
  await page.getByLabel(en("login.acceptTerms")).check();
  const since = new Date();
  await page.getByRole("button", { name: en("login.sendOtp") }).click();
  await page.getByLabel(en("login.code")).fill(await otpFromMailpit(phone, since));
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(360);
  await shot(page, "owner-signup-360");
  await page.getByRole("button", { name: en("login.verify"), exact: true }).click();
  await expect(page).toHaveURL(/\/list-your-pg/);
  await expect(page.getByText(en("ob.loginFirst"))).toHaveCount(0);
});
