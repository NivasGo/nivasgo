import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { MAILPIT_URL, WEB_URL, emailFromMailpit, randomPhone } from "../stack";
import { en, useEnglish, screenshot, confirmWomenOnly } from "./helpers";

// Accounts (docs/adr/0022, 0036): sign-up by email (signed in at once, verify link), guest requests held until the
// emailed link, email + password login, forgot/reset by link, cool-down, sign-up with an email that has an
// account, and a password change ending other sessions. Mobile login and SMS codes are off
// (MOBILE_LOGIN_ENABLED=false, the default).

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

const randomEmail = () => `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;

/** /signup with name, email, mobile (a contact) and password: "Check your email" either way. */
async function signUp(page: Page, phone: string, email: string, name = "Sravya E2E") {
  await page.goto(`${WEB_URL}/signup`);
  await page.getByRole("radio", { name: en("signup.tenantShort") }).click();
  await page.getByLabel(en("signup.name")).fill(name);
  await page.getByLabel(en("auth.emailLabel")).fill(email);
  await page.getByLabel(en("login.phone")).fill(phone.slice(3));
  await page.getByLabel(en("password"), { exact: true }).fill(PASSWORD);
  await page.getByLabel(en("signup.terms")).check();
  const since = new Date();
  await page.getByRole("button", { name: en("signup.create") }).click();
  await expect(page.getByRole("heading", { name: en("signup.checkEmail") })).toBeVisible();
  return since;
}

async function emailLogin(page: Page, email: string, password: string) {
  await page.goto(`${WEB_URL}/login`, { waitUntil: "networkidle" });
  await page.getByLabel(en("auth.emailLabel")).fill(email);
  await page.getByLabel(en("password"), { exact: true }).fill(password);
  await page
    .locator("main form")
    .getByRole("button", { name: en("login"), exact: true })
    .click();
}

/** SMS mirrored to the Mailpit dev-inbox for a number (development only). */
async function smsTo(phone: string): Promise<number> {
  const r = await fetch(
    `${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`subject:"to ${phone}"`)}`,
  );
  const body = (await r.json()) as { messages: { Subject: string }[] };
  return body.messages.filter((m) => m.Subject.includes("[DEV sms_dlt]")).length;
}

/** A tenant with a verified email and a password. */
async function verifiedAccount(browser: Browser) {
  const page = await newPage(browser);
  const phone = randomPhone();
  const email = randomEmail();
  const since = await signUp(page, phone, email);
  const { link } = await emailFromMailpit(email, since, "Verify your email");
  expect(await smsTo(phone)).toBe(0); // sign-up sends no SMS
  await page.goto(link!, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: en("login.verify"), exact: true }).click();
  await expect(page.getByRole("status")).toHaveText(en("email.verified"));
  await page.goto(`${WEB_URL}/account`);
  return { page, phone, email };
}

test("guest: schedule a visit without an account; nothing is sent until the emailed link is opened", async ({
  browser,
}) => {
  const page = await newPage(browser, { width: 390, height: 844 });
  const phone = randomPhone();
  const email = randomEmail();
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
  await page.getByLabel(en("guest.emailRequired")).fill(email);
  await page.getByLabel(en("login.phone")).fill(phone.slice(3));
  await expect(page.getByLabel(en("password"), { exact: true })).toHaveCount(0); // guests: no password
  await expect(page.getByLabel(en("login.code"))).toHaveCount(0); // and no code
  await page.getByLabel(en("login.acceptTerms")).check();
  const since = new Date();
  await confirmWomenOnly(page);
  await page.locator("main form button[type=submit]").click();
  await expect(page.getByRole("heading", { name: en("signup.checkEmail") })).toBeVisible();
  await expect(page.getByText(en("guest.checkEmailText", { email }))).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, "guest-visit-check-email");
  expect(await smsTo(phone)).toBe(0);

  // The link: one press sends the request to the owner. Nobody is signed in by it.
  const { link } = await emailFromMailpit(email, since);
  expect(link).toContain("/guest/confirm");
  const confirmPage = await page.goto(link!, { waitUntil: "networkidle" });
  expect(confirmPage?.headers()["referrer-policy"]).toBe("no-referrer");
  await page.getByRole("button", { name: en("guest.confirm") }).click();
  const done = page.getByTestId("guest-confirmed");
  await expect(done).toContainText(PG);
  await expect(done).toContainText(/VS-/);
  await shot(page, "guest-visit-confirmed");
  // No password yet: "Set a password" goes to the emailed reset link.
  await expect(page.getByRole("link", { name: en("password.set") })).toBeVisible();

  // The same link a second time does nothing.
  await page.goto(link!, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: en("guest.confirm") }).click();
  await expect(page.getByText(en("error.link_invalid"))).toBeVisible();
});

test("mobile login is off: the login page asks for email + password only", async ({ browser }) => {
  const page = await newPage(browser, { width: 390, height: 844 });
  await page.goto(`${WEB_URL}/login`, { waitUntil: "networkidle" });
  await expect(page.getByLabel(en("auth.emailLabel"))).toBeVisible();
  await expect(page.getByLabel(en("login.phone"))).toHaveCount(0);
  await expect(page.getByRole("button", { name: en("login.useCode") })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: en("auth.email"), exact: true })).toHaveCount(0);
  await page.goto(`${WEB_URL}/forgot-password`, { waitUntil: "networkidle" });
  await expect(page.getByLabel(en("auth.emailLabel"))).toBeVisible();
  await expect(page.getByLabel(en("login.phone"))).toHaveCount(0);
});

test("sign up with email and password; verify the email; log in with email + password", async ({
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

  await page.goto(`${WEB_URL}/login`, { waitUntil: "networkidle" });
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

test("owner sign-up: email, password and property name; continues to adding the property", async ({
  browser,
}) => {
  const page = await newPage(browser, { width: 360, height: 780 });
  const phone = randomPhone();
  const email = randomEmail();
  await page.goto(`${WEB_URL}/list-your-pg`);
  await page
    .getByRole("link", { name: en("signup") })
    .first()
    .click();
  await expect(page).toHaveURL(/\/owner\/signup/);
  await page.getByLabel(en("signup.name")).fill("Owner E2E");
  await page.getByLabel(en("auth.emailLabel")).fill(email);
  await page.getByLabel(en("login.phone")).fill(phone.slice(3));
  await page.getByLabel(en("password"), { exact: true }).fill(PASSWORD);
  await page.getByLabel(en("signup.businessName")).fill("Owner E2E Residency");
  await page.getByLabel(en("signup.terms")).check();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await shot(page, "owner-signup-360");
  await page.getByRole("button", { name: en("signup.create") }).click();
  await expect(page.getByRole("heading", { name: en("signup.checkEmail") })).toBeVisible();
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

test("log in and sign up pages: welcome, links, and the Looking for a place / Property owner choice", async ({
  browser,
}) => {
  const page = await newPage(browser);
  await page.goto(`${WEB_URL}/login`);
  await expect(page.getByRole("heading", { level: 1, name: en("login.welcome") })).toBeVisible();
  await expect(page.getByText(en("login.welcomeText"))).toBeVisible();
  await page
    .getByRole("link", { name: en("login.createAccount") })
    .first()
    .click();
  await expect(page).toHaveURL(/\/signup/);

  const tenant = page.getByRole("radio", { name: en("signup.tenantShort") });
  const owner = page.getByRole("radio", { name: en("signup.ownerShort") });
  await expect(tenant).toHaveAttribute("aria-checked", "true");
  await expect(page.getByLabel(en("signup.businessName"))).toHaveCount(0);
  await owner.click();
  await expect(owner).toHaveAttribute("aria-checked", "true");
  await expect(page.getByLabel(en("signup.businessName"))).toBeVisible();
  await tenant.click();
  await expect(page.getByLabel(en("signup.businessName"))).toHaveCount(0);
  await expect(page.getByText(en("signup.emailHint"))).toBeVisible();
  await expect(page.getByText(en("signup.panel.title"))).toBeVisible(); // the right-hand card, laptop
  await page
    .getByRole("link", { name: en("login"), exact: true })
    .first()
    .click();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole("link", { name: en("listYourPg") })).toBeVisible();
});
