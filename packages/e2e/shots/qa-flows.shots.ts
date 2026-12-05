import { test, type Browser, type Page } from "@playwright/test";
import { WEB_URL, otpFromMailpit, randomPhone } from "../stack";
import { en, loginWithOtp, openOwnerPage, useEnglish } from "../tests/helpers";

// Visual QA: the real flows as a person clicks them, on a phone (390×844), a screenshot after every step
// into docs/qa/<QA_DATE>/flow-<n>-<step>.png. Not a test: nothing here asserts what a screen should say;
// someone looks at every screenshot. Console errors and failed requests are printed for the report.
//   $env:QA_DATE = "2026-12-05"; pnpm --filter @nivasgo/e2e shots qa-flows.shots.ts

const date = process.env.QA_DATE ?? new Date().toISOString().slice(0, 10);
const outDir = new URL(`../../../docs/qa/${date}/`, import.meta.url);
// QA_PREFIX=local-after → local-after-flow-NN-*.png (the first run kept the bare flow-NN-*.png names).
const prefix = process.env.QA_PREFIX ? `${process.env.QA_PREFIX}-` : "";
const PG = "Sri Sai Ladies Hostel";
const OWNER = "+919000010001";
let n = 0;

async function step(page: Page, name: string): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(300);
  n += 1;
  const file = new URL(`${prefix}flow-${String(n).padStart(2, "0")}-${name}.png`, outDir);
  await page.screenshot({ path: file.pathname.replace(/^\/([A-Z]:)/, "$1"), fullPage: true });
  console.log(`step ${n} ${name}: ${page.url().replace(WEB_URL, "")}`);
}

async function person(browser: Browser, width = 390, height = 844): Promise<Page> {
  const phone = width < 600;
  const context = await browser.newContext({
    viewport: { width, height },
    isMobile: phone,
    hasTouch: phone,
  });
  await useEnglish(context);
  const page = await context.newPage();
  page.on("console", (m) => {
    if (m.type() === "error")
      console.log(`console error on ${page.url()}: ${m.text().slice(0, 200)}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 400 && !r.url().includes("/_next/"))
      console.log(`HTTP ${r.status()} ${r.url()}`);
  });
  return page;
}

async function openListing(page: Page): Promise<void> {
  await page.goto(`${WEB_URL}/search?city=hyderabad&q=sri%20sai%20ladies`);
  await page.locator("main article h2 a", { hasText: PG }).first().click();
  await page.waitForURL(/\/listing\//);
}

test.describe.configure({ mode: "serial" });

test("flow 1: a guest schedules a visit", async ({ browser }) => {
  const guest = await person(browser);
  await openListing(guest);
  await step(guest, "guest-listing");
  await guest
    .getByRole("link", { name: en("scheduleVisit") })
    .first()
    .click();
  await step(guest, "guest-schedule-visit-choice");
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
  await step(guest, "guest-visit-details");
  const since = new Date();
  await guest.getByRole("button", { name: en("login.sendOtp") }).click();
  const code = await otpFromMailpit(phone, since);
  await step(guest, "guest-visit-code");
  await guest.getByLabel(en("login.code")).fill(code); // the sixth digit sends the request
  await guest.waitForURL(/\/bookings\?sent=1/);
  await step(guest, "guest-visit-sent");
  await guest.context().close();
});

test("flow 2-5: tenant signs up and requests to book; owner accepts; tenant pays; owner records rent", async ({
  browser,
}) => {
  const tenant = await person(browser);
  const phone = randomPhone();
  await tenant.goto(`${WEB_URL}/signup`);
  await step(tenant, "tenant-signup");
  await loginWithOtp(tenant, WEB_URL, phone, { name: "Priya QA" });
  await tenant.waitForURL((u) => !u.pathname.endsWith("/login"));
  await step(tenant, "tenant-after-signup");
  await openListing(tenant);
  await tenant
    .getByRole("link", { name: en("requestToBook") })
    .first()
    .click();
  await step(tenant, "tenant-request-to-book");
  await tenant.getByLabel(en("book.occupation")).fill("Software engineer");
  await tenant.getByLabel(en("book.consent")).check();
  await tenant
    .locator("form")
    .getByRole("button", { name: en("requestToBook") })
    .click();
  await tenant.waitForURL(/\/bookings/);
  await step(tenant, "tenant-request-sent");

  const owner = await person(browser, 1366, 768);
  await loginWithOtp(owner, WEB_URL, OWNER);
  await owner.waitForURL((u) => !u.pathname.endsWith("/login"));
  await openOwnerPage(owner, "/owner/requests", PG);
  await step(owner, "owner-requests");
  const card = owner.locator("article", { hasText: "Software engineer" }).first();
  await card.getByRole("button", { name: /Accept & hold/ }).click();
  await card.getByText(en("booking.accepted")).waitFor();
  await step(owner, "owner-accepted");

  await tenant.reload();
  await step(tenant, "tenant-payment-due");
  await tenant
    .getByRole("button", { name: /^Pay ₹[\d,]+ booking amount$/ })
    .first()
    .click();
  await tenant.waitForURL(/\/pay\/simulated\//);
  await step(tenant, "tenant-simulated-gateway");
  await tenant.getByRole("button", { name: en("sim.pay") }).click();
  await tenant.waitForURL(/\/payment\//);
  await step(tenant, "tenant-paid");
  await tenant.goto(`${WEB_URL}/bookings`);
  await step(tenant, "tenant-bookings-confirmed");

  await openOwnerPage(owner, "/owner/payments", PG);
  await step(owner, "owner-payments");
  const record = owner.locator("form", {
    has: owner.getByRole("button", { name: en("oc.pay.recordButton") }),
  });
  await record.getByLabel(en("oc.mo.amount")).fill("8500");
  await record.getByLabel(en("oc.mi.ref")).fill(`UPI QA${Date.now() % 1000000}`);
  await step(owner, "owner-record-payment-filled");
  await record.getByRole("button", { name: en("oc.pay.recordButton") }).click();
  await owner.getByText(en("oc.pay.recorded")).waitFor();
  await step(owner, "owner-payment-recorded");
  // The same screens at phone size, as an owner on the move would see them.
  await owner.setViewportSize({ width: 390, height: 844 });
  await step(owner, "owner-payments-phone");
  await openOwnerPage(owner, "/owner/requests", PG);
  await step(owner, "owner-requests-phone");
});
