import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { generate } from "otplib";
import {
  ADMIN_URL,
  SEED_OWNER_PHONE,
  WEB_URL,
  clearRateLimits,
  compose,
  randomPhone,
} from "../stack";
import {
  en,
  expectNoRawIds,
  loginWithOtp,
  openOwnerPage,
  useEnglish,
  acceptRequestToBook,
} from "./helpers";

// Readable references (SaaradhiGo lessons, item 3): people see BK-/PY-/RF- references, and no screen they
// open on the way shows a UUID or a hex id. Tenant requests to book and pays online; the owner accepts, then
// cancels (automatic refund); support finds the booking and the payment by the references people quote.

const PG = "Sri Sai Ladies Hostel";
const BK = /BK-[2-9A-HJ-NP-Z]{6}/;
const PY = /PY-[2-9A-HJ-NP-Z]{6}/;
const RF = /RF-[2-9A-HJ-NP-Z]{6}/;

const opened: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

async function newPage(browser: Browser, viewport = { width: 1280, height: 900 }): Promise<Page> {
  const context = await browser.newContext({ viewport });
  opened.push(context);
  await useEnglish(context);
  return context.newPage();
}

async function personPage(browser: Browser, phone: string, name?: string): Promise<Page> {
  const page = await newPage(browser);
  if (phone === SEED_OWNER_PHONE) clearRateLimits();
  await loginWithOtp(page, WEB_URL, phone, { name });
  await expect(page).not.toHaveURL(/\/login/);
  return page;
}

async function platformAdmin(browser: Browser): Promise<Page> {
  const phone = randomPhone();
  compose(
    "api",
    "python",
    "-m",
    "scripts.bootstrap",
    "--admin",
    "--owner",
    "E2E Refs Admin",
    "--phone",
    phone,
    "--language",
    "en",
  );
  const page = await newPage(browser);
  await loginWithOtp(page, ADMIN_URL, phone);
  await page.getByRole("button", { name: en("mfa.start") }).click();
  const secret = (await page.locator("code").first().innerText()).replace(/\s/g, "");
  await page.getByLabel(en("login.code")).fill(await generate({ secret }));
  await page.getByRole("button", { name: en("mfa.continue") }).click();
  await expect(page).toHaveURL(`${ADMIN_URL}/dashboard`);
  return page;
}

test("people see readable references, never raw ids, from request to refund", async ({
  browser,
}) => {
  const name = `Kavya${Date.now() % 100000} E2E`;
  const tenant = await personPage(browser, randomPhone(), name);
  await tenant.goto(`${WEB_URL}/search?city=hyderabad&q=sri%20sai%20ladies`);
  await tenant.locator("main article h2 a", { hasText: PG }).first().click();
  await tenant
    .getByRole("link", { name: en("requestToBook") })
    .first()
    .click();
  await tenant.getByLabel(en("book.occupation")).fill("Designer");
  await tenant.getByLabel(en("book.consent")).check();
  await tenant
    .locator("form")
    .getByRole("button", { name: en("requestToBook") })
    .click();
  await expect(tenant).toHaveURL(/\/bookings\?sent=1/);
  const detail = tenant.getByRole("region", { name: PG }).first();
  const bookingRef = (await detail.innerText()).match(BK)?.[0];
  expect(bookingRef, "booking reference on Bookings & visits").toBeTruthy();
  await expectNoRawIds(tenant, "tenant bookings");

  // The owner sees the same reference on the request.
  const owner = await personPage(browser, SEED_OWNER_PHONE);
  await openOwnerPage(owner, "/owner/requests", PG);
  const card = owner.locator("article", { hasText: bookingRef! });
  await expect(card).toContainText(`${name.split(" ")[0]} · ${en("request.kind.booking")}`);
  await expectNoRawIds(owner, "owner requests");
  await acceptRequestToBook(card);
  await expect(card.getByText(en("booking.accepted"))).toBeVisible();

  // Pay online: the payment page shows PY-, never the ng_ reference in its address.
  await tenant.goto(`${WEB_URL}/bookings?ref=${bookingRef}`, { waitUntil: "networkidle" });
  // The owner takes Pay by UPI too (UPI PR 4), so Pay opens the choice first.
  await detail.getByTestId("pay-booking").click();
  await tenant.getByRole("button", { name: en("upay.online") }).click();
  await expect(tenant).toHaveURL(/\/pay\/simulated\/ng_[0-9a-f]{24}$/);
  await expectNoRawIds(tenant, "simulated gateway");
  await tenant.getByRole("button", { name: en("sim.pay") }).click();
  await expect(tenant).toHaveURL(/\/payment\/ng_[0-9a-f]{24}$/);
  await expect(tenant.getByRole("status")).toContainText(PY);
  const paymentRef = (await tenant.getByRole("status").innerText()).match(PY)![0];
  await expectNoRawIds(tenant, "payment confirmed");

  // The owner cancels: the refund (RF-) shows on the tenant's booking next to the payment (PY-).
  await owner.reload({ waitUntil: "networkidle" });
  await card.getByLabel(en("decline.reasonLabel")).fill("Rooms closed for repairs");
  await card.getByRole("button", { name: en("owner.cancelBooking") }).click();
  await expect(card.getByRole("button", { name: en("owner.cancelBooking") })).toHaveCount(0);
  await tenant.goto(`${WEB_URL}/bookings?ref=${bookingRef}`, { waitUntil: "networkidle" });
  await expect(detail).toContainText(paymentRef);
  await expect(detail).toContainText(RF);
  await expectNoRawIds(tenant, "tenant booking refunded");

  // Support finds both by the references people quote; admin screens show no ids either.
  const admin = await platformAdmin(browser);
  await admin.goto(`${ADMIN_URL}/bookings?id=${bookingRef}`, { waitUntil: "networkidle" });
  await expect(admin.locator("main li", { hasText: bookingRef! })).toHaveCount(1);
  await expectNoRawIds(admin, "admin bookings");
  await admin.goto(`${ADMIN_URL}/finance?reference=${paymentRef}`, { waitUntil: "networkidle" });
  await expect(admin.locator("main li", { hasText: paymentRef }).first()).toContainText(RF);
  await expectNoRawIds(admin, "admin finance");
  await admin.goto(`${ADMIN_URL}/audit`, { waitUntil: "networkidle" });
  await expectNoRawIds(admin, "admin audit");
});
