import { test, type Browser, type Page } from "@playwright/test";
import { MAILPIT_URL, WEB_URL, otpFromMailpit, randomPhone } from "../stack";
import { en, loginWithOtp, openOwnerPage, useEnglish } from "../tests/helpers";

// Visual QA for request messages (group A, 2026-12-05): a request to book and a guest's visit request
// reach the owner, and "accepted, pay the booking amount" reaches the tenant, in the Mailpit dev-inbox
// (SMS/WhatsApp are mirrored there in development), at 390 and 1366. Run it inside quiet hours
// (9 PM-8 AM IST) to prove they are not deferred. Not a test; someone looks at every screenshot.
//   $env:QA_DIR = "2026-12-05-batch"; pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts notify.shots.ts

const dir = process.env.QA_DIR ?? new Date().toISOString().slice(0, 10);
const outDir = new URL(`../../../docs/qa/${dir}/`, import.meta.url);
const PG = "Sri Sai Ladies Hostel";
const OWNER = "+919000010001";
const SIZES = [
  [390, 844],
  [1366, 768],
] as const;

function file(name: string): string {
  return new URL(`${name}.png`, outDir).pathname.replace(/^\/([A-Z]:)/, "$1");
}

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(300);
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  await page.screenshot({ path: file(`a-${name}-${width}x${height}`), fullPage: true });
  console.log(`shot a-${name}-${width}x${height}: ${page.url()}`);
}

async function person(browser: Browser, width: number, height: number): Promise<Page> {
  const phone = width < 600;
  const context = await browser.newContext({
    viewport: { width, height },
    isMobile: phone,
    hasTouch: phone,
  });
  await useEnglish(context);
  return context.newPage();
}

/** The dev-inbox copy of an SMS/WhatsApp message, e.g. "booking.requested to +919000010001". */
async function devInboxId(subjectPart: string, since: Date): Promise<string> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const list = (await (await fetch(`${MAILPIT_URL}/api/v1/messages?limit=100`)).json()) as {
      messages: { ID: string; Subject: string; Created: string }[];
    };
    const hit = list.messages.find(
      (m) =>
        m.Subject.includes(subjectPart) && new Date(m.Created).getTime() >= since.getTime() - 1000,
    );
    if (hit) {
      console.log(`dev-inbox: "${hit.Subject}" at ${hit.Created}`);
      return hit.ID;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No "${subjectPart}" in the Mailpit dev-inbox within 30s`);
}

async function showInbox(browser: Browser, id: string, name: string): Promise<void> {
  for (const [w, h] of SIZES) {
    const page = await person(browser, w, h);
    await page.goto(`${MAILPIT_URL}/view/${id}`);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1500); // the message body renders in an iframe
    await shot(page, name);
    await page.context().close();
  }
}

async function openListing(page: Page): Promise<void> {
  await page.goto(`${WEB_URL}/search?city=hyderabad&q=sri%20sai%20ladies`);
  await page.locator("main article h2 a", { hasText: PG }).first().click();
  await page.waitForURL(/\/listing\//);
}

test.describe.configure({ mode: "serial" });

test("request to book: owner told at once; acceptance tells the tenant to pay", async ({
  browser,
}) => {
  console.log(`IST now: ${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}`);
  const tenant = await person(browser, 390, 844);
  const phone = randomPhone();
  await tenant.goto(`${WEB_URL}/signup`);
  await loginWithOtp(tenant, WEB_URL, phone, { name: "Priya QA" });
  await tenant.waitForURL((u) => !u.pathname.endsWith("/login"));
  await openListing(tenant);
  await tenant
    .getByRole("link", { name: en("requestToBook") })
    .first()
    .click();
  await tenant.getByLabel(en("book.occupation")).fill("Notify QA engineer");
  await tenant.getByLabel(en("book.consent")).check();
  const requested = new Date();
  await tenant
    .locator("form")
    .getByRole("button", { name: en("requestToBook") })
    .click();
  await tenant.waitForURL(/\/bookings/);
  await shot(tenant, "tenant-request-sent");
  await showInbox(
    browser,
    await devInboxId(`booking.requested to ${OWNER}`, requested),
    "owner-sms-booking-requested",
  );

  const owner = await person(browser, 1366, 768);
  await loginWithOtp(owner, WEB_URL, OWNER);
  await owner.waitForURL((u) => !u.pathname.endsWith("/login"));
  await openOwnerPage(owner, "/owner/requests", PG);
  const card = owner.locator("article", { hasText: "Notify QA engineer" }).first();
  await card.scrollIntoViewIfNeeded();
  await shot(owner, "owner-request-card");
  const accepted = new Date();
  await card.getByRole("button", { name: /Accept & hold/ }).click();
  await card.getByText(en("booking.accepted")).waitFor();
  await showInbox(
    browser,
    await devInboxId(`booking.accepted to ${phone}`, accepted),
    "tenant-sms-booking-accepted",
  );

  await tenant.reload();
  await shot(tenant, "tenant-payment-due");
  await tenant.setViewportSize({ width: 1366, height: 768 });
  await shot(tenant, "tenant-payment-due");
});

test("guest visit request: owner told at once", async ({ browser }) => {
  const guest = await person(browser, 390, 844);
  await openListing(guest);
  await guest
    .getByRole("link", { name: en("scheduleVisit") })
    .first()
    .click();
  await guest.getByRole("button", { name: en("guest.continue") }).click();
  await guest
    .getByRole("group", { name: en("visit.hours") })
    .getByRole("button")
    .first()
    .click();
  const phone = randomPhone();
  await guest.getByLabel(en("signup.name")).fill("Lakshmi QA");
  await guest.getByLabel(en("login.phone")).fill(phone.replace(/^\+91/, ""));
  await guest.getByLabel(en("guest.emailRequired")).fill(`qa${Date.now()}@example.com`);
  await guest.getByLabel(en("login.acceptTerms")).check();
  const since = new Date();
  await guest.getByRole("button", { name: en("login.sendOtp") }).click();
  const code = await otpFromMailpit(phone, since);
  const requested = new Date();
  await guest.getByLabel(en("login.code")).fill(code); // the sixth digit sends the request
  await guest.waitForURL(/\/bookings\?sent=1/);
  await guest.waitForLoadState("networkidle");
  await shot(guest, "guest-visit-sent");
  await showInbox(
    browser,
    await devInboxId(`visit.requested to ${OWNER}`, requested),
    "owner-sms-visit-requested",
  );
});
