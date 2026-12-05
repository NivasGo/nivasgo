import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import {
  MAILPIT_URL,
  WEB_URL,
  compose,
  emailFromMailpit,
  otpFromMailpit,
  randomPhone,
} from "../stack";
import { en, useEnglish, screenshot } from "./helpers";

// Accounts (docs/adr/0022): guest requests (mobile code), sign-up, email + password login, forgot/reset,
// cool-down, sign-up with an email that has an account, password change ending other sessions, and
// "Confirm it's you" before changing the mobile when the login is more than 10 minutes old.

const PG = "Sri Sai Ladies Hostel";
const PASSWORD = "monsoon kite garden 42";

const shot = (page: Page, name: string) => screenshot(page, "accounts", name, { fullPage: true });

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

const sql = (q: string) =>
  compose("db", "psql", "-U", "postgres", "-d", "nivasgo", "-qtAc", q).trim();

const randomEmail = () => `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;

/** /signup with name, mobile (code from Mailpit), email + password; returns once the code is verified. */
async function signUp(page: Page, phone: string, email: string, name = "Sravya E2E") {
  await page.goto(`${WEB_URL}/signup`);
  await page.getByRole("button", { name: en("auth.choose.tenant") }).click();
  await page.getByLabel(en("signup.name")).fill(name);
  await page.getByLabel(en("login.phone")).fill(phone.slice(3));
  await page.getByLabel(en("signup.emailOptional")).fill(email);
  await page.getByLabel(en("password"), { exact: true }).fill(PASSWORD);
  await page.getByLabel(en("login.acceptTerms")).check();
  const since = new Date();
  await page.getByRole("button", { name: en("login.sendOtp") }).click();
  await page.getByLabel(en("login.code")).fill(await otpFromMailpit(phone, since));
  await expect(page.getByRole("heading", { name: en("signup.checkEmail") })).toBeVisible();
  return since;
}

async function emailLogin(page: Page, email: string, password: string) {
  await page.goto(`${WEB_URL}/login`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: en("auth.email"), exact: true }).click();
  await page.getByLabel(en("auth.emailLabel")).fill(email);
  await page.getByLabel(en("password"), { exact: true }).fill(password);
  await page
    .locator("main form")
    .getByRole("button", { name: en("login"), exact: true })
    .click();
}

/** A tenant with a verified email and a password. */
async function verifiedAccount(browser: Browser) {
  const page = await newPage(browser);
  const phone = randomPhone();
  const email = randomEmail();
  const since = await signUp(page, phone, email);
  const { link } = await emailFromMailpit(email, since, "Verify your email");
  await page.goto(link!, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: en("login.verify"), exact: true }).click();
  await expect(page.getByRole("status")).toHaveText(en("email.verified"));
  await page.goto(`${WEB_URL}/account`);
  return { page, phone, email };
}

test("guest: schedule a visit without an account, stay signed in, set a password, log in with it", async ({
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

  await expect(page.getByText(en("guest.choose"))).toBeVisible();
  await page.getByRole("button", { name: en("guest.continue") }).click();
  await page
    .getByRole("group", { name: en("visit.hours") })
    .getByRole("button")
    .first()
    .click();
  await page.getByLabel(en("signup.name")).fill("Guest Anjali");
  await page.getByLabel(en("login.phone")).fill(phone.slice(3));
  await page.getByLabel(en("guest.emailRequired")).fill(randomEmail());
  await expect(page.getByLabel(en("password"), { exact: true })).toHaveCount(0); // guests: no password
  await page.getByLabel(en("login.acceptTerms")).check();
  const since = new Date();
  await page
    .locator("main form")
    .getByRole("button", { name: en("login.sendOtp") })
    .click();
  const code = await otpFromMailpit(phone, since);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, "guest-visit-code");
  // The sixth digit sends the request: no button press.
  await page.getByLabel(en("login.code")).fill(code);
  await expect(page).toHaveURL(/\/bookings\?sent=1&ref=VS-/);
  // Signed in: the summary, not "log in to track it".
  const sent = page.getByRole("status").filter({ hasText: en("guest.sentTitle") });
  await expect(sent.getByRole("heading", { name: en("guest.sentTitle") })).toBeVisible();
  await expect(sent).toContainText(PG);
  await expect(sent.getByText(en("sent.next"))).toBeVisible();
  await expect(sent.getByText(/The owner usually replies within \d+ hours/)).toBeVisible();
  await expect(page.getByRole("link", { name: en("login"), exact: true })).toHaveCount(0);
  await shot(page, "guest-visit-sent");

  // "Set a password to track this request", with the session the guest is in.
  await expect(sent.getByRole("heading", { name: en("guest.setPasswordTitle") })).toBeVisible();
  await page.getByLabel(en("password"), { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: en("password.set") }).click();
  await expect(page.getByText(en("sent.setPasswordSaved"))).toBeVisible();
  await shot(page, "guest-password-set");

  // On another browser: the number and that password (no code) show the request.
  const other = await newPage(browser, { width: 390, height: 844 });
  await other.goto(`${WEB_URL}/bookings`);
  await expect(other).toHaveURL(/\/login/);
  await other.waitForLoadState("networkidle");
  await other.getByLabel(en("login.phone")).fill(phone.slice(3));
  await other.getByLabel(en("password"), { exact: true }).fill(PASSWORD);
  await other
    .locator("main form")
    .getByRole("button", { name: en("login"), exact: true })
    .click();
  await expect(other).toHaveURL(/\/bookings/);
  await expect(other.locator("main")).toContainText(PG);
});

/** SMS mirrored to the Mailpit dev-inbox for a number (development only). */
async function smsTo(phone: string): Promise<number> {
  const r = await fetch(
    `${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`subject:"to ${phone}"`)}`,
  );
  const body = (await r.json()) as { messages: { Subject: string }[] };
  return body.messages.filter((m) => m.Subject.includes("[DEV sms_dlt]")).length;
}

test("mobile + password: one code at sign-up, then logging in sends no SMS; forgot password by code", async ({
  browser,
}) => {
  const page = await newPage(browser, { width: 390, height: 844 });
  const phone = randomPhone();
  // Sign up as a tenant with a password and no email: ONE code proves the number.
  await page.goto(`${WEB_URL}/signup`);
  await page.getByRole("button", { name: en("auth.choose.tenant") }).click();
  await page.getByLabel(en("signup.name")).fill("Mobile Password E2E");
  await page.getByLabel(en("login.phone")).fill(phone.slice(3));
  await page.getByLabel(en("signup.passwordOptional")).fill(PASSWORD);
  await page.getByLabel(en("login.acceptTerms")).check();
  const since = new Date();
  await page.getByRole("button", { name: en("login.sendOtp") }).click();
  await page.getByLabel(en("login.code")).fill(await otpFromMailpit(phone, since));
  await page.waitForURL((u) => !u.pathname.endsWith("/signup"));
  await expect(page.getByRole("heading", { name: en("prompt.password.title") })).toHaveCount(0);
  const afterSignup = await smsTo(phone);
  expect(afterSignup).toBe(1);
  await page.context().clearCookies();

  // Wrong password: the same message whatever was wrong.
  await page.goto(`${WEB_URL}/login`, { waitUntil: "networkidle" });
  await page.getByLabel(en("login.phone")).fill(phone.slice(3));
  await page.getByLabel(en("password"), { exact: true }).fill("not my password at all");
  await page
    .locator("main form")
    .getByRole("button", { name: en("login"), exact: true })
    .click();
  await expect(page.getByText(en("login.mobilePasswordIncorrect"))).toBeVisible();
  await shot(page, "login-mobile-password-wrong");

  // The right one logs in, with no SMS.
  await page.getByLabel(en("password"), { exact: true }).fill(PASSWORD);
  await page
    .locator("main form")
    .getByRole("button", { name: en("login"), exact: true })
    .click();
  await page.waitForURL((u) => !u.pathname.endsWith("/login"));
  await page.waitForTimeout(1500); // anything queued would reach Mailpit within this
  expect(await smsTo(phone)).toBe(afterSignup);
  await page.context().clearCookies();

  // Forgot password on the Mobile tab: a reset code, a new password, logged in.
  await page.goto(`${WEB_URL}/login`, { waitUntil: "networkidle" });
  await page.getByRole("link", { name: en("password.forgot") }).click();
  await expect(page).toHaveURL(/\/forgot-password\?via=mobile/);
  await page.waitForLoadState("networkidle");
  await page.getByLabel(en("login.phone")).fill(phone.slice(3));
  const resetSince = new Date();
  await page.getByRole("button", { name: en("login.sendOtp") }).click();
  await page.getByLabel(en("login.code")).fill(await otpFromMailpit(phone, resetSince));
  await page.getByLabel(en("password.new")).fill("a brand new phrase");
  await shot(page, "forgot-password-mobile-code");
  await page.getByRole("button", { name: en("password.reset") }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/forgot-password"));
  await page.context().clearCookies();

  // "Use a code instead" still works as a fallback.
  await page.goto(`${WEB_URL}/login`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: en("login.useCode") }).click();
  await expect(page.getByRole("button", { name: en("auth.need.phone") })).toBeVisible();
});

test("sign up with mobile, email and password; verify the email; log in with email + password", async ({
  browser,
}) => {
  const { page, email } = await verifiedAccount(browser);
  await page.goto(`${WEB_URL}/account`);
  await expect(page.getByText(en("account.emailVerified"), { exact: true })).toBeVisible();
  await shot(page, "account-contact");
  await page
    .getByRole("button", { name: en("logout") })
    .first()
    .click();

  // A wrong password and an unknown email give the same message.
  await emailLogin(page, email, "not my password");
  await expect(page.locator("main form [role=alert]")).toHaveText(en("error.login_failed"));
  await emailLogin(page, randomEmail(), PASSWORD);
  await expect(page.locator("main form [role=alert]")).toHaveText(en("error.login_failed"));
  await shot(page, "login-email-password");

  await emailLogin(page, email, PASSWORD);
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto(`${WEB_URL}/account`);
  await expect(page.locator("main")).toContainText(email);
});

test("forgot password: link by email, reset, old password stops working", async ({ browser }) => {
  const { page, email } = await verifiedAccount(browser);
  await page
    .getByRole("button", { name: en("logout") })
    .first()
    .click();

  await page.goto(`${WEB_URL}/login`);
  await page.getByRole("tab", { name: en("auth.email"), exact: true }).click();
  await page.getByRole("link", { name: en("password.forgot") }).click();
  await expect(page).toHaveURL(/\/forgot-password/);
  await page.waitForLoadState("networkidle"); // hydrated: the form submits through its action
  await page.getByLabel(en("auth.emailLabel")).fill(email);
  const since = new Date();
  await page.getByRole("button", { name: en("password.sendLink") }).click();
  await expect(page.getByRole("status")).toHaveText(en("password.linkSent"));
  const { link } = await emailFromMailpit(email, since, "Reset your NivasGo password");
  const resetPage = await page.goto(link!, { waitUntil: "networkidle" });
  // The token never leaks: no referrer from this page, and it is gone from the address bar at once.
  expect(resetPage?.headers()["referrer-policy"]).toBe("no-referrer");
  await expect(page).toHaveURL(`${WEB_URL}/reset-password`);
  await page.getByLabel(en("password.new")).fill("a brand new phrase");
  await shot(page, "reset-password");
  await page.getByRole("button", { name: en("password.reset") }).click();
  await expect(page.getByRole("status")).toContainText(en("password.resetDone"));

  await emailLogin(page, email, PASSWORD);
  await expect(page.locator("main form [role=alert]")).toHaveText(en("error.login_failed"));
  await emailLogin(page, email, "a brand new phrase");
  await expect(page).not.toHaveURL(/\/login/);
});

test("five wrong passwords: 15-minute cool-down, same message, and the owner is told", async ({
  browser,
}) => {
  const { page, email } = await verifiedAccount(browser);
  await page
    .getByRole("button", { name: en("logout") })
    .first()
    .click();
  const since = new Date();
  for (let i = 0; i < 5; i++) {
    await emailLogin(page, email, `wrong password ${i}`);
    await expect(page.locator("main form [role=alert]")).toHaveText(en("error.login_failed"));
  }
  await emailLogin(page, email, PASSWORD); // the right password, during the cool-down
  await expect(page.locator("main form [role=alert]")).toHaveText(en("error.login_failed"));
  await expect(page).toHaveURL(/\/login/);
  const notice = await emailFromMailpit(email, since, "Email login paused");
  expect(notice.link).toContain("/forgot-password");
});

test("sign-up with an email that already has an account: 'Check your email', and that inbox is told", async ({
  browser,
}) => {
  const { email } = await verifiedAccount(browser);
  const page = await newPage(browser);
  const since = await signUp(page, randomPhone(), email, "Someone Else");
  await expect(page.getByText(en("signup.checkEmailText", { email }))).toBeVisible();
  await shot(page, "signup-check-email");
  const notice = await emailFromMailpit(email, since, "You already have a NivasGo account");
  expect(notice.text).toContain("You already have an account");
});

test("changing the password ends the other sessions", async ({ browser }) => {
  const { page, email } = await verifiedAccount(browser);
  const other = await newPage(browser);
  await emailLogin(other, email, PASSWORD);
  await expect(other).not.toHaveURL(/\/login/);

  await page.goto(`${WEB_URL}/account`);
  await page.getByRole("button", { name: en("password.change") }).click();
  await page.getByLabel(en("password.current")).fill(PASSWORD);
  await page.getByLabel(en("password.new")).fill("a brand new phrase");
  await page
    .locator("main form")
    .getByRole("button", { name: en("password.change") })
    .click();
  await expect(page.getByRole("status")).toContainText(en("password.saved"));
  await shot(page, "account-password-changed");

  await other.goto(`${WEB_URL}/account`);
  await expect(other).toHaveURL(/\/login/); // that session ended
  await page.goto(`${WEB_URL}/account`);
  await expect(page).toHaveURL(/\/account/); // this one stays
});

test("an old login must 'Confirm it's you' before changing the mobile; other sessions end", async ({
  browser,
}) => {
  const { page, email } = await verifiedAccount(browser);
  const other = await newPage(browser);
  await emailLogin(other, email, PASSWORD);
  await expect(other).not.toHaveURL(/\/login/);
  // Both logins are now more than 10 minutes old (e.g. a session copied from this browser).
  sql(`UPDATE auth_sessions SET reauth_at = now() - interval '11 minutes'
       WHERE user_id = (SELECT id FROM users WHERE email = '${email}')`);

  await page.goto(`${WEB_URL}/account`, { waitUntil: "networkidle" });
  await page
    .getByRole("button", { name: en("account.change") })
    .first()
    .click();
  const newPhone = randomPhone();
  await page.getByLabel(en("account.newMobile")).fill(newPhone.slice(3));
  await page
    .locator("main form")
    .getByRole("button", { name: en("login.sendOtp") })
    .click();

  const dialog = page.getByRole("dialog", { name: en("reauth.title") });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel(en("password"), { exact: true }).fill("not my password");
  await dialog.getByRole("button", { name: en("reauth.confirm") }).click();
  await expect(dialog.getByRole("alert")).toHaveText(en("error.password_incorrect"));
  await shot(page, "confirm-its-you");
  await dialog.getByLabel(en("password"), { exact: true }).fill(PASSWORD);
  const since = new Date();
  await dialog.getByRole("button", { name: en("reauth.confirm") }).click();
  await expect(dialog).toHaveCount(0);

  // The action was retried: the code went to the new number.
  await page.getByLabel(en("login.code")).fill(await otpFromMailpit(newPhone, since));
  await expect(page.getByRole("status")).toContainText(en("account.contactSaved"));
  await expect(page.locator("main")).toContainText(newPhone);

  await other.goto(`${WEB_URL}/account`);
  await expect(other).toHaveURL(/\/login/); // the other session ended
});

test("owner sign-up from 'List your PG' needs email + password and continues to adding the PG", async ({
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
  await page.getByLabel(en("password"), { exact: true }).fill(PASSWORD);
  await page.getByLabel(en("login.acceptTerms")).check();
  const since = new Date();
  await page.getByRole("button", { name: en("login.sendOtp") }).click();
  const code = await otpFromMailpit(phone, since);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await shot(page, "owner-signup-360");
  await page.getByLabel(en("login.code")).fill(code); // the sixth digit sends the form
  await page.getByRole("button", { name: en("signup.continue") }).click();
  await expect(page).toHaveURL(/\/list-your-pg/);
  await expect(page.getByText(en("ob.loginFirst"))).toHaveCount(0);
});

// PR evidence for the log in and sign up redesign (#41): each at 1366 × 768 and 390 × 844, first screen
// only, as a visitor sees them. `ci-` in CI (PLAYBOOK H1), in the ci-screenshots artifact under accounts/.
for (const [width, height] of [
  [1366, 768],
  [390, 844],
] as const) {
  test(`log in and sign up at ${width}px`, async ({ browser }) => {
    const page = await newPage(browser, { width, height });
    await page.goto(`${WEB_URL}/login`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await screenshot(page, "accounts", `login-${width}`);
    await page.goto(`${WEB_URL}/signup`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await screenshot(page, "accounts", `signup-${width}`);
  });
}
