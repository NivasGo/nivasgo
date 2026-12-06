import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { generate } from "otplib";
import { ADMIN_URL, MAILPIT_URL, WEB_URL } from "../stack";
import { en, loginWithOtp } from "../tests/helpers";

// Evidence screenshots (docs/PLAYBOOK.md H1) for the 2026-12-05 accounts and login fixes, against the local
// stack from `pnpm local:up`. Not a test suite; someone looks at every file.
//   $env:QA_DIR = "2026-12-05-fixes"; pnpm --filter @nivasgo/e2e exec playwright test -c playwright.shots.config.ts accounts.shots.ts
// Files: docs/qa/<QA_DIR>/local-fresh-<screen>-<w>x<h>.png
//  - owner log in at 390 / 1366 (no empty band above the heading)
//  - the owner console's "Set a password" banner and its own Account page (owner nav), before and after
//  - the "password set" and "password changed" notices in Mailpit (by email: the owner has a verified email)
//  - the admin console in English although Telugu was picked on the public site

const outDir = fileURLToPath(
  new URL(`../../../docs/qa/${process.env.QA_DIR ?? "2026-12-05-fixes"}/`, import.meta.url),
);
mkdirSync(outDir, { recursive: true });
const SIZES = [
  [390, 844],
  [1366, 768],
] as const;
const composeFile = fileURLToPath(
  new URL("../../../infra/docker-compose.railway.yml", import.meta.url),
);
const project = process.env.SHOT_COMPOSE_PROJECT ?? "nivasgo-local";
const PASSWORD = "monsoon kite garden 42";
const NEW_PASSWORD = "river lamp orchard 77";

/** A fictional test number in the e2e range (+91 90005 xxxxx; the seed uses +91 90000 1xxxx). */
function testPhone(): string {
  return `+9190005${String(Math.floor(Math.random() * 100_000)).padStart(5, "0")}`;
}

function compose(...args: string[]): string {
  return execFileSync(
    "docker",
    ["compose", "-p", project, "-f", composeFile, "exec", "-T", ...args],
    {
      encoding: "utf8",
    },
  );
}

async function shoot(page: Page, name: string): Promise<void> {
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
  await page.waitForTimeout(400);
  const { width = 0, height = 0 } = page.viewportSize() ?? {};
  await page.screenshot({
    path: `${outDir}local-fresh-${name}-${width}x${height}.png`,
    type: "png",
    fullPage: true,
  });
  console.log(`shot local-fresh-${name}-${width}x${height}: ${new URL(page.url()).pathname}`);
}

async function newPage(browser: Browser, width: number, height: number): Promise<Page> {
  const phone = width < 600;
  const context = await browser.newContext({
    viewport: { width, height },
    isMobile: phone,
    hasTouch: phone,
  });
  await context.addCookies([{ name: "nivasgo-locale", value: "en", url: WEB_URL }]);
  return context.newPage();
}

type Mail = { ID: string; Subject: string; To: { Address: string }[] | null; Created: string };

/** The newest Mailpit message to `address` whose subject contains `subject`, sent after `since`. */
async function mailTo(address: string, subject: string, since: Date): Promise<Mail> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const { messages } = (await (
      await fetch(`${MAILPIT_URL}/api/v1/messages?limit=50`)
    ).json()) as {
      messages: Mail[];
    };
    const hit = messages.find(
      (m) =>
        m.Subject.includes(subject) &&
        (m.To ?? []).some((t) => t.Address === address) &&
        new Date(m.Created).getTime() >= since.getTime() - 1000,
    );
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No "${subject}" email to ${address} within 30s (is the worker running?)`);
}

/** Every Mailpit dev-mirror SMS to `phone` (the log adapter copies SMS into Mailpit in development). */
async function smsTo(phone: string, event: string): Promise<number> {
  const { messages } = (await (
    await fetch(`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`subject:"${event}"`)}`)
  ).json()) as { messages: Mail[] };
  return messages.filter((m) => m.Subject.includes(`[DEV sms_dlt] ${event} to ${phone}`)).length;
}

test.describe.configure({ mode: "serial" });

test("owner log in at 390 and 1366", async ({ browser }) => {
  for (const [w, h] of SIZES) {
    const page = await newPage(browser, w, h);
    await page.goto(`${WEB_URL}/owner/login`);
    await shoot(page, "owner-login");
    // The heading starts right under the photo banner (phones) or the header (desktop).
    const top = await page.getByRole("heading", { level: 1 }).boundingBox();
    console.log(`owner login ${w}px: heading top at ${Math.round(top?.y ?? -1)}px`);
    await page.context().close();
  }
});

test("owner console: Set password stays in the console; notices arrive by email", async ({
  browser,
}) => {
  // A throwaway owner with no password and a verified email (fictional example.com address; Mailpit
  // catches every email locally).
  const phone = testPhone();
  const email = `owner${phone.slice(-4)}@example.com`;
  compose(
    "api",
    "python",
    "-m",
    "scripts.bootstrap",
    "--owner",
    "QA Owner",
    "--phone",
    phone,
    "--language",
    "en",
  );
  compose(
    "postgres",
    "psql",
    "-U",
    "postgres",
    "-d",
    "nivasgo",
    "-qc",
    `UPDATE users SET email = '${email}', email_verified_at = now() WHERE phone = '${phone}'`,
  );

  const page = await newPage(browser, 390, 844);
  await page.goto(`${WEB_URL}/owner/login`);
  await loginWithOtp(page, WEB_URL, phone, { keepUrl: true });
  await page.waitForURL((u) => u.pathname.startsWith("/owner") && !u.pathname.endsWith("/login"));
  await page.goto(`${WEB_URL}/owner`);
  const prompt = page.getByRole("complementary", { name: en("prompt.password.title") });
  await expect(prompt).toBeVisible();
  await shoot(page, "owner-password-prompt");
  await page.setViewportSize({ width: 1366, height: 768 });
  await shoot(page, "owner-password-prompt");
  await page.setViewportSize({ width: 390, height: 844 });

  // "Set password" opens the owner console's own Account page, with the owner nav.
  await prompt.getByRole("link", { name: en("password.set") }).click();
  await page.waitForURL(`${WEB_URL}/owner/account#password`);
  await expect(page.getByRole("navigation", { name: en("oc.menu") })).toBeVisible();
  await shoot(page, "owner-account");
  await page.setViewportSize({ width: 1366, height: 768 });
  await shoot(page, "owner-account");

  // Set the first password: a "password set" email, no SMS.
  let since = new Date();
  const section = page.locator("#password");
  await section.getByRole("button", { name: en("password.set") }).click();
  await section.getByLabel(en("password.new")).fill(PASSWORD);
  await section.getByRole("button", { name: en("password.set") }).click();
  await expect(section.getByRole("status")).toHaveText(en("password.saved"));
  await shoot(page, "owner-account-password-set");
  const setMail = await mailTo(email, "password was set", since);
  console.log(
    `password set: email "${setMail.Subject}"; SMS ${await smsTo(phone, "account.password_set")}`,
  );

  // Change it (current password in the same form): a "password changed" email, no SMS.
  since = new Date();
  await section.getByRole("button", { name: en("password.change") }).click();
  await section.getByLabel(en("password.current")).fill(PASSWORD);
  await section.getByLabel(en("password.new")).fill(NEW_PASSWORD);
  await section.getByRole("button", { name: en("password.change") }).click();
  await expect(section.getByRole("status")).toHaveText(en("password.saved"));
  const changedMail = await mailTo(email, "password was changed", since);
  console.log(
    `password changed: email "${changedMail.Subject}"; SMS ${await smsTo(phone, "account.password_changed")}`,
  );

  for (const [name, mail] of [
    ["mailpit-password-set", setMail],
    ["mailpit-password-changed", changedMail],
  ] as const) {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto(`${MAILPIT_URL}/view/${mail.ID}`);
    await page.waitForTimeout(800);
    await shoot(page, name);
  }
  await page.context().close();
});

test("admin console in English although Telugu was picked on the public site", async ({
  browser,
}) => {
  const phone = testPhone();
  compose(
    "api",
    "python",
    "-m",
    "scripts.bootstrap",
    "--admin",
    "--owner",
    "QA Admin",
    "--phone",
    phone,
    "--language",
    "en",
  );
  for (const [w, h] of SIZES) {
    const context = await browser.newContext({ viewport: { width: w, height: h } });
    // Telugu on the public site; cookies ignore ports, so locally the console sees this cookie too.
    await context.addCookies([
      { name: "nivasgo-locale", value: "te", url: WEB_URL },
      { name: "nivasgo-locale", value: "te", url: ADMIN_URL },
    ]);
    const page = await context.newPage();
    await page.goto(`${ADMIN_URL}/login`);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await shoot(page, "admin-login");
    if (w === 1366) {
      await loginWithOtp(page, ADMIN_URL, phone, { keepUrl: true });
      await page.waitForURL((u) => /\/(mfa\/enroll|dashboard)$/.test(u.pathname));
      if (page.url().endsWith("/mfa/enroll")) {
        await page.getByRole("button", { name: en("mfa.start") }).click();
        const secret = (await page.locator("code").first().innerText()).replace(/\s/g, "");
        await page.getByLabel(en("login.code")).fill(await generate({ secret }));
        await page.getByRole("button", { name: en("mfa.continue") }).click();
      }
      await page.waitForURL(`${ADMIN_URL}/dashboard`);
      await expect(page.locator("html")).toHaveAttribute("lang", "en");
      await shoot(page, "admin-dashboard");
    }
    await context.close();
  }
});
