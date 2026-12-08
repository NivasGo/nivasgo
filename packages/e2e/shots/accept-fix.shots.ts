import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, renameSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { ADMIN_URL, WEB_URL, otpFromMailpit, randomPhone } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Srini's report (2026-12-08): on the running local stack a guest's request to book at Ashoka Men's PG (4 sharing,
// "Sai · Student") was accepted straight from Today with no sheet. Against the rebuilt local stack
// (`pnpm local:up`), the same case: a guest sends the request on the public site, then the owner answers it at 768
// (Today and Requests: Accept opens the sheet; Cancel), in Telugu at 390 (the sheet), and at 390 in English the
// whole flow, step by step and as a video. Real captures (docs/PLAYBOOK.md H1).
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts accept-fix.shots.ts

const outDir = fileURLToPath(new URL("../../../docs/qa/2026-12-08-accept-fix/", import.meta.url));
const OWNER = "+919000010001"; // Ramesh K., Sri Sai Hostels (seed): Ashoka Men's PG is theirs
const PROPERTY = "Ashoka Men's PG";
const PHONE = { width: 390, height: 844 };
const TABLET = { width: 768, height: 1024 };

test.setTimeout(900_000);
test.use({ actionTimeout: 30_000, navigationTimeout: 90_000 });

/** The local stack's database (read only here): the request's status, its bed and its active holds. */
function booking(ref: string): string {
  if (!/^BK-[A-Z0-9]+$/.test(ref)) throw new Error(`not a booking reference: ${ref}`);
  return execFileSync(
    "docker",
    [
      "exec",
      "nivasgo-local-postgres-1",
      "psql",
      "-U",
      "postgres",
      "-d",
      "nivasgo",
      "-qtAc",
      `SELECT b.status || ' | bed ' || coalesce(r.label || ' ' || bd.label, 'none') || ' | active holds ' ||
              (SELECT count(*) FROM bed_holds h WHERE h.booking_id = b.id AND h.released_at IS NULL)
       FROM bookings b LEFT JOIN beds bd ON bd.id = b.bed_id LEFT JOIN rooms r ON r.id = bd.room_id
       WHERE b.ref = '${ref}'`,
    ],
    { encoding: "utf8" },
  ).trim();
}

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
}

async function language(page: Page, lang: "en" | "te"): Promise<void> {
  await page.context().addCookies([
    { name: "nivasgo-locale", value: lang, url: WEB_URL },
    { name: "nivasgo-admin-locale", value: lang, url: ADMIN_URL },
  ]);
}

async function shot(page: Page, name: string, lang: string): Promise<void> {
  await settle(page);
  const w = page.viewportSize()?.width ?? 0;
  const file = `local-fresh-${name}-${lang}-${w}.png`;
  await page.screenshot({ path: `${outDir}${file}` });
  console.log(`${file}: ${page.url()}`);
}

async function ownerPage(browser: Browser, video = false): Promise<Page> {
  const context = await browser.newContext({
    viewport: TABLET,
    ...(video ? { recordVideo: { dir: `${outDir}video/`, size: PHONE }, viewport: PHONE } : {}),
  });
  await useEnglish(context);
  const page = await context.newPage();
  await loginWithOtp(page, WEB_URL, OWNER);
  await page.waitForURL(/\/owner/);
  await page.goto(`${WEB_URL}/owner`);
  const switcher = page.getByLabel(en("oc.switchProperty"));
  const value = await switcher.locator("option", { hasText: PROPERTY }).getAttribute("value");
  if (value && (await switcher.inputValue()) !== value) {
    await switcher.selectOption(value);
    await page.waitForLoadState("networkidle");
  }
  return page;
}

/** Today's request item for this reference, scrolled into view. */
async function todayItem(page: Page, ref: string) {
  await page.goto(`${WEB_URL}/owner`);
  await settle(page);
  const item = page.locator("section[aria-labelledby=needs-you-now] li", { hasText: ref });
  await item.scrollIntoViewIfNeeded();
  return item;
}

/** The Requests card for this reference. */
async function requestCard(page: Page, ref: string) {
  await page.goto(`${WEB_URL}/owner/requests`);
  await settle(page);
  const card = page.locator("article", { hasText: ref });
  await card.scrollIntoViewIfNeeded();
  return card;
}

/** Step 6: the bed map on the floor of the held bed ("202 C": room 202 is on Floor 2). */
async function bedMap(page: Page, bed: string): Promise<void> {
  await page.goto(`${WEB_URL}/owner/beds`);
  await settle(page);
  const floor = bed.match(/^(\d)\d\d /)?.[1];
  const tab = page.getByRole("tab", { name: `Floor ${floor}`, exact: true });
  if (floor && (await tab.count())) await tab.first().click();
  const room = page.getByText(`Room ${bed.split(" ")[0]}`, { exact: true }).first();
  await room.scrollIntoViewIfNeeded().catch(() => undefined);
  await shot(page, "step6-bedmap-held", "en");
}

// Step 6 again on its own (the floor tab): ACCEPT_BED=202C
test("bed map of the held bed", async ({ browser }) => {
  test.skip(!process.env.ACCEPT_BED, "only with ACCEPT_BED");
  const page = await ownerPage(browser);
  await page.setViewportSize(PHONE);
  await bedMap(page, (process.env.ACCEPT_BED ?? "").replace(/(\d+)(\D+)$/, "$1 $2"));
});

test("Ashoka 4 sharing, guest Sai · Student: Accept opens the sheet everywhere", async ({
  browser,
}) => {
  mkdirSync(`${outDir}video/`, { recursive: true });

  // 1. A guest on the public site (390): Ashoka Men's PG, Request to book, 4 sharing, "Sai Kumar", Student.
  const guestCtx = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true });
  await useEnglish(guestCtx);
  const guest = await guestCtx.newPage();
  await guest.goto(`${WEB_URL}/search?city=hyderabad&q=ashoka`);
  await guest.locator("main article h2 a", { hasText: PROPERTY }).first().click();
  await guest.waitForURL(/\/listing\//);
  await guest.waitForLoadState("networkidle");
  await guest
    .getByRole("link", { name: en("requestToBook") })
    .first()
    .click();
  await guest.waitForURL(/type=book/);
  await guest.getByRole("button", { name: en("guest.continue") }).click();
  const roomType = guest.getByLabel(en("rooms.type"));
  const option = roomType.locator("option", { hasText: / 4 sharing/ });
  await roomType.selectOption((await option.getAttribute("value")) ?? "");
  const phone = randomPhone();
  await guest.getByLabel(en("signup.name")).fill("Sai Kumar");
  await guest.getByLabel(en("login.phone")).fill(phone.slice(3));
  await guest.getByLabel(en("guest.emailRequired")).fill(`sai${Date.now()}@example.com`);
  await guest.getByLabel(en("book.occupation")).fill("Student");
  await guest.getByLabel(en("book.consent")).check();
  await guest.getByLabel(en("login.acceptTerms")).check();
  const since = new Date();
  await guest
    .locator("main form")
    .getByRole("button", { name: en("login.sendOtp") })
    .click();
  const code = await otpFromMailpit(phone, since);
  await guest.getByLabel(en("login.code")).fill(code);
  await guest.waitForURL(/\/bookings\?sent=1&ref=BK-/);
  const ref = new URL(guest.url()).searchParams.get("ref") ?? "";
  await shot(guest, "step0-guest-request-sent", "en");
  console.log(`guest request ${ref}: ${booking(ref)}`);
  await guestCtx.close();

  // 2. Owner at 768: Today and Requests, Accept opens the sheet (Cancel); nothing accepted.
  const tablet = await ownerPage(browser);
  let item = await todayItem(tablet, ref);
  console.log(`Today title at 768: "${await item.locator("b").first().innerText()}"`);
  await item.getByTestId("accept-open").click();
  let sheet = tablet.getByRole("dialog");
  await expect(sheet.getByTestId("accept-confirm")).toBeEnabled();
  await shot(tablet, "today-accept-sheet", "en");
  console.log(`after Accept on Today (768), sheet open: ${booking(ref)}`);
  await sheet.getByRole("button", { name: en("action.cancel") }).click();
  let card = await requestCard(tablet, ref);
  await card.getByTestId("accept-open").click();
  sheet = tablet.getByRole("dialog");
  await expect(sheet.getByTestId("accept-confirm")).toBeEnabled();
  await shot(tablet, "requests-accept-sheet", "en");
  console.log(`after Accept on Requests (768), sheet open: ${booking(ref)}`);
  await sheet.getByRole("button", { name: en("action.cancel") }).click();

  // 3. Owner at 390 in Telugu: the sheet (step 2), and Requests' Accept at 390 in English; Cancel each time.
  await tablet.setViewportSize(PHONE);
  await language(tablet, "te");
  item = await todayItem(tablet, ref);
  await item.getByTestId("accept-open").click();
  sheet = tablet.getByRole("dialog");
  await expect(sheet.getByTestId("accept-confirm")).toBeEnabled();
  await shot(tablet, "step2-sheet", "te");
  await sheet.locator("button[type=button]").first().click();
  await language(tablet, "en");
  card = await requestCard(tablet, ref);
  await card.getByTestId("accept-open").click();
  sheet = tablet.getByRole("dialog");
  await expect(sheet.getByTestId("accept-confirm")).toBeEnabled();
  await shot(tablet, "requests-accept-sheet", "en");
  await sheet.getByRole("button", { name: en("action.cancel") }).click();
  console.log(`after the 390 sheets were cancelled: ${booking(ref)}`);
  await tablet.context().close();

  // 4. Owner at 390 in English, recorded: Today → Accept → sheet → bed → Accept & hold → toast → Requests → beds.
  const phonePage = await ownerPage(browser, true);
  item = await todayItem(phonePage, ref);
  console.log(`Today title at 390: "${await item.locator("b").first().innerText()}"`);
  await shot(phonePage, "step1-today-request", "en");
  await item.getByTestId("accept-open").click();
  sheet = phonePage.getByRole("dialog");
  const confirm = sheet.getByTestId("accept-confirm");
  await expect(confirm).toBeEnabled();
  await shot(phonePage, "step2-sheet", "en");
  const beds = sheet.locator("fieldset label");
  console.log(`beds offered: ${(await beds.allInnerTexts()).join(" | ")}`);
  await beds.last().click();
  await shot(phonePage, "step3-bed-picked", "en");
  const bed = (await confirm.innerText()).replace(/^Accept & hold\s*/, "").trim();
  console.log(`before Accept & hold (${bed}): ${booking(ref)}`);
  await confirm.click();
  const toast = phonePage.getByTestId("owner-toast");
  await expect(toast).toContainText(bed);
  await shot(phonePage, "step4-toast-undo", "en");
  console.log(`after Accept & hold: ${booking(ref)}`);
  await phonePage.waitForTimeout(11_000); // the Undo window passes
  card = await requestCard(phonePage, ref);
  await expect(card).toContainText(bed);
  await shot(phonePage, "step5-requests-held", "en");
  await bedMap(phonePage, bed);
  const video = phonePage.video();
  await phonePage.context().close();
  if (video) {
    const src = await video.path();
    renameSync(src, `${outDir}local-fresh-accept-flow-en-390.webm`);
  }
  console.log(`video files left: ${readdirSync(`${outDir}video/`).join(", ") || "none"}`);
});
