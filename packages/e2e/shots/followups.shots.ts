import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { test, type Browser, type Page } from "@playwright/test";
import { API_URL, WEB_URL, codeFromMailpit, otpFromMailpit } from "../stack";
import { RAW_ID, en, openOwnerPage, useEnglish } from "../tests/helpers";

// Walk follow-ups 1-5 (docs/qa/2026-12-05-batch/FINAL-REPORT.md) on the local stack (`pnpm local:up`), before and
// after the fix: a booking is requested, accepted and marked paid through the API (as the walk's T4/O4/T5 did on
// screen), then the owner moves the tenant in and out on screen. Full-page screenshots into
// docs/qa/2026-12-05-followups/local-fresh-<SHOT_PREFIX>-<name>-<width>.png (H1). Not a test: it logs what it
// saw; someone looks at every screenshot.
//   $env:SHOT_PREFIX="after"; pnpm exec playwright test -c playwright.shots.config.ts followups.shots.ts

const outDir = fileURLToPath(new URL("../../../docs/qa/2026-12-05-followups/", import.meta.url));
mkdirSync(outDir, { recursive: true });
const PREFIX = process.env.SHOT_PREFIX ?? "after";
const PG = "Nandini Women's Residency";
const OWNER = "+919000010001";
const RUN = String(Date.now() % 100000).padStart(5, "0");
// Fictional test numbers only (+91 90009 xxxxx).
const TENANT = `+9190009${RUN}`;
const TENANT2 = `+9190009${String((Number(RUN) + 1) % 100000).padStart(5, "0")}`;
const NAME = `Priya Lakshmi Walk${RUN}`;

test.use({ actionTimeout: 15_000, navigationTimeout: 30_000 });
test.describe.configure({ mode: "default" });

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
  await page.waitForTimeout(400);
  const w = page.viewportSize()?.width ?? 0;
  const file = `local-fresh-${PREFIX}-${name}-${w}.png`;
  await page.screenshot({ path: `${outDir}${file}`, fullPage: true });
  const text = await page.locator("body").innerText();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  console.log(`[shot] ${file}  ${page.url().replace(WEB_URL, "")}`);
  const ids = text.match(RAW_ID) ?? [];
  if (ids.length) console.log(`  RAW IDS on ${file}: ${ids.slice(0, 3).join(", ")}`);
  if (overflow > 0) console.log(`  OVERFLOW on ${file}: ${overflow}px`);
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
}

async function api<T>(method: string, path: string, token?: string, body?: unknown): Promise<T> {
  const r = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok)
    throw new Error(`${method} ${path}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  return (await r.json()) as T;
}

/** Logs in by code through the API (a new number signs up with `name`) and returns the access token. */
async function apiLogin(phone: string, name?: string): Promise<string> {
  clearRateLimits();
  const since = new Date();
  await api("POST", "/v1/auth/otp/request", undefined, { phone });
  const code = await otpFromMailpit(phone, since);
  const r = await api<{ auth: { access_token: string } }>(
    "POST",
    "/v1/auth/otp/verify",
    undefined,
    {
      phone,
      code,
      client: "web",
      accept_terms: true,
      ...(name ? { profile: { name, purpose: "signup" } } : {}),
    },
  );
  return r.auth.access_token;
}

async function ownerPage(browser: Browser, width: number, locale: "en" | "te" = "en") {
  const phone = width < 600;
  const context = await browser.newContext({
    viewport: { width, height: phone ? 844 : 900 },
    isMobile: phone,
    hasTouch: phone,
  });
  await useEnglish(context); // log in in English; Telugu is switched on afterwards
  const page = await context.newPage();
  page.on("console", (m) => {
    if (m.type() === "error") console.log(`console error: ${m.text().slice(0, 160)}`);
  });
  clearRateLimits();
  await page.goto(`${WEB_URL}/login`);
  const useCode = page.getByRole("button", { name: en("login.useCode") });
  if (await useCode.isVisible().catch(() => false)) await useCode.click();
  await page.getByLabel(en("login.phone")).fill(OWNER.slice(3));
  const since = new Date();
  await page.getByRole("button", { name: en("login.sendOtp") }).click();
  await page.getByLabel(en("login.code")).fill(await otpFromMailpit(OWNER, since));
  await page.waitForURL((u) => !u.pathname.endsWith("/login"), { timeout: 20_000 });
  if (locale === "te")
    await context.addCookies([{ name: "nivasgo-locale", value: "te", url: WEB_URL }]);
  return page;
}

type MapRoom = {
  label: string;
  sharing: number;
  ac: boolean;
  attached_bath: boolean;
  monthly_rent_paise: number;
  beds: { bed_id: string; status: string }[];
};

const s: { owner?: Page; wide?: Page; residentUrl?: string } = {};

test("set up: a paid booking and a held bed at Nandini", async () => {
  const owner = await apiLogin(OWNER);
  const list = await api<{ id: string; name: string }[]>("GET", "/v1/properties", owner);
  const pid = list.find((p) => p.name === PG)!.id;
  const moveIn = new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10);
  // Each booking takes a room type that still has an available bed.
  const book = async (phone: string, name: string) => {
    const map = await api<{ rooms: MapRoom[] }>("GET", `/v1/properties/${pid}/bed-map`, owner);
    const room = map.rooms.find((r) => r.beds.some((b) => b.status === "available"));
    if (!room) throw new Error("no available bed at Nandini");
    console.log(
      `  room ${room.label}: ${room.sharing} sharing, rent ${room.monthly_rent_paise / 100}`,
    );
    const token = await apiLogin(phone, name);
    const b = await api<{ id: string }>("POST", "/v1/bookings", token, {
      property_id: pid,
      sharing: room.sharing,
      ac: room.ac,
      attached_bath: room.attached_bath,
      rent_paise: room.monthly_rent_paise,
      move_in_date: moveIn,
      stay_months: 6,
      occupation: `Analyst ${RUN}`,
      share_consent: true,
    });
    const beds = await api<{ bed_id: string }[]>("GET", `/v1/owner/bookings/${b.id}/beds`, owner);
    await api("POST", `/v1/owner/bookings/${b.id}/accept`, owner, { bed_id: beds[0]!.bed_id });
    return b;
  };
  const paid = await book(TENANT, NAME);
  await api("POST", `/v1/owner/bookings/${paid.id}/mark-paid`, owner, { reference: `UPI ${RUN}` });
  await book(TENANT2, `Divya Walk${RUN}`).catch((e) => console.log(`  no held booking: ${e}`));
  console.log(`  tenant shared the name "${NAME}"; one booking paid, one held`);
});

test("1, 2, 5: move-in prefill, residents and bed map", async ({ browser }) => {
  s.owner = await ownerPage(browser, 390);
  s.wide = await ownerPage(browser, 1366);
  const owner = s.owner;
  await openOwnerPage(owner, "/owner/beds", PG);
  await shot(owner, "bed-map");
  await openOwnerPage(s.wide, "/owner/beds", PG);
  await shot(s.wide, "bed-map");

  await openOwnerPage(owner, "/owner/move-in", PG);
  const fromBooking = owner
    .locator("label", { hasText: en("oc.mi.fromBooking") })
    .locator("select");
  const opt = fromBooking.locator("option", { hasText: NAME.split(" ")[0]! }).first();
  await fromBooking.selectOption((await opt.getAttribute("value"))!);
  const phone = owner.getByLabel(en("login.phone"));
  if (!(await phone.inputValue())) await phone.fill(TENANT.slice(3));
  const since = new Date();
  await owner.getByRole("button", { name: en("oc.mi.sendCode") }).click();
  await owner
    .getByLabel(en("oc.mi.code"))
    .fill(await codeFromMailpit("resident.consent_code", TENANT, since));
  await owner.getByText(en("oc.mi.verified")).waitFor();
  const name = await owner.getByLabel(en("oc.mi.name")).inputValue();
  const deposit = await owner.getByLabel(en("oc.mi.deposit")).inputValue();
  console.log(`  1: Full name prefilled "${name}" (tenant gave "${NAME}")`);
  console.log(`  2: Deposit prefilled "${deposit}", Deposit received now ticked`);
  await shot(owner, "move-in-prefilled");
  if (!deposit) {
    // Before the fix: typed in as the walk did, so the move-out below has a deposit to settle.
    await owner
      .getByLabel(en("oc.mi.deposit"))
      .fill(await owner.getByLabel(en("oc.mi.rent")).inputValue());
    console.log("  2: Deposit was empty; typed the rent in");
  }
  await owner.getByLabel(en("oc.mi.gender")).selectOption("female");
  await owner.getByLabel(en("oc.mi.idMasked")).fill("XXXX-XXXX-4321");
  await owner.getByLabel(en("oc.mi.address")).fill("4-12, Main Road, Guntur");
  await owner.getByLabel(en("oc.mi.emergencyName")).fill("Lakshmi");
  await owner.getByLabel(en("oc.mi.emergencyPhone")).fill("9000443210");
  await owner.getByRole("button", { name: en("oc.mi.submit") }).click();
  await owner.waitForURL(/\/owner\/residents\?stay=/);
  s.residentUrl = owner.url();
  await shot(owner, "resident");
  await s.wide.goto(s.residentUrl);
  await shot(s.wide, "resident");
});

test("3, 4: move-out with a deduction, then the settlement", async ({ browser }) => {
  const owner = s.owner!;
  await owner.goto(s.residentUrl!);
  await owner
    .getByRole("link", { name: en("oc.action.moveOut") })
    .first()
    .click();
  await owner.waitForURL(/\/owner\/move-out\//);
  await owner.getByRole("button", { name: en("oc.mo.addDeduction") }).click();
  await owner.getByLabel(en("oc.mo.reason")).fill("Broken cupboard lock");
  await owner.getByLabel(en("oc.mo.amount")).fill("500");
  await owner.getByText(en("oc.mo.balanced")).waitFor();
  await shot(owner, "move-out");
  await owner.getByRole("button", { name: en("oc.mo.submit") }).click();
  await owner.waitForURL(/\/owner\/beds/);
  await owner.goto(s.residentUrl!);
  await shot(owner, "settlement");
  await s.wide!.goto(s.residentUrl!);
  await shot(s.wide!, "settlement");
  const te = await ownerPage(browser, 390, "te");
  await te.goto(s.residentUrl!);
  await shot(te, "settlement-te");
  for (const lang of ["en", "te"]) {
    const link = owner.locator(`a[href*="/owner/documents/settlement/"][href$="language=${lang}"]`);
    if (!(await link.count())) {
      console.log(`  3: no settlement statement link (${lang})`);
      continue;
    }
    const res = await owner.request.get(
      new URL((await link.getAttribute("href"))!, WEB_URL).toString(),
    );
    // Not committed: the statement names a (test) resident.
    const pdf = `${tmpdir()}/followups-settlement-${lang}.pdf`;
    writeFileSync(pdf, await res.body());
    console.log(
      `  3: statement ${lang}: HTTP ${res.status()} ${res.headers()["content-type"]} -> ${pdf}`,
    );
  }
  await openOwnerPage(owner, "/owner/residents?state=past", PG);
  await shot(owner, "residents-moved-out");
  await openOwnerPage(owner, "/owner/residents", PG);
  await shot(owner, "residents");
  await openOwnerPage(s.wide!, "/owner/residents", PG);
  await shot(s.wide!, "residents");
});
