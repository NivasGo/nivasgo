import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { test, type Browser, type Page } from "@playwright/test";
import {
  MAILPIT_URL,
  WEB_URL,
  codeFromMailpit,
  emailFromMailpit,
  otpFromMailpit,
  randomPhone,
} from "../stack";
import { RAW_ID, en, openOwnerPage, useEnglish } from "../tests/helpers";

// Hand-check runbook walk (docs/runbooks/local-verify.md, T1–T7 and O1–O8) in a real browser: each step as the
// runbook says, a full-page screenshot after each meaningful moment into
// docs/qa/<QA_DIR>/walk-<step>-<name>-<width>.png. Not a test: nothing fails; a step that cannot be done is
// screenshotted as it stands and logged as "COULDN'T", and the walk goes on. Someone looks at every screenshot.
//   QA_DIR=2026-12-05-batch pnpm exec playwright test -c playwright.shots.config.ts walk.shots.ts

const outDir = fileURLToPath(
  new URL(`../../../docs/qa/${process.env.QA_DIR ?? "walk"}/`, import.meta.url),
);
mkdirSync(outDir, { recursive: true });
const PG = "Nandini Women's Residency"; // Sri Sai Ladies Hostel is full on this stack (0 vacant beds)
const OWNER = "+919000010001";
const WARDEN = "+919000019998";
const DEMO_TENANT = "+919000019997";
const PASSWORD = "a long walk phrase 2026";
const RUN = Date.now() % 100000;

test.use({ actionTimeout: 15_000, navigationTimeout: 30_000 });

/** Phrases from the wording table's "Never" column (and raw ids) that must not be on a screen. */
const BANNED =
  /\b(free beds?|book now|book a bed|check-in|check-out|checkin|checkout|dues|visit first|request visit|tonight|stay the night|my requests|list your pg|pg owner)\b/gi;

async function shot(page: Page, step: string, name: string): Promise<void> {
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
  await page.waitForTimeout(400);
  const w = page.viewportSize()?.width ?? 0;
  const file = `walk-${step}-${name}-${w}.png`;
  await page.screenshot({ path: `${outDir}${file}`, fullPage: true }).catch((e) => {
    console.log(`SCREENSHOT FAILED ${file}: ${String(e).slice(0, 200)}`);
  });
  const text = await page
    .locator("body")
    .innerText()
    .catch(() => "");
  const ids = text.match(RAW_ID) ?? [];
  const banned = text.match(BANNED) ?? [];
  const overflow = await page
    .evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    .catch(() => 0);
  console.log(`[shot] ${file}  ${page.url().replace(WEB_URL, "")}`);
  if (ids.length) console.log(`  RAW IDS on ${file}: ${ids.slice(0, 5).join(", ")}`);
  if (banned.length) console.log(`  WORDING on ${file}: ${[...new Set(banned)].join(", ")}`);
  if (overflow > 0) console.log(`  OVERFLOW on ${file}: ${overflow}px wider than the viewport`);
}

/** Runs one part of a step; on failure screenshots what is on screen and goes on (never throws). */
async function attempt(page: Page | null, step: string, what: string, fn: () => Promise<void>) {
  try {
    await test.step(`${step} ${what}`, fn);
    return true;
  } catch (e) {
    console.log(`COULDN'T ${step} ${what}: ${String(e).split("\n")[0]?.slice(0, 300)}`);
    if (page) await shot(page, step, `stuck-${what.replace(/\W+/g, "-").slice(0, 30)}`);
    return false;
  }
}

/** What the screen says (for the report): the first matching visible text, or "(none)". */
async function says(page: Page, re: RegExp): Promise<string> {
  const text = await page
    .locator("main")
    .innerText()
    .catch(() => "");
  const m = text.match(re);
  return m ? m[0] : "(none)";
}

async function person(browser: Browser, width: number): Promise<Page> {
  const phone = width < 600;
  const context = await browser.newContext({
    viewport: { width, height: phone ? 844 : 900 },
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

function clearRateLimits(): void {
  execFileSync("docker", [
    "exec",
    "nivasgo-local-postgres-1",
    "psql",
    "-U",
    "postgres",
    "-d",
    "nivasgo",
    "-qc",
    "DELETE FROM rate_limit_events",
  ]);
  console.log("NOTE: cleared rate_limit_events (local) after an OTP rate limit");
}

/** Fills the code; clicks Verify only if it is still there (a 6-digit code may submit itself). */
async function enterCode(page: Page, code: string): Promise<void> {
  await page.getByLabel(en("login.code")).fill(code);
  await page.waitForTimeout(500);
  const verify = page.getByRole("button", { name: en("login.verify"), exact: true });
  if (await verify.isVisible().catch(() => false)) await verify.click();
}

/** Sends the code (retrying once after clearing local rate limits) and returns it from Mailpit. */
async function sendCode(page: Page, phone: string, button = en("login.sendOtp")): Promise<string> {
  for (let i = 0; i < 2; i++) {
    const since = new Date();
    const limited = page
      .waitForResponse((r) => r.status() === 429, { timeout: 6_000 })
      .then(() => true)
      .catch(() => false);
    await page.getByRole("button", { name: button }).first().click();
    try {
      return await otpFromMailpit(phone, since);
    } catch (e) {
      if (i === 0 && ((await limited) || /No auth\.otp/.test(String(e)))) {
        clearRateLimits();
        await page.reload();
        continue;
      }
      throw e;
    }
  }
  throw new Error("unreachable");
}

/** Mobile login with the code (web), handling "Finish creating your account" and the terms box. */
async function login(page: Page, phone: string, name = "Walk QA"): Promise<void> {
  for (let i = 0; i < 2; i++) {
    await page.goto(`${WEB_URL}/login`);
    const tab = page.getByRole("tab", { name: en("auth.mobile"), exact: true });
    if (await tab.isVisible().catch(() => false)) await tab.click();
    // The Mobile tab opens on mobile + password; the code is "Use a code instead" (ADR 0022).
    const useCode = page.getByRole("button", { name: en("login.useCode") });
    if (await useCode.isVisible().catch(() => false)) await useCode.click();
    await page.getByLabel(en("login.phone")).fill(phone.replace(/^\+91/, ""));
    const since = new Date();
    await page.getByRole("button", { name: en("login.sendOtp") }).click();
    let code: string;
    try {
      code = await otpFromMailpit(phone, since);
    } catch (e) {
      if (i === 0) {
        clearRateLimits();
        continue;
      }
      throw e;
    }
    await enterCode(page, code);
    const finish = page.getByRole("heading", { name: en("finish.title") });
    const loginTerms = page
      .locator("form", { has: page.getByRole("button", { name: en("login.verify"), exact: true }) })
      .getByLabel(en("login.acceptTerms"));
    const outcome = await Promise.race([
      finish.waitFor().then(() => "finish" as const),
      loginTerms.waitFor().then(() => "terms" as const),
      page.waitForURL((u) => !u.pathname.endsWith("/login")).then(() => "done" as const),
    ]).catch(() => "done" as const);
    if (outcome === "finish") {
      await page.getByLabel(en("signup.name")).fill(name);
      await page.getByLabel(en("login.acceptTerms")).check();
      await page.getByRole("button", { name: en("finish.submit") }).click();
    } else if (outcome === "terms") {
      await loginTerms.check();
      await page.getByRole("button", { name: en("login.verify"), exact: true }).click();
    }
    await page.waitForURL((u) => !u.pathname.endsWith("/login"), { timeout: 20_000 });
    return;
  }
}

async function openListing(page: Page): Promise<void> {
  await page.goto(`${WEB_URL}/search?city=hyderabad&q=nandini`);
  await page.locator("main article h2 a", { hasText: PG }).first().click();
  await page.waitForURL(/\/listing\//);
  await page.waitForLoadState("networkidle").catch(() => undefined);
}

/** Subjects of Mailpit messages mentioning `needle` since `since` (what the person was sent). */
async function mailpitSubjects(needle: string, since: Date): Promise<string[]> {
  await new Promise((r) => setTimeout(r, 3000));
  const list = (await (await fetch(`${MAILPIT_URL}/api/v1/messages?limit=100`)).json()) as {
    messages: { Subject: string; Created: string; To?: { Address: string }[] }[];
  };
  return list.messages
    .filter(
      (m) =>
        new Date(m.Created).getTime() >= since.getTime() - 1000 &&
        (m.Subject.includes(needle) || (m.To ?? []).some((t) => t.Address.includes(needle))),
    )
    .map((m) => m.Subject);
}

/** Request to book Sri Sai Ladies Hostel with an occupation that finds the card on the owner side. */
async function requestToBook(
  page: Page,
  step: string,
  occupation: string,
  shots: boolean,
  roomIndex = -1,
) {
  await openListing(page);
  await page
    .getByRole("link", { name: en("requestToBook") })
    .first()
    .click();
  await page.waitForURL(/\/request\?type=book/);
  const roomType = page.locator("label", { hasText: en("rooms.type") }).locator("select");
  if (await roomType.count()) {
    const opts = await roomType.locator("option").allInnerTexts();
    console.log(`  ${step} room types offered: ${opts.join(" | ")}`);
    if (roomIndex >= 0) await roomType.selectOption({ index: roomIndex });
  }
  const date = page.locator("main input[type=date]").first();
  if (await date.count()) {
    const d = new Date(Date.now() + 10 * 86400_000).toISOString().slice(0, 10);
    await date.fill(d);
  }
  await page.getByLabel(en("book.occupation")).fill(occupation);
  await page.getByLabel(en("book.consent")).check();
  if (shots) await shot(page, step, "request-form");
  await page
    .locator("form")
    .getByRole("button", { name: en("requestToBook") })
    .click();
  await page.waitForURL(/\/bookings/);
}

/** Owner accepts the booking card with `occupation`, picking the first offered bed. Returns the bed text. */
async function acceptBooking(
  owner: Page,
  occupation: string,
  step: string | null,
): Promise<string> {
  await openOwnerPage(owner, "/owner/requests", PG);
  const card = owner.locator("article", { hasText: occupation }).first();
  await card.waitFor();
  const radios = card.getByRole("group", { name: en("owner.holdWhich") }).getByRole("radio");
  await radios
    .first()
    .waitFor({ timeout: 10_000 })
    .catch(() => undefined);
  let bed = "(no picker)";
  if (await radios.count()) {
    await radios.first().check();
    bed = (await radios.first().locator("xpath=..").innerText()).trim();
  }
  if (step) await shot(owner, step, "owner-request-card");
  await card.getByRole("button", { name: /Accept & hold/ }).click();
  await card.getByText(en("booking.accepted")).waitFor();
  return bed;
}

// State carried from step to step (one worker, tests in file order; no test ever throws).
const s: {
  tenant?: Page;
  tenantPhone?: string;
  tenantName?: string;
  occupation?: string;
  owner?: Page;
  ownerWide?: Page;
  heldBed?: string;
  residentUrl?: string;
} = {};

test.describe.configure({ mode: "default" });

test("T1 search Gachibowli without logging in", async ({ browser }) => {
  const page = await person(browser, 390);
  await attempt(page, "T1", "search", async () => {
    await page.goto(WEB_URL);
    const box = page.getByRole("searchbox").or(page.getByRole("combobox")).first();
    if (await box.isVisible().catch(() => false)) {
      await box.fill("Gachibowli");
      await box.press("Enter");
      await page
        .waitForURL(/\/search|\/hostels|\/pg|\/places/, { timeout: 15_000 })
        .catch(() => undefined);
    }
    if (!/search/.test(page.url()))
      await page.goto(`${WEB_URL}/search?city=hyderabad&q=gachibowli`);
    await page.locator("main article").first().waitFor();
    await shot(page, "T1", "search");
    const cards = await page.locator("main article").count();
    console.log(
      `  T1 cards=${cards} perBed="${await says(page, /per bed \/ month/)}" available="${await says(page, /\d+ beds? available|Available/i)}"`,
    );
    console.log(
      `  T1 map pins: ${await page.locator("main .leaflet-marker-icon, main [data-pin]").count()}`,
    );
  });
  await page.context().close();
});

test("T2 schedule visit as a guest with a new mobile", async ({ browser }) => {
  const page = await person(browser, 390);
  await attempt(page, "T2", "schedule-visit", async () => {
    await openListing(page);
    await shot(page, "T2", "listing");
    await page
      .getByRole("link", { name: en("scheduleVisit") })
      .first()
      .click();
    await shot(page, "T2", "choice");
    const cont = page.getByRole("button", { name: en("guest.continue") });
    if (await cont.isVisible().catch(() => false)) await cont.click();
    await page
      .getByRole("group", { name: en("visit.hours") })
      .getByRole("button")
      .first()
      .click();
    const phone = randomPhone();
    await page.getByLabel(en("signup.name")).fill("Lakshmi Walk");
    await page.getByLabel(en("login.phone")).fill(phone.slice(3));
    const email = page.getByLabel(en("auth.emailLabel"));
    if (await email.isVisible().catch(() => false)) await email.fill(`walk${RUN}g@example.com`);
    await page.getByLabel(en("login.acceptTerms")).check();
    await shot(page, "T2", "details");
    const code = await sendCode(page, phone);
    console.log("  T2 code found in Mailpit (dev-inbox) for the guest number");
    await page.getByLabel(en("login.code")).fill(code);
    await shot(page, "T2", "code");
    const submit = page.getByRole("button", { name: /^Schedule visit · / });
    if (await submit.isVisible().catch(() => false)) await submit.click();
    await page.waitForURL(/\/bookings|sent/, { timeout: 20_000 }).catch(() => undefined);
    await shot(page, "T2", "sent");
    console.log(
      `  T2 status: ${await says(page, /Requested|Request sent|Visit requested|Saved[^\n]*/)}`,
    );
  });
  await page.context().close();
});

test("T3 sign up with a new mobile", async ({ browser }) => {
  const page = await person(browser, 390);
  s.tenant = page;
  s.tenantPhone = randomPhone();
  s.tenantName = `Priya${RUN} Walk`;
  await attempt(page, "T3", "signup", async () => {
    await page.goto(`${WEB_URL}/signup`);
    await shot(page, "T3", "signup");
    const tenantChoice = page.getByRole("button", { name: en("auth.choose.tenant") });
    if (await tenantChoice.isVisible().catch(() => false)) await tenantChoice.click();
    await page.getByLabel(en("signup.name")).fill(s.tenantName!);
    await page.getByLabel(en("login.phone")).fill(s.tenantPhone!.slice(3));
    await page.getByLabel(en("login.acceptTerms")).check();
    await shot(page, "T3", "signup-filled");
    const code = await sendCode(page, s.tenantPhone!);
    await page.getByLabel(en("login.code")).fill(code);
    await shot(page, "T3", "code");
    const verify = page.getByRole("button", { name: en("login.verify"), exact: true });
    if (await verify.isVisible().catch(() => false)) await verify.click();
    const finish = page.getByRole("heading", { name: en("finish.title") });
    if (await finish.isVisible({ timeout: 5000 }).catch(() => false)) {
      await shot(page, "T3", "finish");
      await page.getByRole("button", { name: en("finish.submit") }).click();
    }
    await page.waitForURL((u) => !/\/signup|\/login/.test(u.pathname), { timeout: 20_000 });
    await shot(page, "T3", "logged-in");
    const menuBtn = page.getByRole("button", { name: /menu/i }).first();
    if (await menuBtn.isVisible().catch(() => false)) {
      await menuBtn.click();
      await shot(page, "T3", "menu");
    }
    const bv = await page.getByRole("link", { name: en("bookingsAndVisits") }).count();
    console.log(`  T3 links named "Bookings & visits" on the page: ${bv}`);
  });
});

test("T4 request to book", async () => {
  const page = s.tenant!;
  s.occupation = `Walk analyst ${RUN}`;
  await attempt(page, "T4", "request-to-book", async () => {
    await requestToBook(page, "T4", s.occupation!, true);
    await shot(page, "T4", "requested");
    const region = page.getByRole("region", { name: PG }).first();
    console.log(
      `  T4 status="${await says(page, /Requested|Request sent[^\n]*/)}" contact block shown=${await region.getByText(en("contact.title")).count()}`,
    );
  });
});

test("O4 demo owner accepts T4's booking", async ({ browser }) => {
  const owner = await person(browser, 390);
  s.owner = owner;
  const wide = await person(browser, 1366);
  s.ownerWide = wide;
  await attempt(owner, "O4", "login", () => login(owner, OWNER));
  await attempt(wide, "O4", "login-wide", () => login(wide, OWNER));
  await attempt(owner, "O4", "accept", async () => {
    const since = new Date();
    s.heldBed = await acceptBooking(owner, s.occupation!, "O4");
    console.log(`  O4 held bed: ${s.heldBed}`);
    await shot(owner, "O4", "accepted");
    await openOwnerPage(wide, "/owner/requests", PG);
    await shot(wide, "O4", "accepted");
    await openOwnerPage(owner, "/owner/beds", PG);
    await shot(owner, "O4", "bed-map");
    console.log(
      `  O4 beds shown Held for booking: ${await owner.getByText(en("bed.held")).count()}`,
    );
    console.log(
      `  O4 Mailpit to tenant: ${(await mailpitSubjects(s.tenantPhone!, since)).join(" | ") || "(none)"}`,
    );
  });
});

test("T5 tenant pays the booking amount", async () => {
  const page = s.tenant!;
  await attempt(page, "T5", "pay", async () => {
    await page.goto(`${WEB_URL}/bookings`);
    await shot(page, "T5", "payment-due");
    await page
      .getByRole("button", { name: /^Pay ₹[\d,]+ booking amount$/ })
      .first()
      .click();
    await page.waitForURL(/\/pay\/simulated\//);
    await shot(page, "T5", "gateway");
    await page.getByRole("button", { name: en("sim.pay") }).click();
    await page.waitForURL(/\/payment\//);
    await page
      .getByRole("status")
      .first()
      .waitFor()
      .catch(() => undefined);
    await page.waitForTimeout(2000);
    await shot(page, "T5", "paid");
    await page.goto(`${WEB_URL}/bookings`);
    await shot(page, "T5", "confirmed");
    const region = page.getByRole("region", { name: PG }).first();
    console.log(
      `  T5 status="${await says(page, /Confirmed[^\n]*|Paid[^\n]*/)}" contact block=${await region.getByText(en("contact.title")).count()}`,
    );
  });
});

test("T6 a failed payment on another booking", async ({ browser }) => {
  const page = await person(browser, 390);
  const occupation = `Walk fail ${RUN}`;
  await attempt(page, "T6", "fail", async () => {
    await login(page, randomPhone(), `Divya${RUN} Walk`);
    await requestToBook(page, "T6", occupation, false, 0);
    await acceptBooking(s.owner!, occupation, null);
    await page.goto(`${WEB_URL}/bookings`);
    await page
      .getByRole("button", { name: /^Pay ₹[\d,]+ booking amount$/ })
      .first()
      .click();
    await page.waitForURL(/\/pay\/simulated\//);
    await page.getByRole("button", { name: en("sim.fail") }).click();
    await page.locator("main").getByRole("alert").waitFor();
    await shot(page, "T6", "failed");
    await page.getByRole("link", { name: en("payment.tryAgain") }).click();
    await shot(page, "T6", "pay-again");
    console.log(
      `  T6 Pay button again: ${await page.getByRole("button", { name: /^Pay ₹[\d,]+ booking amount$/ }).count()}`,
    );
  });
  // Free the held bed again.
  await attempt(page, "T6", "cancel", async () => {
    await page
      .getByRole("button", { name: en("request.cancelBooking") })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    const reason = dialog.getByRole("radio").first();
    if (await reason.count()) await reason.check();
    await dialog.getByRole("button", { name: en("request.cancelBooking") }).click();
  });
  await page.context().close();
});

test("O5 move-in the paid booking's tenant", async () => {
  const owner = s.owner!;
  await attempt(owner, "O5", "move-in", async () => {
    await openOwnerPage(owner, "/owner/move-in", PG);
    await shot(owner, "O5", "move-in-empty");
    const fromBooking = owner
      .locator("label", { hasText: en("oc.mi.fromBooking") })
      .locator("select");
    const opt = fromBooking.locator("option", { hasText: s.tenantName!.split(" ")[0]! });
    if (await opt.count())
      await fromBooking.selectOption((await opt.first().getAttribute("value"))!);
    else console.log("  O5: T3's booking is not in 'From a confirmed booking'");
    const phone = owner.getByLabel(en("login.phone"));
    if (!(await phone.inputValue())) await phone.fill(s.tenantPhone!.slice(3));
    const since = new Date();
    await owner.getByRole("button", { name: en("oc.mi.sendCode") }).click();
    const code = await codeFromMailpit("resident.consent_code", s.tenantPhone!, since);
    console.log("  O5 consent code arrived in Mailpit");
    await owner.getByLabel(en("oc.mi.code")).fill(code);
    // The sixth digit confirms the code; older builds needed the button.
    const confirm = owner.getByRole("button", { name: en("oc.mi.verify") });
    await owner.waitForTimeout(800);
    if (await confirm.isEnabled().catch(() => false)) await confirm.click().catch(() => undefined);
    await owner.getByText(en("oc.mi.verified")).waitFor();
    const fill = async (key: Parameters<typeof en>[0], v: string) => {
      const f = owner.getByLabel(en(key));
      if (!(await f.inputValue())) await f.fill(v);
    };
    await fill("oc.mi.name", s.tenantName!);
    await owner.getByLabel(en("oc.mi.gender")).selectOption("female");
    await fill("oc.mi.idMasked", "XXXX-XXXX-4321");
    await fill("oc.mi.address", "4-12, Main Road, Guntur");
    await fill("oc.mi.emergencyName", "Lakshmi");
    await fill("oc.mi.emergencyPhone", "9000443210");
    const deposit = owner.getByLabel(en("oc.mi.deposit"));
    console.log(
      `  O5 prefilled: name="${await owner.getByLabel(en("oc.mi.name")).inputValue()}" rent="${await owner.getByLabel(en("oc.mi.rent")).inputValue()}" deposit="${await deposit.inputValue()}"`,
    );
    if (!(await deposit.inputValue())) await deposit.fill("7000");
    await shot(owner, "O5", "move-in-filled");
    await owner.getByRole("button", { name: en("oc.mi.submit") }).click();
    await owner.waitForURL(/\/owner\/residents\?stay=/);
    s.residentUrl = owner.url();
    await shot(owner, "O5", "resident");
    await s.ownerWide!.goto(s.residentUrl);
    await shot(s.ownerWide!, "O5", "resident");
    await openOwnerPage(owner, "/owner/beds", PG);
    await shot(owner, "O5", "bed-map");
  });
});

test("O6 record a cash rent payment", async () => {
  const owner = s.owner!;
  await attempt(owner, "O6", "record", async () => {
    await openOwnerPage(owner, "/owner/payments", PG);
    const first = s.tenantName!.split(" ")[0]!;
    const form = owner.locator("form", {
      has: owner.getByRole("button", { name: en("oc.pay.recordButton") }),
    });
    let opt = form.getByRole("combobox").first().locator("option", { hasText: first });
    if (!(await opt.count()) || !/Owes/.test(await opt.first().innerText())) {
      await shot(owner, "O6", "not-owing");
      const run = owner.getByRole("button", { name: en("oc.pay.billRun") });
      if (await run.count()) {
        await run.click();
        await owner.getByRole("status").first().waitFor();
        await owner.reload();
      }
      opt = form.getByRole("combobox").first().locator("option", { hasText: first });
    }
    const pendingBefore = await says(owner, /₹[\d,]+ (pending|from \d+)[^\n]*/);
    await shot(owner, "O6", "before");
    await form
      .getByRole("combobox")
      .first()
      .selectOption((await opt.first().getAttribute("value"))!);
    console.log(`  O6 resident option: ${(await opt.first().innerText()).trim()}`);
    await form.getByLabel(en("oc.mo.amount")).fill("2000");
    const method = form.locator("label", { hasText: en("oc.mi.method") }).locator("select");
    if (await method.count()) {
      const cash = method.locator("option", { hasText: /cash/i });
      if (await cash.count())
        await method.selectOption((await cash.first().getAttribute("value"))!);
    }
    await shot(owner, "O6", "filled");
    await form.getByRole("button", { name: en("oc.pay.recordButton") }).click();
    await owner.getByText(en("oc.pay.recorded")).waitFor();
    await shot(owner, "O6", "recorded");
    await owner.reload();
    const pendingAfter = await says(owner, /₹[\d,]+ (pending|from \d+)[^\n]*/);
    console.log(`  O6 pending before="${pendingBefore}" after="${pendingAfter}"`);
    await shot(owner, "O6", "after");
    await openOwnerPage(s.ownerWide!, "/owner/payments", PG);
    await shot(s.ownerWide!, "O6", "after");
    const receipt = owner.getByRole("link", { name: /^Receipt / }).first();
    const href = await receipt.getAttribute("href");
    const res = await owner.request.get(new URL(href!, WEB_URL).toString());
    const pdf = `${tmpdir()}/walk-O6-receipt.pdf`; // not committed: the receipt names a (test) resident
    writeFileSync(pdf, await res.body());
    console.log(`  O6 receipt: HTTP ${res.status()} ${res.headers()["content-type"]} -> ${pdf}`);
  });
});

test("O7 move-out with a deposit deduction", async () => {
  const owner = s.owner!;
  await attempt(owner, "O7", "move-out", async () => {
    await owner.goto(s.residentUrl!);
    await owner
      .getByRole("link", { name: en("oc.action.moveOut") })
      .first()
      .click();
    await owner.waitForURL(/\/owner\/move-out\//);
    await shot(owner, "O7", "move-out");
    await owner.getByRole("button", { name: en("oc.mo.addDeduction") }).click();
    await owner.getByLabel(en("oc.mo.amount")).fill("500");
    const disabled = await owner.getByRole("button", { name: en("oc.mo.submit") }).isDisabled();
    console.log(`  O7 without a reason the submit button is disabled: ${disabled}`);
    await shot(owner, "O7", "no-reason");
    await owner.getByLabel(en("oc.mo.reason")).fill("Broken cupboard lock");
    await owner.getByText(en("oc.mo.balanced")).waitFor();
    await shot(owner, "O7", "with-reason");
    await s.ownerWide!.goto(owner.url());
    await s.ownerWide!.getByRole("button", { name: en("oc.mo.addDeduction") }).click();
    await s.ownerWide!.getByLabel(en("oc.mo.reason")).fill("Broken cupboard lock");
    await s.ownerWide!.getByLabel(en("oc.mo.amount")).fill("500");
    await shot(s.ownerWide!, "O7", "with-reason");
    await owner.getByRole("button", { name: en("oc.mo.submit") }).click();
    await owner.waitForURL(/\/owner\/beds/);
    await shot(owner, "O7", "done");
    console.log(`  O7 after: ${await says(owner, /Move-out complete[^\n]*/)}`);
    await owner.goto(s.residentUrl!);
    await shot(owner, "O7", "statement");
  });
});

test("O8 warden sees residents and the bed map", async ({ browser }) => {
  for (const width of [390, 1366]) {
    const page = await person(browser, width);
    await attempt(page, "O8", `warden-${width}`, async () => {
      await login(page, WARDEN);
      await page.goto(`${WEB_URL}/owner/residents`);
      await shot(page, "O8", "residents");
      if (width === 390) {
        await page.goto(`${WEB_URL}/owner/beds`);
        await shot(page, "O8", "bed-map");
      }
      const nav = page.getByRole("navigation", { name: en("oc.menu") });
      console.log(
        `  O8@${width} menu: Staff & logins=${await nav.getByRole("link", { name: en("oc.nav.staffLogins") }).count()} Reports=${await nav.getByRole("link", { name: en("oc.nav.reports") }).count()} Residents=${await nav.getByRole("link", { name: en("oc.nav.residents") }).count()}`,
      );
    });
    await page.context().close();
  }
  await s.owner?.context().close();
  await s.ownerWide?.context().close();
});

test("T7 demo tenant writes a review", async ({ browser }) => {
  const page = await person(browser, 390);
  await attempt(page, "T7", "review", async () => {
    await login(page, DEMO_TENANT);
    await page.goto(`${WEB_URL}/reviews`);
    await shot(page, "T7", "reviews");
    await page
      .getByRole("link", { name: en("review.write") })
      .first()
      .click();
    for (const aspect of [
      "review.safety",
      "review.cleanliness",
      "review.food",
      "review.ownerWarden",
      "review.value",
    ] as const) {
      await page
        .getByRole("radiogroup", { name: en(aspect) })
        .getByRole("radio", { name: en("review.stars", { n: 4 }) })
        .click();
    }
    await page
      .getByLabel(en("review.tellOthers"))
      .fill(`Clean rooms and a strict warden about gate time. Walk ${RUN}.`);
    await shot(page, "T7", "write");
    await page.getByRole("button", { name: en("review.submit") }).click();
    await page.waitForURL(/\/reviews\?sent=1/);
    await shot(page, "T7", "sent");
    console.log(`  T7 status: ${await says(page, /Waiting for[^\n]*|pending[^\n]*/i)}`);
  });
  await page.context().close();
});

test("O1-O3 a new owner lists a property, adds it and its rooms", async ({ browser }) => {
  const page = await person(browser, 390);
  const phone = randomPhone();
  const email = `walk-owner-${RUN}@example.com`;
  const pgName = `Walk Residency ${RUN}`;
  await attempt(page, "O1", "signup", async () => {
    await page.goto(WEB_URL);
    const link = page.getByRole("link", { name: en("listYourPg") }).first();
    if (await link.isVisible().catch(() => false)) await link.click();
    else {
      const menuBtn = page.getByRole("button", { name: /menu/i }).first();
      if (await menuBtn.isVisible().catch(() => false)) await menuBtn.click();
      await page
        .getByRole("link", { name: en("listYourPg") })
        .first()
        .click();
    }
    await page.waitForURL(/list-your-pg|owners|owner\/signup/);
    await shot(page, "O1", "list-your-property");
    if (!/owner\/signup/.test(page.url())) {
      await page
        .getByRole("link", { name: en("signup") })
        .first()
        .click();
      await page.waitForURL(/\/owner\/signup/);
    }
    await page.getByLabel(en("signup.name")).fill(`Ramesh${RUN} Walk`);
    await page.getByLabel(en("login.phone")).fill(phone.slice(3));
    await page.getByLabel(en("auth.emailLabel")).fill(email);
    await page.getByLabel(en("password"), { exact: true }).fill(PASSWORD);
    await page.getByLabel(en("login.acceptTerms")).check();
    await shot(page, "O1", "signup-filled");
    const since = new Date();
    const code = await sendCode(page, phone);
    await enterCode(page, code);
    await page.getByRole("heading", { name: en("signup.checkEmail") }).waitFor();
    await shot(page, "O1", "check-email");
    const { link: verifyLink } = await emailFromMailpit(email, since, "Verify your email");
    console.log(
      `  O1 verification email in Mailpit: ${verifyLink ? "yes, with a link" : "no link"}`,
    );
    await page.getByRole("button", { name: en("signup.continue") }).click();
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await shot(page, "O1", "after-continue");
    const onboardingUrl = page.url();
    await page.goto(verifyLink!);
    await shot(page, "O1", "verify-link");
    const v = page.getByRole("button", { name: en("login.verify"), exact: true });
    if (await v.isVisible().catch(() => false)) await v.click();
    await page
      .getByRole("status")
      .first()
      .waitFor()
      .catch(() => undefined);
    await shot(page, "O1", "email-verified");
    await page.goto(`${WEB_URL}/owner`);
    await shot(page, "O1", "owner-console");
    if (!/list-your-pg/.test(page.url())) await page.goto(onboardingUrl);
  });
  await attempt(page, "O2", "add-property", async () => {
    if (!/list-your-pg/.test(page.url())) await page.goto(`${WEB_URL}/list-your-pg`);
    const yourName = page.getByLabel(en("ob.yourName"));
    if (!(await yourName.inputValue())) await yourName.fill(`Ramesh${RUN} Walk`);
    await page.getByLabel(en("ob.business")).fill(`Walk Hostels ${RUN}`);
    await page.getByLabel(en("oc.le.name")).fill(pgName);
    await page
      .locator("label", { hasText: new RegExp(`^${en("fact.for")}`) })
      .locator("select")
      .selectOption("boys");
    const locality = page.locator("label", { hasText: /^Locality/ }).locator("select");
    if (await locality.count()) {
      const gb = locality.locator("option", { hasText: "Gachibowli" });
      if (await gb.count()) await locality.selectOption((await gb.first().getAttribute("value"))!);
    } else console.log("  O2: no Locality select on the form");
    await page.getByLabel(en("oc.le.address")).fill("8-3-222, Street 4, Gachibowli");
    await page.getByLabel(en("ob.terms")).check();
    await shot(page, "O2", "form");
    await page.getByRole("button", { name: en("ob.submit") }).click();
    await page.waitForURL(/\/owner/);
    await shot(page, "O2", "added");
    await page.goto(`${WEB_URL}/owner`);
    await shot(page, "O2", "dashboard");
    console.log(
      `  O2 switcher has it: ${await page.getByLabel(en("oc.switchProperty")).locator("option", { hasText: pgName }).count()}; "Hidden from search" shown: ${await page.getByText(en("oc.le.hidden")).count()}`,
    );
  });
  await attempt(page, "O3", "rooms", async () => {
    await page.goto(`${WEB_URL}/owner/rooms`);
    for (const [label, sharing] of [
      [`G${RUN % 100}1`, "2"],
      [`G${RUN % 100}2`, "3"],
    ] as const) {
      const form = page
        .locator("form")
        .filter({ has: page.getByRole("button", { name: en("oc.rooms.add") }) });
      await form.getByLabel(en("oc.rooms.label")).fill(label);
      await form.getByLabel(en("oc.rooms.sharing")).selectOption(sharing);
      await form.getByLabel(en("oc.rooms.rent")).fill(sharing === "2" ? "9500" : "8000");
      await form.getByRole("button", { name: en("oc.rooms.add") }).click();
      await page.getByRole("heading", { name: en("oc.room", { label }) }).waitFor();
    }
    await shot(page, "O3", "rooms");
    await page.goto(`${WEB_URL}/owner/beds`);
    await shot(page, "O3", "bed-map");
    console.log(
      `  O3 bed map Available labels: ${await page.getByText(en("bed.available"), { exact: true }).count()}`,
    );
  });
  await page.context().close();
  const wide = await person(browser, 1366);
  await attempt(wide, "O3", "wide", async () => {
    await login(wide, phone);
    await wide.goto(`${WEB_URL}/owner/rooms`);
    await shot(wide, "O3", "rooms");
    await wide.goto(`${WEB_URL}/owner/beds`);
    await shot(wide, "O3", "bed-map");
    await wide.goto(`${WEB_URL}/owner`);
    await shot(wide, "O2", "dashboard");
  });
  await wide.context().close();
});
