import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test, type Browser, type Page } from "@playwright/test";
import { MAILPIT_URL, WEB_URL, randomPhone } from "../stack";
import { en, loginWithOtp, useEnglish } from "../tests/helpers";

// Accept / Decline in the owner's message open the console (ADR 0017, 2026-12-08), for the QA report: the owner's
// email in Mailpit with its two buttons, the WhatsApp reply to a tap, Accept logged out → owner login → the request
// with the Accept sheet open, and Decline → the decline reasons, at 390 and 1366; the Telugu sheet at 390. Against
// the Railway-shaped local stack (`pnpm local:up`). Not a test: someone looks at every screenshot.
//   $env:QA_DIR = "2026-12-08-quick-reply"; pnpm exec playwright test -c playwright.shots.config.ts quick-reply.shots.ts
// The email and the WhatsApp tap are produced by the real code in the API container (notify() + the worker; the
// signed webhook), since locally the owner's message goes by SMS first and email only when SMS and WhatsApp fail.

const outDir = new URL(`../../../docs/qa/${process.env.QA_DIR ?? "quick-reply"}/`, import.meta.url);
const PREFIX = process.env.QA_PREFIX ?? "local-fresh-";
const OWNER = "+919000010001"; // Sri Sai Hostels
const PG = "Sri Sai Ladies Hostel";
const WIDTHS = [390, 1366] as const;
const railway = fileURLToPath(
  new URL("../../../infra/docker-compose.railway.yml", import.meta.url),
);
const api = (python: string, ...args: string[]) =>
  execFileSync("docker", ["compose", "-f", railway, "exec", "-T", "api", "python", "-", ...args], {
    input: python,
    encoding: "utf8",
  }).trim();

// The owner's booking.requested again, by email (en and te), with the same variables (signed payloads) as the
// message the request sent; the worker delivers it to Mailpit through the SMTP adapter. Prints the booking id.
const EMAIL = `
import sys, psycopg
from psycopg.rows import dict_row
from app.config import settings
from app.notifications.service import notify
ref = sys.argv[1]
with psycopg.connect(settings.database_url, row_factory=dict_row) as c:
    row = c.execute("""SELECT o.variables, b.id FROM notifications_outbox o JOIN bookings b
                       ON o.variables->>'_accept' LIKE 'bk:' || b.id || ':%%'
                       WHERE b.ref = %s AND o.event_key = 'booking.requested' ORDER BY o.id LIMIT 1""",
                    (ref,)).fetchone()
    for lang in ("en", "te"):
        notify(c, event_key="booking.requested", channels=["email_ses"], language=lang,
               variables=row["variables"], to_email="owner-demo@nivasgo.local")
    c.commit()
print(row["id"])
`;

// The owner taps Accept on WhatsApp: a webhook signed like Meta's, sent to the API; the reply goes out through the
// outbox (the log adapter mirrors it into Mailpit as "[DEV whatsapp] whatsapp.bot_reply").
const TAP = `
import hashlib, hmac, json, sys, urllib.request
from app.config import settings
from app.notifications.quick_reply import quick_reply_token
booking_id, phone = sys.argv[1], sys.argv[2]
body = json.dumps({"entry": [{"changes": [{"value": {"messages": [{"id": "wamid.shots-" + booking_id[:8],
    "from": phone.lstrip("+"), "type": "button",
    "button": {"text": "Accept", "payload": quick_reply_token(booking_id, "accept")}}]}}]}]}).encode()
sig = hmac.new(settings.wa_app_secret.encode(), body, hashlib.sha256).hexdigest()
req = urllib.request.Request("http://localhost:8000/webhooks/whatsapp", data=body, method="POST",
                             headers={"Content-Type": "application/json", "X-Hub-Signature-256": "sha256=" + sig})
print(urllib.request.urlopen(req, timeout=10).status)
`;

async function shot(page: Page, name: string, fullPage = true): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(400);
  const w = page.viewportSize()?.width ?? 0;
  const file = new URL(`${PREFIX}${name}-${w}.png`, outDir);
  await page.screenshot({ path: file.pathname.replace(/^\/([A-Z]:)/, "$1"), fullPage });
  console.log(`${name}-${w}: ${page.url()}`);
}

async function person(browser: Browser, width: number, locale: "en" | "te" = "en"): Promise<Page> {
  const phone = width < 600;
  const context = await browser.newContext({
    viewport: { width, height: phone ? 844 : 900 },
    isMobile: phone,
    hasTouch: phone,
  });
  await useEnglish(context);
  if (locale === "te")
    await context.addCookies([{ name: "nivasgo-locale", value: "te", url: WEB_URL }]);
  const page = await context.newPage();
  page.on("console", (m) => {
    if (m.type() === "error")
      console.log(`console error on ${page.url()}: ${m.text().slice(0, 200)}`);
  });
  return page;
}

type Mail = { ID: string; Subject: string; To: { Address: string }[] };
async function mails(): Promise<Mail[]> {
  const r = await fetch(`${MAILPIT_URL}/api/v1/messages?limit=100`);
  return ((await r.json()) as { messages: Mail[] }).messages;
}
async function waitForMail(match: (m: Mail) => boolean): Promise<Mail> {
  for (let i = 0; i < 60; i++) {
    const hit = (await mails()).find(match);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("no such email in Mailpit after 60 s");
}

let ref = "";
let bookingId = "";

test.describe.configure({ mode: "serial" });

test("a tenant sends a request to book; the owner's email and WhatsApp reply", async ({
  browser,
}) => {
  const tenant = await person(browser, 390);
  await loginWithOtp(tenant, WEB_URL, randomPhone(), { name: "Lakshmi Prasanna" });
  await tenant.goto(`${WEB_URL}/search?city=hyderabad&q=sri%20sai%20ladies`);
  await tenant.locator("main article h2 a", { hasText: PG }).first().click();
  await tenant.waitForLoadState("networkidle");
  await tenant
    .getByRole("link", { name: en("requestToBook") })
    .first()
    .click();
  await tenant.getByLabel(en("book.occupation")).fill("Software engineer");
  await tenant.getByLabel(en("book.consent")).check();
  await tenant
    .locator("form")
    .getByRole("button", { name: en("requestToBook") })
    .click();
  await tenant.waitForURL(/\/bookings\?sent=1&ref=BK-/);
  ref = new URL(tenant.url()).searchParams.get("ref") ?? "";
  console.log(`request ${ref}`);

  bookingId = api(EMAIL, ref);
  console.log(`tap: HTTP ${api(TAP, bookingId, OWNER)}`);
  const email = await waitForMail(
    (m) =>
      m.To.some((t) => t.Address === "owner-demo@nivasgo.local") &&
      /request to book/i.test(m.Subject),
  );
  const reply = await waitForMail((m) => m.Subject.includes("whatsapp.bot_reply"));
  for (const width of WIDTHS) {
    const page = await person(browser, width);
    await page.goto(`${MAILPIT_URL}/view/${email.ID}`);
    await shot(page, "owner-email", false);
    await page.goto(`${MAILPIT_URL}/view/${email.ID}.html`);
    await shot(page, "owner-email-html");
    await page.goto(`${MAILPIT_URL}/view/${reply.ID}`);
    await shot(page, "whatsapp-reply-mirror", false);
  }
});

for (const width of WIDTHS) {
  test(`Accept logged out, then Decline, at ${width}`, async ({ browser }) => {
    const page = await person(browser, width);
    await page.goto(`${WEB_URL}/owner/requests?booking=${bookingId}&reply=accept`);
    await page.waitForURL(/\/owner\/login\?next=/);
    await shot(page, "accept-login");
    await loginWithOtp(page, WEB_URL, OWNER, { keepUrl: true });
    await page.waitForURL(/\/owner\/requests\?booking=/);
    await page.getByTestId("accept-confirm").waitFor();
    await page.waitForTimeout(800); // beds loaded
    await shot(page, "accept-sheet-open", false);
    await page.goto(`${WEB_URL}/owner/requests?booking=${bookingId}&reply=decline`);
    await page.getByTestId("request-focus").waitFor();
    await shot(page, "decline-reasons", false);
    if (width === 390) {
      await page.context().addCookies([{ name: "nivasgo-locale", value: "te", url: WEB_URL }]);
      await page.goto(`${WEB_URL}/owner/requests?booking=${bookingId}&reply=accept`);
      await page.getByTestId("accept-confirm").waitFor();
      await page.waitForTimeout(800);
      await shot(page, "accept-sheet-open-te", false);
    }
  });
}
