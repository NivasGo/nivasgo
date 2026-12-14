import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, type Page } from "@playwright/test";
import { t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { API_URL, codeFromMailpit, otpFromMailpit } from "../stack";
import { RAW_ID } from "../tests/helpers";

// Move-in from the phone (docs/qa/2026-12-14-phone-walk/FINDINGS.md, finding A): the app's Move-in screen from a
// Confirmed (paid) booking and as a walk-in, at 360 and 390, en and te, in the Expo web preview of the app on the
// local stack (`pnpm local:up`; `EXPO_PUBLIC_API_URL=http://localhost:8200 npx expo start --web --port 8091` in
// apps/mobile). The booking is requested, accepted and marked paid through the API. The consent code is read from
// Mailpit and typed in, but never screenshotted. Evidence only; CI never runs it.
const APP = process.env.E2E_APP_URL ?? "http://localhost:8091";
const outDir = fileURLToPath(
  new URL("../../../docs/qa/2026-12-13-phone-move-in/", import.meta.url),
);
mkdirSync(outDir, { recursive: true });
const OWNER = "+919000010001";
const RUN = String(Date.now() % 100000).padStart(5, "0");
const TENANT = `+9190009${RUN}`;
const RESIDENT_NAME = `Priya Lakshmi Walk${RUN}`;
const L = (loc: Locale, k: MessageKey, v?: Record<string, string | number>) => t(loc, k, v);

test.use({ actionTimeout: 15_000, navigationTimeout: 60_000 });
test.setTimeout(900_000);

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

type MapRoom = {
  label: string;
  sharing: number;
  ac: boolean;
  attached_bath: boolean;
  monthly_rent_paise: number;
  beds: { bed_id: string; status: string }[];
};

const s: { pid: string; bookingRef?: string } = { pid: "" };

test("set up: a paid booking at Nandini", async () => {
  const owner = await apiLogin(OWNER);
  const list = await api<{ id: string; name: string }[]>("GET", "/v1/properties", owner);
  const moveIn = new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10);
  let room: MapRoom | undefined;
  for (const p of list) {
    const map = await api<{ rooms: MapRoom[] }>("GET", `/v1/properties/${p.id}/bed-map`, owner);
    room = map.rooms.find((r) => r.beds.some((b) => b.status === "available"));
    if (room) {
      s.pid = p.id;
      break;
    }
  }
  if (!room) throw new Error("no available bed at any property");
  const token = await apiLogin(TENANT, RESIDENT_NAME);
  const b = await api<{ id: string; ref: string }>("POST", "/v1/bookings", token, {
    property_id: s.pid,
    sharing: room.sharing,
    ac: room.ac,
    attached_bath: room.attached_bath,
    rent_paise: room.monthly_rent_paise,
    move_in_date: moveIn,
    stay_months: 6,
    occupation: "Analyst",
    share_consent: true,
  });
  const beds = await api<{ bed_id: string }[]>("GET", `/v1/owner/bookings/${b.id}/beds`, owner);
  await api("POST", `/v1/owner/bookings/${b.id}/accept`, owner, { bed_id: beds[0]!.bed_id });
  await api("POST", `/v1/owner/bookings/${b.id}/mark-paid`, owner, { reference: `UPI ${RUN}` });
  s.bookingRef = b.ref;
});

async function shot(page: Page, loc: Locale, name: string): Promise<void> {
  await page.waitForTimeout(600);
  const w = page.viewportSize()?.width ?? 0;
  const file = `${loc}-${name}-${w}.png`;
  await page.screenshot({ path: `${outDir}${file}`, fullPage: true });
  const text = await page.locator("body").innerText();
  console.log(`[shot] ${file}`);
  if ((text.match(RAW_ID) ?? []).length) console.log(`  RAW IDS on ${file}`);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (over > 0) console.log(`  OVERFLOW on ${file}: ${over}px`);
}

const input = (page: Page, label: string) =>
  page.getByText(label, { exact: true }).first().locator("xpath=following::input[1]");

for (const [loc, width, submit] of [
  ["te", 360, false],
  ["te", 390, false],
  ["en", 360, false],
  ["en", 390, true],
] as const) {
  test(`move-in ${loc} ${width}`, async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    await context.addInitScript(
      ([l, pid]) => {
        localStorage.setItem("nivasgo.locale", l!);
        localStorage.setItem("nivasgo.owner.property", pid!);
      },
      [loc, s.pid],
    );
    const page = await context.newPage();
    page.on("console", (m) => {
      if (m.type() === "error") console.log(`console error: ${m.text().slice(0, 160)}`);
    });
    clearRateLimits();
    await page.goto(`${APP}/login`);
    await page.getByRole("button", { name: L(loc, "login.useCode") }).click();
    await input(page, L(loc, "login.phone")).fill(OWNER.slice(3));
    const since = new Date();
    await page.getByText(L(loc, "login.sendOtp"), { exact: true }).click();
    await input(page, L(loc, "login.code")).fill(await otpFromMailpit(OWNER, since));
    await page
      .getByText(L(loc, "login.verify"), { exact: true })
      .click()
      .catch(() => undefined);
    await page.waitForTimeout(4000);

    // Entry (a): Requests -> the Confirmed booking's Move-in action.
    await page.addStyleTag({ content: "#error-toast{display:none!important}" }); // Expo dev warnings
    await page.getByRole("button", { name: L(loc, "app.mode.owner") }).click();
    await page.getByTestId("tab-owner-residents").click();
    await page.getByTestId("residents-requests").click();
    await page.getByText(s.bookingRef!).first().waitFor();
    await shot(page, loc, "1-requests-confirmed");
    await page.getByTestId("request-move-in").first().click();
    await page.getByText(L(loc, "oc.mi.step1")).waitFor();
    await shot(page, loc, "2-move-in-prefilled");
    // Consent: send the code, read it from Mailpit, type it (never on a screenshot).
    const since2 = new Date();
    await page.getByText(L(loc, "oc.mi.sendCode"), { exact: true }).click();
    await page.getByText(L(loc, "oc.mi.code"), { exact: true }).waitFor();
    await shot(page, loc, "3-consent-code-sent");
    await input(page, L(loc, "oc.mi.code")).fill(
      await codeFromMailpit("resident.consent_code", TENANT, since2),
    );
    await page.getByText(L(loc, "oc.mi.verify"), { exact: true }).click();
    await page.getByText(L(loc, "oc.mi.verified")).waitFor();
    await input(page, L(loc, "oc.mi.idMasked")).fill("XXXX-XXXX-4321");
    await page
      .getByText(L(loc, "oc.mi.address"), { exact: true })
      .locator("xpath=following::textarea[1]")
      .fill("12-3 Gandhi Road, Guntur");
    await input(page, L(loc, "oc.mi.emergencyName")).fill("Lakshmi Devi");
    await input(page, L(loc, "oc.mi.emergencyPhone")).fill("9000012345");
    await shot(page, loc, "4-details-and-deposit");
    if (submit) {
      await page.getByText(L(loc, "oc.mi.submit"), { exact: true }).click();
      await page.waitForURL(/owner\/resident\//, { timeout: 30_000 });
      await shot(page, loc, "5-resident-after-move-in");
    }
    await context.close();
  });
}
