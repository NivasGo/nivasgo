import { expect, test, type Browser, type BrowserContext } from "@playwright/test";
import { SEED_OWNER_PHONE, WEB_URL, clearRateLimits, compose, randomPhone } from "../stack";
import { en, logIn, openOwnerPage, useEnglish, confirmWomenOnly } from "./helpers";

// Accept always opens the sheet first (Srini, 2026-12-08): on a 390 phone, Accept on Today shows the sheet and
// nothing is accepted or held until "Accept & hold" is tapped; then the toast, and the request is accepted with
// the bed that was picked held for it. Uses the seeded "Sri Sai Ladies Hostel" (owner +91 90000 10001).

const PG = "Sri Sai Ladies Hostel";
const PHONE = { width: 390, height: 844 };

const sql = (q: string) =>
  compose("db", "psql", "-U", "postgres", "-d", "nivasgo", "-qtAc", q).trim();

/** The booking's status, its bed (bookings.bed_id) and its active holds (bed_holds). Ref is BK-[A-Z0-9]. */
function booking(ref: string): { status: string; bed: string; holds: number } {
  if (!/^BK-[A-Z0-9]+$/.test(ref)) throw new Error(`not a booking reference: ${ref}`);
  const [status = "", bed = "", holds = "0"] = sql(
    `SELECT b.status, coalesce(r.label || ' ' || bd.label, ''),
            (SELECT count(*) FROM bed_holds h WHERE h.booking_id = b.id AND h.released_at IS NULL)
     FROM bookings b LEFT JOIN beds bd ON bd.id = b.bed_id LEFT JOIN rooms r ON r.id = bd.room_id
     WHERE b.ref = '${ref}'`,
  ).split("|");
  return { status, bed, holds: Number(holds) };
}

const opened: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(opened.splice(0).map((c) => c.close()));
});

async function signedIn(browser: Browser, phone: string, name?: string) {
  const context = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true });
  opened.push(context);
  await useEnglish(context);
  const page = await context.newPage();
  clearRateLimits();
  await logIn(page, WEB_URL, phone, { name });
  await expect(page).not.toHaveURL(/\/login/);
  return page;
}

test("390: Accept on Today opens the sheet; nothing is accepted until Accept & hold", async ({
  browser,
}) => {
  // A tenant sends a request to book.
  const name = `Sai${Date.now() % 100000} E2E`;
  const first = name.split(" ")[0] ?? name;
  const tenant = await signedIn(browser, randomPhone(), name);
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
  const ref = new URL(tenant.url()).searchParams.get("ref") ?? "";
  expect(booking(ref)).toEqual({ status: "requested", bed: "", holds: 0 });

  // The owner on a phone: Today's item says who, occupation, room type and rent.
  const owner = await signedIn(browser, SEED_OWNER_PHONE);
  await openOwnerPage(owner, "/owner", PG);
  const needs = owner.locator("section[aria-labelledby=needs-you-now]");
  const item = needs.locator("li", { hasText: ref });
  await expect(item).toBeVisible();
  await expect(item.locator("b").first()).toHaveText(
    new RegExp(`^${first} · Student · (Single room|\\d+ sharing) · ₹[\\d,]+$`),
  );

  // Accept opens the sheet. The request is still waiting and no bed is held.
  await item.getByTestId("accept-open").click();
  const sheet = owner.getByRole("dialog", { name: en("accept.title") });
  await expect(sheet).toBeVisible();
  const confirm = sheet.getByTestId("accept-confirm");
  await expect(confirm).toBeEnabled();
  await expect(sheet).toContainText(`${first} · Student`);
  const box = await sheet.boundingBox();
  expect(box?.width ?? 0).toBeLessThanOrEqual(PHONE.width);
  expect(booking(ref)).toEqual({ status: "requested", bed: "", holds: 0 });

  // Cancel closes it and still nothing happened.
  await sheet.getByRole("button", { name: en("action.cancel") }).click();
  await expect(sheet).toBeHidden();
  expect(booking(ref)).toEqual({ status: "requested", bed: "", holds: 0 });

  // Accept again, pick the last bed offered, Accept & hold: the toast, then accepted with that bed held.
  await item.getByTestId("accept-open").click();
  await expect(confirm).toBeEnabled();
  const beds = sheet.locator("fieldset label");
  await beds.last().click();
  const bed = (await confirm.innerText()).replace(/^Accept & hold\s*/, "").trim();
  expect(bed).toMatch(/\S+ \S+/);
  expect(booking(ref).status).toBe("requested");
  await confirm.click();
  const toast = owner.getByTestId("owner-toast");
  await expect(toast).toContainText(bed);
  await expect(toast.getByRole("button", { name: en("accept.undo") })).toBeVisible();
  await expect.poll(() => booking(ref)).toEqual({ status: "accepted", bed, holds: 1 });
});
