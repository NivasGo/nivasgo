import { t, type MessageKey } from "@nivasgo/i18n";
import {
  expect,
  type BrowserContext,
  type Cookie,
  type Locator,
  type Page,
} from "@playwright/test";
import { ADMIN_URL, WEB_URL, otpFromMailpit } from "../stack";

/** UI copy comes from @nivasgo/i18n, so wording changes do not break the tests. */
export const en = (key: MessageKey, params?: Record<string, string | number>) =>
  t("en", key, params);

/** Use English on both apps (the default locale may be Telugu). */
export async function useEnglish(context: BrowserContext): Promise<void> {
  await context.addCookies([
    { name: "nivasgo-locale", value: "en", url: WEB_URL },
    { name: "nivasgo-admin-locale", value: "en", url: ADMIN_URL },
  ]);
}

/**
 * Phone -> code from Mailpit -> logged in. `baseUrl` is the web or admin app. With `keepUrl` the
 * current page (already the login page, e.g. with ?next=) is used instead of opening /login. On the
 * web a number with no account goes through "Finish creating your account" (name + terms).
 */
export async function loginWithOtp(
  page: Page,
  baseUrl: string,
  phone: string,
  options: { keepUrl?: boolean; name?: string } = {},
): Promise<void> {
  if (!options.keepUrl) await page.goto(`${baseUrl}/login`);
  await page.getByLabel(en("login.phone")).waitFor();
  // The web's Mobile tab opens on mobile + password; a code is "Use a code instead" (ADR 0022).
  const useCode = page.getByRole("button", { name: en("login.useCode") });
  if (baseUrl !== ADMIN_URL && (await useCode.isVisible())) await useCode.click();
  const since = new Date();
  await page.getByLabel(en("login.phone")).fill(phone.replace(/^\+91/, ""));
  await page.getByRole("button", { name: en("login.sendOtp") }).click();
  const code = await otpFromMailpit(phone, since);
  if (baseUrl === ADMIN_URL) {
    // The admin form sends itself on the sixth digit only once its terms box is ticked.
    await page.getByLabel(en("login.code")).fill(code);
    await page.getByLabel(en("login.acceptTerms")).check();
    await page.getByRole("button", { name: en("login.verify"), exact: true }).click();
    return;
  }
  await page.getByLabel(en("login.code")).fill(code); // the sixth digit sends the form
  const finish = page.getByRole("heading", { name: en("finish.title") });
  const terms = page.getByLabel(en("login.acceptTerms"));
  // The terms box of the *code* form (an existing account that has not accepted the current terms). The
  // "Finish creating your account" form has a terms box too, rendered together with its title: matching
  // any terms box let the race below pick "terms" for a new number now and then (whichever locator polled
  // first), and the test then waited for a Verify button that form does not have until it timed out.
  const loginTerms = page
    .locator("form", { has: page.getByRole("button", { name: en("login.verify"), exact: true }) })
    .getByLabel(en("login.acceptTerms"));
  const outcome = await Promise.race([
    finish.waitFor().then(() => "finish" as const),
    loginTerms.waitFor().then(() => "terms" as const),
    page.waitForURL((u) => !u.pathname.endsWith("/login")).then(() => "done" as const),
    page
      .locator("form [role=alert]")
      .waitFor()
      .then(() => "error" as const),
  ]).catch(() => "done" as const);
  if (outcome === "error" && !(await terms.isVisible())) {
    throw new Error(`Login failed: ${await page.locator("form [role=alert]").innerText()}`);
  }
  if (outcome === "finish") {
    await page.getByLabel(en("signup.name")).fill(options.name ?? "E2E Tenant");
    await terms.check();
    await page.getByRole("button", { name: en("finish.submit") }).click();
  } else if (outcome === "terms" || outcome === "error") {
    await terms.check();
    await page.getByRole("button", { name: en("login.verify"), exact: true }).click();
  }
}

export function cookieNamed(cookies: Cookie[], name: string): Cookie {
  const c = cookies.find((x) => x.name === name);
  expect(c, `cookie ${name}`).toBeDefined();
  return c!;
}

/** Session cookies: httpOnly (never readable by page JS), Secure, the expected SameSite. */
export function expectSessionCookie(c: Cookie, sameSite: "Lax" | "Strict"): void {
  expect.soft(c.httpOnly, `${c.name} httpOnly`).toBe(true);
  expect.soft(c.secure, `${c.name} Secure`).toBe(true);
  expect.soft(c.sameSite, `${c.name} SameSite`).toBe(sameSite);
  expect.soft(c.path, `${c.name} path`).toBe("/");
}

/**
 * Opens an owner-console page for the PG called `pgName` (picked in the PG switcher). Today shows every property
 * unless filtered, so for Today the filter is set to that PG too.
 */
export async function openOwnerPage(page: Page, path: string, pgName: string): Promise<void> {
  await page.goto(`${WEB_URL}${path}`, { waitUntil: "networkidle" });
  const switcher = page.getByLabel(en("oc.switchProperty"));
  const option = switcher.locator("option", { hasText: pgName });
  const value = await option.getAttribute("value");
  if (value && (await switcher.inputValue()) !== value) {
    await switcher.selectOption(value);
    // Today (all properties) does not name the PG in its heading; its filter is set below.
    if (path !== "/owner")
      await expect(page.getByRole("heading", { level: 1 }).locator("..")).toContainText(pgName);
    await page.waitForLoadState("networkidle");
  }
  if (value && path === "/owner") {
    await page.goto(`${WEB_URL}/owner?p=${value}`, { waitUntil: "networkidle" });
  }
}

/**
 * What must never be on a screen (SaaradhiGo lessons, item 3): a UUID, our ng_/rf_ references, or a hex run
 * of 8+ characters with letters and digits. People see readable references (BK-, VS-, PY-, RF-, MI-).
 * The same pattern scans messages and PDFs in apps/api/tests/test_readable_references.py.
 */
export const RAW_ID =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?:ng|rf)_[0-9a-f]{8,}|(?<![0-9a-z])(?=[0-9a-f]*[a-f])(?=[0-9a-f]*[0-9])[0-9a-f]{8,}(?![0-9a-z])/gi;

/** The visible text of the page carries no raw id. */
export async function expectNoRawIds(page: Page, where: string): Promise<void> {
  const text = await page.locator("body").innerText();
  expect(text.match(RAW_ID) ?? [], `${where}: raw ids on screen`).toEqual([]);
}

/**
 * A screenshot of this run, named for where it was taken (docs/PLAYBOOK.md H1): `ci-` in CI, `local-fresh-` on a
 * local fresh stack (`pnpm e2e:spec` resets it first). They land in packages/e2e/screenshots/<area>/ (git-ignored);
 * CI uploads them as the `ci-screenshots` artifact, which is where docs and PRs link to.
 */
export function screenshot(
  page: Page,
  area: string,
  name: string,
  opts: { fullPage?: boolean; png?: boolean } = {},
): Promise<Buffer> {
  const prefix = process.env.CI ? "ci" : "local-fresh";
  const { png, ...rest } = opts;
  // PNG for site artwork (converted to WebP once, losslessly sharp); JPEG for everything else.
  return png
    ? page.screenshot({ path: `screenshots/${area}/${prefix}-${name}.png`, type: "png", ...rest })
    : page.screenshot({
        path: `screenshots/${area}/${prefix}-${name}.jpg`,
        type: "jpeg",
        quality: 70,
        ...rest,
      });
}

/** Mobile + password on the web's Mobile tab (no code, no SMS). */
export async function loginWithPassword(
  page: Page,
  baseUrl: string,
  phone: string,
  password: string,
): Promise<void> {
  await page.goto(`${baseUrl}/login`, { waitUntil: "networkidle" });
  await page.getByLabel(en("login.phone")).fill(phone.replace(/^\+91/, ""));
  await page.getByLabel(en("password"), { exact: true }).fill(password);
  await page
    .locator("main form")
    .getByRole("button", { name: en("login"), exact: true })
    .click();
}

/**
 * Accept a request to book from its Requests card (Srini, owner walk fixes 2026-12-07): Accept opens the sheet with
 * the suggested bed chosen; "Accept & hold <bed>" holds it. Returns the bed held ("102 C").
 */
export async function acceptRequestToBook(card: Locator): Promise<string> {
  await card.getByTestId("accept-open").click();
  const confirm = card.getByTestId("accept-confirm");
  await expect(confirm).toBeEnabled({ timeout: 15_000 });
  const bed = (await confirm.innerText()).replace(/^Accept & hold\s*/, "").trim();
  await confirm.click();
  return bed;
}
