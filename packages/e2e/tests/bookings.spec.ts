import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { SEED_OWNER_PHONE, WEB_URL, clearRateLimits, randomPhone } from "../stack";
import {
  en,
  logIn,
  openOwnerPage,
  useEnglish,
  screenshot,
  acceptRequestToBook,
  confirmWomenOnly,
} from "./helpers";

const PG = "Sri Sai Ladies Hostel";

// Phase 4: Schedule visit, Request to book, the owner's inbox and the tenant's Bookings & visits.
// Uses the seeded "Sri Sai Ladies Hostel" (owner +91 90000 10001).

const shot = (page: Page, name: string) => screenshot(page, "phase-4", name, { fullPage: true });

const opened: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

async function personPage(
  browser: Browser,
  phone: string,
  viewport = { width: 1280, height: 900 },
  name?: string,
) {
  const context = await browser.newContext({ viewport });
  opened.push(context);
  await useEnglish(context);
  const page = await context.newPage();
  // Every login: the suite sends more codes than the per-IP hourly limit allows (local and CI only).
  clearRateLimits();
  await logIn(page, WEB_URL, phone, { name });
  await expect(page).not.toHaveURL(/\/login/);
  return page;
}

async function openListing(page: Page) {
  await page.goto(`${WEB_URL}/search?city=hyderabad&q=sri%20sai%20ladies`);
  await page.locator("main article h2 a", { hasText: "Sri Sai Ladies Hostel" }).first().click();
  await expect(page).toHaveURL(/\/listing\//);
  await page.waitForLoadState("networkidle");
}

test("request to book: owner holds a bed, tenant sees the hold and address, owner marks paid", async ({
  browser,
}) => {
  const name = `Kavya${Date.now() % 100000} E2E`;
  const tenant = await personPage(browser, randomPhone(), undefined, name); // the name is on the account
  await openListing(tenant);
  await expect(tenant.getByText(/You pay nothing now/).first()).toBeVisible();
  await tenant.getByRole("link", { name: en("requestToBook") }).click();
  await expect(tenant).toHaveURL(/\/request\?type=book/);
  await expect(tenant.getByRole("tab", { name: en("requestToBook") })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  await tenant.getByLabel(en("book.occupation")).fill("Designer");
  await confirmWomenOnly(tenant);
  // Consent is required: without it the request is not sent.
  await tenant
    .locator("form")
    .getByRole("button", { name: en("requestToBook") })
    .click();
  await expect(tenant.locator("main").getByRole("alert")).toHaveText(en("book.consentNeeded"));
  await shot(tenant, "request-to-book");
  await tenant.getByLabel(en("book.consent")).check();
  await tenant
    .locator("form")
    .getByRole("button", { name: en("requestToBook") })
    .click();
  await expect(tenant).toHaveURL(/\/bookings\?sent=1&ref=BK-/);
  // The summary: room, rent, move-in, booking amount (only after the owner accepts), reply time, next steps.
  const summary = tenant.getByRole("status").filter({ hasText: en("guest.sentTitle") });
  await expect(summary.getByText(en("sent.room"), { exact: true })).toBeVisible();
  await expect(summary).toContainText(en("perBedMonth"));
  await expect(summary.getByText(/The owner usually replies within \d+ hours/)).toBeVisible();
  await expect(summary.getByText(en("sent.next"))).toBeVisible();
  const detail = tenant.getByRole("region", { name: "Sri Sai Ladies Hostel" });
  await expect(detail.getByText(en("step.sent"))).toBeVisible();
  await expect(detail.getByText(en("contact.title"))).toHaveCount(0); // no address yet

  // Owner: inbox shows the first name and occupation, not the phone; holds the first bed.
  const owner = await personPage(browser, SEED_OWNER_PHONE);
  await openOwnerPage(owner, "/owner/requests", PG);
  const first = name.split(" ")[0] ?? name;
  const card = owner
    .locator("article", { hasText: `${first} · ${en("request.kind.booking")}` })
    .filter({ hasText: "Designer" });
  await expect(card).toBeVisible();
  await expect(card.getByText(en("owner.phoneAfter"))).toBeVisible();
  await shot(owner, "owner-inbox");
  await acceptRequestToBook(card);
  await expect(card.getByText(en("booking.accepted"))).toBeVisible();
  await expect(card.getByText(/Phone: \+91/)).toBeVisible();

  // Tenant: payment due with countdown, address revealed.
  await tenant.reload({ waitUntil: "networkidle" });
  await expect(detail.getByText(/Bed held for you · \d+ h \d+ m left/)).toBeVisible();
  await expect(detail.getByText(en("contact.title"))).toBeVisible();
  await expect(detail.getByRole("link", { name: en("contact.directions") })).toBeVisible();
  await shot(tenant, "bookings-payment-due");

  // Owner records the booking amount received.
  await card.getByLabel(en("owner.paidRef")).fill("UPI 4471");
  await card.getByRole("button", { name: en("owner.markPaid") }).click();
  await expect(card.getByText(en("booking.confirmed"))).toBeVisible();
  await tenant.reload({ waitUntil: "networkidle" });
  await expect(detail.getByText(en("step.paid"))).toBeVisible();
});

test("schedule visit: owner confirms, tenant gets the address; tenant can cancel with a reason", async ({
  browser,
}) => {
  const tenant = await personPage(browser, randomPhone(), undefined, "E2E Visitor");
  await openListing(tenant);
  await tenant
    .getByRole("link", { name: en("scheduleVisit") })
    .first()
    .click();
  await expect(tenant).toHaveURL(/\/request\?type=visit/);
  const times = tenant.getByRole("group", { name: en("visit.hours") }).getByRole("button");
  await times.first().click();
  await tenant.getByLabel(en("visit.note")).fill("Coming with my father");
  await shot(tenant, "schedule-visit");
  await confirmWomenOnly(tenant);
  await tenant.getByRole("button", { name: /^Schedule visit · / }).click();
  await expect(tenant).toHaveURL(/\/bookings\?sent=1/);

  const owner = await personPage(browser, SEED_OWNER_PHONE);
  await openOwnerPage(owner, "/owner/requests", PG);
  const card = owner.locator("article", { hasText: "Coming with my father" }).first();
  await card.getByRole("button", { name: en("owner.confirmVisit") }).click();
  await expect(card.getByText(en("visit.confirmed"))).toBeVisible();

  await tenant.reload({ waitUntil: "networkidle" });
  const detail = tenant.getByRole("region", { name: "Sri Sai Ladies Hostel" });
  await expect(detail.getByText(en("contact.title"))).toBeVisible();

  await detail.getByRole("button", { name: en("request.cancel") }).click();
  const dialog = tenant.getByRole("dialog", { name: en("request.cancelWhy") });
  await dialog.getByLabel(en("cancel.plans_changed")).check();
  await dialog.getByRole("button", { name: en("request.cancel") }).click();
  await expect(detail.getByText(`Cancelled · ${en("cancel.plans_changed")}`)).toBeVisible();
});

test.describe("phone (360px)", () => {
  test("request page and owner inbox fit the screen", async ({ browser }) => {
    const viewport = { width: 360, height: 780 };
    const tenant = await personPage(browser, randomPhone(), viewport);
    await openListing(tenant);
    await tenant
      .getByRole("link", { name: en("scheduleVisit") })
      .first()
      .click();
    await expect(tenant.getByRole("tab", { name: en("scheduleVisit") })).toBeVisible();
    expect(
      await tenant.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(0);
    await shot(tenant, "schedule-visit-phone");

    const owner = await personPage(browser, SEED_OWNER_PHONE, viewport);
    await openOwnerPage(owner, "/owner/requests", PG);
    await expect(owner.getByRole("heading", { level: 1 })).toHaveText(en("owner.requestsTitle"));
    expect(
      await owner.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(0);
    await shot(owner, "owner-inbox-phone");
  });
});
