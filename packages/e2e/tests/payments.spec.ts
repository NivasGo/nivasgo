import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import {
  SEED_OWNER_PHONE,
  WEB_URL,
  clearRateLimits,
  messageFromMailpit,
  randomPhone,
} from "../stack";
import {
  en,
  expectNoRawIds,
  logIn,
  openOwnerPage,
  useEnglish,
  screenshot,
  acceptRequestToBook,
  confirmWomenOnly,
} from "./helpers";

// Phase 6: online payments through the simulated gateway (the same webhook path as Razorpay/Cashfree).
// Uses the seeded "Sri Sai Ladies Hostel" (owner +91 90000 10001).

const PG = "Sri Sai Ladies Hostel";
const shot = (page: Page, name: string) => screenshot(page, "phase-6", name, { fullPage: true });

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

async function personPage(
  browser: Browser,
  phone: string,
  viewport?: { width: number; height: number },
  name?: string,
) {
  const page = await newPage(browser, viewport);
  if (phone === SEED_OWNER_PHONE) clearRateLimits();
  await logIn(page, WEB_URL, phone, { name });
  await expect(page).not.toHaveURL(/\/login/);
  return page;
}

test("booking amount: the tenant pays online and the booking is confirmed by the gateway webhook", async ({
  browser,
}) => {
  const name = `Meera${Date.now() % 100000} E2E`;
  const tenant = await personPage(browser, randomPhone(), { width: 390, height: 844 }, name);
  await tenant.goto(`${WEB_URL}/search?city=hyderabad&q=sri%20sai%20ladies`);
  await tenant.locator("main article h2 a", { hasText: PG }).first().click();
  await tenant
    .getByRole("link", { name: en("requestToBook") })
    .first()
    .click();
  await tenant.getByLabel(en("book.occupation")).fill("Analyst");
  await tenant.getByLabel(en("book.consent")).check();
  await confirmWomenOnly(tenant);
  await tenant
    .locator("form")
    .getByRole("button", { name: en("requestToBook") })
    .click();
  await expect(tenant).toHaveURL(/\/bookings\?sent=1/);

  const owner = await personPage(browser, SEED_OWNER_PHONE);
  await openOwnerPage(owner, "/owner/requests", PG);
  const card = owner
    .locator("article", { hasText: `${name.split(" ")[0]} · ${en("request.kind.booking")}` })
    .filter({ hasText: "Analyst" });
  await acceptRequestToBook(card);
  await expect(card.getByText(en("booking.accepted"))).toBeVisible();

  await tenant.reload({ waitUntil: "networkidle" });
  const detail = tenant.getByRole("region", { name: PG }).first();
  // Sri Sai Hostels takes both ways (seed): Pay opens the choice, and Pay online goes to the gateway.
  const pay = detail.getByTestId("pay-booking");
  await expect(pay).toBeVisible();
  await shot(tenant, "booking-pay-phone");
  await pay.click();
  await tenant.getByRole("button", { name: en("upay.online") }).click();

  // Simulated gateway page -> Pay -> back on NivasGo, confirmed by the signed webhook.
  await expect(tenant).toHaveURL(/\/pay\/simulated\/ng_[0-9a-f]{24}$/);
  await expect(tenant.getByText(en("sim.note"))).toBeVisible();
  await shot(tenant, "simulated-gateway-phone");
  await tenant.getByRole("button", { name: en("sim.pay") }).click();
  await expect(tenant).toHaveURL(/\/payment\/ng_[0-9a-f]{24}$/);
  await expect(tenant.getByRole("status")).toContainText(en("payment.paidBooking"));
  await shot(tenant, "payment-confirmed-phone");

  await tenant.goto(`${WEB_URL}/bookings`, { waitUntil: "networkidle" });
  await expect(detail.getByText(/Booking amount ₹[\d,]+ paid online\./)).toBeVisible();
  await expect(detail.getByText(en("step.paid"))).toBeVisible();
  await owner.reload({ waitUntil: "networkidle" });
  await expect(card.getByText(en("booking.confirmed"))).toBeVisible();

  // The owner cancels the paid booking: the booking amount is refunded automatically (and the
  // bed is free again for the next run).
  await card.getByLabel(en("decline.reasonLabel")).fill("Rooms closed for repairs");
  await card.getByRole("button", { name: en("owner.cancelBooking") }).click();
  await expect(card.getByRole("button", { name: en("owner.cancelBooking") })).toHaveCount(0);
  await tenant.reload({ waitUntil: "networkidle" });
  await expect(detail.getByText(/₹[\d,]+ refunded to the account you paid from\./)).toBeVisible();
  await shot(tenant, "booking-refunded-phone");
});

test("the tenant cancels a paid booking: a reason they pick, then the amount and the refund before it goes", async ({
  browser,
}) => {
  const name = `Kavya${Date.now() % 100000} E2E`;
  const tenant = await personPage(browser, randomPhone(), { width: 390, height: 844 }, name);
  await tenant.goto(`${WEB_URL}/search?city=hyderabad&q=sri%20sai%20ladies`);
  await tenant.locator("main article h2 a", { hasText: PG }).first().click();
  await tenant
    .getByRole("link", { name: en("requestToBook") })
    .first()
    .click();
  await tenant.getByLabel(en("book.consent")).check();
  await confirmWomenOnly(tenant);
  await tenant
    .locator("form")
    .getByRole("button", { name: en("requestToBook") })
    .click();
  await expect(tenant).toHaveURL(/\/bookings\?sent=1/);
  const owner = await personPage(browser, SEED_OWNER_PHONE);
  await openOwnerPage(owner, "/owner/requests", PG);
  const card = owner.locator("article", {
    hasText: `${name.split(" ")[0]} · ${en("request.kind.booking")}`,
  });
  await acceptRequestToBook(card);
  await expect(card.getByText(en("booking.accepted"))).toBeVisible();

  await tenant.reload({ waitUntil: "networkidle" });
  await tenant.getByTestId("pay-booking").click();
  await tenant.getByRole("button", { name: en("upay.online") }).click();
  await tenant.getByRole("button", { name: en("sim.pay") }).click();
  await expect(tenant.getByRole("status")).toContainText(en("payment.paidBooking"));
  await tenant.goto(`${WEB_URL}/bookings`, { waitUntil: "networkidle" });
  const detail = tenant.getByRole("region", { name: PG }).first();
  const paid = await detail.getByText(/Booking amount ₹[\d,]+ paid online\./).textContent();
  const amount = paid!.match(/₹[\d,]+/)![0];

  await detail.getByRole("button", { name: en("request.cancelBooking") }).click();
  const dialog = tenant.getByTestId("cancel-dialog");
  // No reason is picked for the tenant: Continue waits for one; own words need a few letters.
  await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
  const go = dialog.getByRole("button", { name: en("cancel.continue") });
  await expect(go).toBeDisabled();
  await dialog.getByLabel(en("cancel.other")).check();
  await dialog.getByLabel(en("cancel.otherLabel")).fill("ok");
  await expect(go).toBeDisabled();
  await dialog.getByLabel(en("cancel.too_far")).check();
  await go.click();
  // The confirm step: the amount, where it goes, the bed released, the reason.
  const confirm = dialog.getByTestId("cancel-confirm");
  await expect(confirm).toContainText(en("cancel.paid", { amount, property: PG }));
  await expect(dialog.getByTestId("cancel-money")).toHaveText(
    en("cancel.money.refund_online", { amount }),
  );
  await expect(confirm).toContainText(en("cancel.reasonLine", { reason: en("cancel.too_far") }));
  await shot(tenant, "cancel-paid-confirm-phone");
  // Back keeps the choice; Keep booking leaves everything as it was.
  await dialog.getByRole("button", { name: en("cancel.back") }).click();
  await expect(dialog.getByLabel(en("cancel.too_far"))).toBeChecked();
  await go.click();
  await dialog.getByRole("button", { name: en("request.cancelBooking") }).click();
  await expect(detail.getByText(`Cancelled · ${en("cancel.too_far")}`)).toBeVisible();
  await expect(detail.getByText(/₹[\d,]+ refunded to the account you paid from\./)).toBeVisible();
  await expectNoRawIds(tenant, "cancelled paid booking");
});

test("a failed payment takes nothing and can be tried again", async ({ browser }) => {
  const name = `Nisha${Date.now() % 100000} E2E`;
  const tenant = await personPage(browser, randomPhone(), undefined, name);
  await tenant.goto(`${WEB_URL}/search?city=hyderabad&q=sri%20sai%20ladies`);
  await tenant.locator("main article h2 a", { hasText: PG }).first().click();
  await tenant
    .getByRole("link", { name: en("requestToBook") })
    .first()
    .click();
  await tenant.getByLabel(en("book.consent")).check();
  await confirmWomenOnly(tenant);
  await tenant
    .locator("form")
    .getByRole("button", { name: en("requestToBook") })
    .click();
  await expect(tenant).toHaveURL(/\/bookings\?sent=1/);
  const owner = await personPage(browser, SEED_OWNER_PHONE);
  await openOwnerPage(owner, "/owner/requests", PG);
  const card = owner.locator("article", {
    hasText: `${name.split(" ")[0]} · ${en("request.kind.booking")}`,
  });
  await acceptRequestToBook(card);
  await expect(card.getByText(en("booking.accepted"))).toBeVisible();

  await tenant.reload({ waitUntil: "networkidle" });
  await tenant.getByTestId("pay-booking").click();
  await tenant.getByRole("button", { name: en("upay.online") }).click();
  await tenant.getByRole("button", { name: en("sim.fail") }).click();
  await expect(tenant.locator("main").getByRole("alert")).toContainText(en("payment.failed"));
  await expect(tenant.locator("main").getByRole("alert")).toContainText(en("payment.noMoneyTaken"));
  await tenant.getByRole("link", { name: en("payment.tryAgain") }).click();
  await expect(tenant.getByTestId("pay-booking")).toBeVisible();

  // Clean up: the tenant cancels (an accepted booking says "Cancel booking"), which releases the held bed.
  // Nothing was paid, so the reason is the only step.
  await tenant
    .getByRole("button", { name: en("request.cancelBooking") })
    .first()
    .click();
  const dialog = tenant.getByRole("dialog");
  await dialog.getByLabel(en("cancel.found_other")).check();
  await dialog.getByRole("button", { name: en("request.cancelBooking") }).click();
  await expect(tenant.getByTestId("pay-booking")).toHaveCount(0);
});

test("rent: the owner sends a pay link, the resident pays without logging in, receipt and owner view", async ({
  browser,
}) => {
  const owner = await personPage(browser, SEED_OWNER_PHONE);
  await openOwnerPage(owner, "/owner/payments", PG);
  await expect(owner.getByText(`✓ ${en("oc.pay.onlineOn")}`)).toBeVisible();

  // Make sure someone owes rent this month (safe to repeat), then send them a link.
  const billRun = owner.getByRole("button", { name: en("oc.pay.billRun") });
  await billRun.click();
  // The month comes from the API: "December rent added for 5 residents" or, once done, "... already added".
  await expect(owner.getByRole("status")).toHaveText(
    / rent (added for \d+ residents?|already added)\./,
  );
  await billRun.click();
  await expect(owner.getByRole("status")).toHaveText(/ rent already added\./);
  await owner.reload({ waitUntil: "networkidle" });
  // Record a payment: only residents who owe, and the amount starts at what the first one owes.
  const form = owner.locator("form", {
    has: owner.getByRole("button", { name: en("oc.pay.recordButton") }),
  });
  await form.getByRole("combobox").first().click();
  const options = await owner.getByRole("option").allInnerTexts();
  await owner.keyboard.press("Escape");
  expect(options.length).toBeGreaterThan(0);
  for (const o of options) expect(o).toMatch(/Owes ₹[\d,]+$/);
  const owed = /Owes ₹([\d,]+)$/.exec(options[0] ?? "")?.[1]?.replace(/,/g, "");
  await expect(form.getByLabel(en("oc.mo.amount"))).toHaveValue(owed ?? "");
  await owner.reload({ waitUntil: "networkidle" });
  const since = new Date();
  await owner
    .getByRole("button", { name: en("oc.pay.sendLink") })
    .first()
    .click();
  await expect(owner.getByText(/Pay link sent to .+ by SMS\/WhatsApp\./)).toBeVisible();
  await shot(owner, "owner-payments");

  const text = await messageFromMailpit("rent.payment_link to", since);
  const url = /https?:\/\/\S+\/pay\/[A-Za-z0-9_-]{16,64}/.exec(text)?.[0];
  expect(url, "pay link in the message").toBeTruthy();
  const path = new URL(url!).pathname;

  // The resident opens the link on a phone, with no NivasGo account.
  const resident = await newPage(browser, { width: 360, height: 780 });
  await resident.goto(`${WEB_URL}${path}`);
  await expect(resident.getByRole("heading", { level: 1, name: en("pay.title") })).toBeVisible();
  await expect(resident.getByText(PG)).toBeVisible();
  await shot(resident, "pay-link-phone");
  await resident.getByRole("button", { name: en("upay.online") }).click();
  await resident.getByRole("button", { name: en("sim.pay") }).click();
  await expect(resident.getByRole("status")).toContainText(en("payment.paidRent"));

  await resident.goto(`${WEB_URL}${path}`);
  await expect(resident.getByRole("status")).toContainText(
    /Paid\. Receipt RCT\/\d{2}-\d{2}\/\d{6}\./,
  );
  const [download] = await Promise.all([
    resident.waitForEvent("download"),
    resident.getByRole("link", { name: en("pay.receipt") }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^RCT-\d{2}-\d{2}-\d{6}\.pdf$/);
  // A paid link cannot be paid again.
  await expect(resident.getByRole("button", { name: /^Pay ₹/ })).toHaveCount(0);

  await owner.reload({ waitUntil: "networkidle" });
  const recent = owner.locator("li", { hasText: en("oc.pay.viaOnline") }).first();
  await expect(recent).toBeVisible();
  await expect(recent.getByRole("link", { name: /^Receipt RCT\// })).toBeVisible();
  await expect(recent).toContainText(/PY-[2-9A-HJ-NP-Z]{6}/); // the online payment's readable reference
  await expectNoRawIds(owner, "owner payments");
  await expectNoRawIds(resident, "paid pay link");
});
