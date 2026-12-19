import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { SEED_OWNER_PHONE, WEB_URL, clearRateLimits, compose, randomPhone } from "../stack";
import { en, expectNoRawIds, logIn, useEnglish, confirmWomenOnly } from "./helpers";

// Accept / Decline in the owner's WhatsApp or email never act (Srini, 2026-12-08; ADR 0017): they open the console
// at that request. On a 390 phone, logged out: Accept → owner login → back at the request with the Accept sheet
// open, and the booking stays "requested" until "Accept & hold". Decline → the decline reasons, nothing declined
// until the owner picks a reason and confirms. Uses the seeded "Sri Sai Ladies Hostel" (owner +91 90000 10001).

const PG = "Sri Sai Ladies Hostel";
const PHONE = { width: 390, height: 844 };

const sql = (q: string) =>
  compose("db", "psql", "-U", "postgres", "-d", "nivasgo", "-qtAc", q).trim();

const checkRef = (ref: string) => {
  if (!/^BK-[A-Z0-9]+$/.test(ref)) throw new Error(`not a booking reference: ${ref}`);
  return ref;
};

/** The booking's status and its active holds. */
function booking(ref: string): { status: string; holds: number } {
  const [status = "", holds = "0"] = sql(
    `SELECT b.status, (SELECT count(*) FROM bed_holds h WHERE h.booking_id = b.id AND h.released_at IS NULL)
     FROM bookings b WHERE b.ref = '${checkRef(ref)}'`,
  ).split("|");
  return { status, holds: Number(holds) };
}

/**
 * The link behind a button of the owner's booking.requested message: the console at that request
 * (apps/api/app/notifications/quick_reply.py console_link), from the booking id in the message's signed payload.
 */
function messageLink(ref: string, action: "accept" | "decline"): string {
  const payload = sql(
    `SELECT o.variables->>'_${action}' FROM notifications_outbox o JOIN bookings b
       ON o.variables->>'_${action}' LIKE 'bk:' || b.id || ':%'
     WHERE o.event_key = 'booking.requested' AND b.ref = '${checkRef(ref)}' LIMIT 1`,
  );
  const id = /^bk:([0-9a-f-]{36}):(accept|decline):[0-9a-f]{16}$/.exec(payload)?.[1];
  if (!id) throw new Error(`no ${action} button in the owner's message for ${ref}`);
  return `${WEB_URL}/owner/requests?booking=${id}&reply=${action}`;
}

const opened: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

async function phonePage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true });
  opened.push(context);
  await useEnglish(context);
  return context.newPage();
}

/** A new tenant sends a request to book at the PG; returns its BK- reference. */
async function requestToBook(browser: Browser): Promise<string> {
  const tenant = await phonePage(browser);
  clearRateLimits();
  await logIn(tenant, WEB_URL, randomPhone(), { name: `Qr${Date.now() % 100000} E2E` });
  await expect(tenant).not.toHaveURL(/\/login/);
  await tenant.goto(`${WEB_URL}/search?city=hyderabad&q=sri%20sai%20ladies`);
  await tenant.locator("main article h2 a", { hasText: PG }).first().click();
  await expect(tenant).toHaveURL(/\/listing\//);
  await tenant.waitForLoadState("networkidle");
  await tenant
    .getByRole("link", { name: en("requestToBook") })
    .first()
    .click();
  await expect(tenant).toHaveURL(/\/request\?type=book/);
  await tenant.getByLabel(en("book.occupation")).fill("Student");
  await tenant.getByLabel(en("book.consent")).check();
  await confirmWomenOnly(tenant);
  await tenant
    .locator("form")
    .getByRole("button", { name: en("requestToBook") })
    .click();
  await expect(tenant).toHaveURL(/\/bookings\?sent=1&ref=BK-/);
  return new URL(tenant.url()).searchParams.get("ref") ?? "";
}

test("390: Accept in the message → login → the request with the sheet open; Decline → the reasons", async ({
  browser,
}) => {
  const ref = await requestToBook(browser);
  expect(booking(ref)).toEqual({ status: "requested", holds: 0 });

  // Logged out, the owner taps Accept: the owner login, then back at that request with the Accept sheet open.
  const owner = await phonePage(browser);
  await owner.goto(messageLink(ref, "accept"));
  await expect(owner).toHaveURL(/\/owner\/login\?next=/);
  expect(booking(ref)).toEqual({ status: "requested", holds: 0 });
  clearRateLimits();
  await logIn(owner, WEB_URL, SEED_OWNER_PHONE, { keepUrl: true });
  await expect(owner).toHaveURL(/\/owner\/requests\?booking=/);
  const sheet = owner.getByRole("dialog", { name: en("accept.title") });
  await expect(sheet).toBeVisible();
  const confirm = sheet.getByTestId("accept-confirm");
  await expect(confirm).toBeEnabled({ timeout: 15_000 });
  await expect(owner.getByTestId("request-focus")).toContainText(ref);
  await expectNoRawIds(owner, "requests opened from the message");
  // Opening it changed nothing: still requested, no bed held.
  expect(booking(ref)).toEqual({ status: "requested", holds: 0 });

  // Accept & hold is what accepts.
  await confirm.click();
  await expect(owner.getByTestId("owner-toast")).toBeVisible();
  await expect.poll(() => booking(ref)).toEqual({ status: "accepted", holds: 1 });

  // Decline (logged in now): the request with the decline reasons in view; nothing declined until confirmed.
  const ref2 = await requestToBook(browser);
  // The console is on another property of the owner's (cookie, as the header switcher sets it): opening the link
  // switches it to the request's property, and the choice sticks.
  const other = sql(
    `SELECT p2.id FROM properties p2 WHERE p2.name <> '${PG}' AND p2.operator_id =
       (SELECT operator_id FROM properties WHERE name = '${PG}') ORDER BY p2.name LIMIT 1`,
  );
  expect(other).toMatch(/^[0-9a-f-]{36}$/);
  await owner.context().addCookies([{ name: "nivasgo-owner-p", value: other, url: WEB_URL }]);
  await owner.goto(messageLink(ref2, "decline"), { waitUntil: "networkidle" });
  const switcher = owner.locator("header select").first();
  await expect(switcher.locator("option:checked")).toContainText(PG);
  await owner.goto(`${WEB_URL}/owner/requests`, { waitUntil: "networkidle" });
  await expect(owner.locator("header select").first().locator("option:checked")).toContainText(PG);
  await owner.goto(messageLink(ref2, "decline"), { waitUntil: "networkidle" });
  const card = owner.getByTestId("request-focus");
  await expect(card).toContainText(ref2);
  await expect(card.getByText(en("owner.declineWhy"))).toBeVisible();
  await expect(card.getByRole("button", { name: en("decline.bed_taken") })).toBeFocused();
  await expect(owner.getByRole("dialog", { name: en("accept.title") })).toBeHidden();
  expect(booking(ref2)).toEqual({ status: "requested", holds: 0 });
  await card.getByRole("button", { name: en("decline.dates") }).click();
  expect(booking(ref2)).toEqual({ status: "requested", holds: 0 });
  await card.getByRole("button", { name: en("owner.decline"), exact: true }).click();
  await expect.poll(() => booking(ref2).status).toBe("declined");
});

/** The short link (/r/<code>) from the owner's SMS or push for this booking (migration 061). */
function shortLink(ref: string): string {
  const code = sql(
    `SELECT c.code FROM request_link_codes c JOIN bookings b ON b.id = c.booking_id
     WHERE b.ref = '${checkRef(ref)}' ORDER BY c.created_at LIMIT 1`,
  );
  if (!/^[A-HJ-NP-Z2-9]{8}$/.test(code)) throw new Error(`no short link for ${ref}`);
  return `${WEB_URL}/r/${code}`;
}

test("390: a request link opened while signed in as a tenant → owner login with the reason → the request", async ({
  browser,
}) => {
  const ref = await requestToBook(browser);
  for (const link of [messageLink(ref, "accept"), shortLink(ref)]) {
    // Signed in as a tenant (not the owner): owner login, keeping the link, and the line saying who should log in.
    const page = await phonePage(browser);
    clearRateLimits();
    await logIn(page, WEB_URL, randomPhone(), { name: `Qt${Date.now() % 100000} E2E` });
    await expect(page).not.toHaveURL(/\/login/);
    await page.goto(link);
    await expect(page).toHaveURL(/\/owner\/login\?next=.*&as=owner/);
    expect(new URL(page.url()).searchParams.get("next")).toBe(
      new URL(link).pathname + new URL(link).search,
    );
    await expect(page.getByTestId("login-as-owner")).toHaveText(en("login.asOwnerForRequest"));
    expect(booking(ref)).toEqual({ status: "requested", holds: 0 });

    // The owner logs in here: back at that request with the Accept sheet open; still nothing accepted.
    clearRateLimits();
    await logIn(page, WEB_URL, SEED_OWNER_PHONE, { keepUrl: true });
    await expect(page).toHaveURL(/\/owner\/requests\?booking=/);
    await expect(page.getByTestId("request-focus")).toContainText(ref);
    await expect(page.getByRole("dialog", { name: en("accept.title") })).toBeVisible();
    expect(booking(ref)).toEqual({ status: "requested", holds: 0 });
  }
});
