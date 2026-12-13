import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { t } from "@nivasgo/i18n";
import { expect, test } from "@playwright/test";
import { SEED_OWNER_PHONE, WEB_URL, codeFromMailpit, randomPhone } from "../stack";
import { loginWithOtp, useEnglish } from "../tests/helpers";
import { api, apiLogin, useRateLimitReset } from "../tests/upi-helpers";

// Move-out: a deposit paid online goes back online (all or part of it). A resident moves in with a ₹6,000 deposit,
// pays it through the pay link (simulated gateway); the owner adds a ₹1,000 deduction and the ₹5,000 refund is
// offered "Online refund". Web at 360 and 390, English and Telugu, on the running local stack.
//   pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts move-out-online.shots.ts

const outDir = fileURLToPath(
  new URL("../../../docs/qa/2026-12-13-move-out-online/", import.meta.url),
);
const COMBOS = [
  { width: 360, lang: "en" },
  { width: 360, lang: "te" },
  { width: 390, lang: "en" },
  { width: 390, lang: "te" },
] as const;

test.describe.configure({ mode: "serial" });
test.setTimeout(300_000);

const sql = (query: string) =>
  execFileSync(
    "docker",
    ["exec", "nivasgo-local-postgres-1", "psql", "-U", "postgres", "-d", "nivasgo", "-qtAc", query],
    { encoding: "utf8" },
  ).trim();

useRateLimitReset(() => sql("DELETE FROM rate_limit_events"));

type MapRoom = { beds: { bed_id: string; status: string }[] };

/** A resident at one of the seed owner's properties whose ₹6,000 deposit was paid online. */
async function residentWithOnlineDeposit(owner: string): Promise<string> {
  const props = await api<{ id: string }[]>("GET", "/v1/properties", owner);
  for (const p of props) {
    const map = await api<{ rooms: MapRoom[] }>("GET", `/v1/properties/${p.id}/bed-map`, owner);
    const bed = map.rooms.flatMap((r) => r.beds).find((b) => b.status === "available");
    if (!bed) continue;
    // The resident's consent: a code to their own (fictional) phone, read from Mailpit.
    const phone = randomPhone();
    const since = new Date();
    const ch = await api<{ challenge_id: string }>("POST", "/v1/move-in/consent", owner, {
      property_id: p.id,
      phone,
      language: "en",
    });
    const code = await codeFromMailpit("resident.consent_code", phone, since);
    await api("POST", `/v1/move-in/consent/${ch.challenge_id}/verify`, owner, { code });
    const moveIn = (gender: "female" | "male") =>
      api<{ id: string }>("POST", "/v1/stays/move-in", owner, {
        bed_id: bed.bed_id,
        consent_challenge_id: ch.challenge_id,
        move_in_date: new Date().toISOString().slice(0, 10),
        deposit_paise: 600_000,
        resident: {
          full_name: `Lakshmi E2E${Date.now() % 100000}`,
          phone,
          gender,
          id_type: "aadhaar",
          id_masked: "XXXX-XXXX-4321",
          permanent_address: "Guntur, AP",
          occupation: "IT employee",
          employer_or_institute: "Demo Tech",
          emergency_contact_name: "Ravi E2E",
          emergency_contact_phone: randomPhone(),
          consent_given: true,
        },
      });
    const stay = await moveIn("female").catch(() => moveIn("male")); // a boys-only property
    const link = await api<{ url: string }>("POST", `/v1/stays/${stay.id}/payment-link`, owner, {
      purpose: "deposit",
      send: false,
    });
    const token = link.url.split("/").pop();
    const start = await api<{ reference: string }>("POST", `/v1/pay/${token}/start`);
    await api("POST", `/v1/payments/simulated/${start.reference}/complete`, undefined, {
      outcome: "success",
    });
    return stay.id;
  }
  throw new Error("no available bed at the seed owner's properties");
}

for (const { width, lang } of COMBOS) {
  test(`move-out: deposit back online (${width} ${lang})`, async ({ browser }) => {
    const owner = await apiLogin(SEED_OWNER_PHONE);
    const stayId = await residentWithOnlineDeposit(owner);
    const context = await browser.newContext({
      viewport: { width, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    try {
      await useEnglish(context);
      const page = await context.newPage();
      sql("DELETE FROM rate_limit_events");
      await loginWithOtp(page, WEB_URL, SEED_OWNER_PHONE);
      await context.addCookies([{ name: "nivasgo-locale", value: lang, url: WEB_URL }]);
      await page.goto(`${WEB_URL}/owner/move-out/${stayId}`, { waitUntil: "networkidle" });
      await page.getByRole("button", { name: t(lang, "oc.mo.addDeduction") }).click();
      await page.getByLabel(t(lang, "oc.mo.reason")).fill("Broken cupboard door");
      await page.getByLabel(t(lang, "oc.mo.amount")).fill("1000");
      const how = page.getByLabel(t(lang, "oc.mo.refundBy"));
      await expect(how).toHaveValue("online");
      await expect(page.getByText(t(lang, "oc.mo.onlineNote", { name: "Lakshmi" }))).toBeVisible();
      await how.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(400);
      mkdirSync(outDir, { recursive: true });
      await page.screenshot({ path: `${outDir}owner-move-out-online-${width}-${lang}.png` });
    } finally {
      await context.close();
    }
  });
}
