import { t, type MessageKey } from "@nivasgo/i18n";
import {
  expect,
  type BrowserContext,
  type Cookie,
  type Locator,
  type Page,
} from "@playwright/test";
import { ADMIN_URL, API_URL, WEB_URL, emailFromMailpit, existingAccounts } from "../stack";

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

/** demo<number>@example.com: the login the seed and scripts/bootstrap give a demo account (docs/adr/0036). */
export const emailFor = (phone: string) => `demo${phone.replace(/^\+91/, "")}@example.com`;

/**
 * The demo accounts' password: SEED_DEMO_PASSWORD (CI makes one per run; locally scripts/demo-password.mjs keeps
 * it in the main checkout's git-ignored .local/). New test accounts use it too. Never printed.
 */
export function demoPassword(): string {
  const p = process.env.SEED_DEMO_PASSWORD;
  if (!p)
    throw new Error(
      "SEED_DEMO_PASSWORD is not set: run e2e through scripts/local-test.mjs (or CI)",
    );
  return p;
}

/**
 * Logged in with email + password (docs/adr/0036). `baseUrl` is the web or admin app. A seeded or bootstrapped
 * account logs in with its demo email; a fresh test number (+91 90005 …, randomPhone) that has no account yet
 * signs up by email first (name, email, mobile, password, terms) and opens its verify link, as a new tenant
 * would. With `keepUrl` the current page (already the login page, e.g. with ?next=) is used.
 */
export async function logIn(
  page: Page,
  baseUrl: string,
  phone: string,
  options: { keepUrl?: boolean; name?: string; email?: string } = {},
): Promise<void> {
  const fresh =
    phone.startsWith("+9190005") &&
    !existingAccounts.has(phone) &&
    phone !== process.env.E2E_ADMIN_PHONE &&
    baseUrl !== ADMIN_URL;
  if (fresh) {
    if (options.keepUrl) await page.waitForURL(/\/login/);
    const next = options.keepUrl ? new URL(page.url()).searchParams.get("next") : null;
    return signUp(page, phone, { name: options.name, next });
  }
  if (!options.keepUrl) await page.goto(`${baseUrl}/login`);
  await page
    .getByLabel(en(baseUrl === ADMIN_URL ? "admin.login.email" : "auth.emailLabel"))
    .fill(options.email ?? emailFor(phone));
  await page.getByLabel(en("password"), { exact: true }).fill(demoPassword());
  await page
    .locator("form")
    .getByRole("button", { name: en("login"), exact: true })
    .click();
  const outcome = await Promise.race([
    page.waitForURL((u) => !u.pathname.endsWith("/login")).then(() => "done" as const),
    page
      .locator("form [role=alert]")
      .waitFor()
      .then(() => "error" as const),
  ]).catch(() => "done" as const);
  if (outcome === "error") {
    throw new Error(`Login failed: ${await page.locator("form [role=alert]").innerText()}`);
  }
}

/**
 * A new tenant signs up by email on the web (name, email, mobile, password, terms), is signed in at once, and
 * opens the verify link from Mailpit (so they may schedule a visit or request to book). Ends on `next` (or /).
 */
export async function signUp(
  page: Page,
  phone: string,
  options: { name?: string; next?: string | null } = {},
): Promise<void> {
  const email = emailFor(phone);
  const since = new Date();
  await page.goto(
    `${WEB_URL}/signup${options.next ? `?next=${encodeURIComponent(options.next)}` : ""}`,
  );
  await page.getByRole("radio", { name: en("signup.tenantShort") }).click();
  await page.getByLabel(en("signup.name")).fill(options.name ?? "E2E Tenant");
  await page.getByLabel(en("auth.emailLabel")).fill(email);
  await page.getByLabel(en("login.phone")).fill(phone.replace(/^\+91/, ""));
  await page.getByLabel(en("password"), { exact: true }).fill(demoPassword());
  await page.getByLabel(en("signup.terms")).check();
  await page.getByRole("button", { name: en("signup.create") }).click();
  await page.getByRole("heading", { name: en("signup.checkEmail") }).waitFor();
  existingAccounts.add(phone);
  await verifyEmail(email, since);
  await page.getByRole("button", { name: en("signup.continue") }).click();
  await page.waitForURL((u) => u.pathname !== "/signup");
}

/**
 * Signs up through the API (name, email, mobile, the demo password, terms) and opens the verify link: an account
 * with a verified email that logs in with `logIn(page, url, phone, { email })`.
 */
export async function apiSignUp(phone: string, email: string, name: string): Promise<void> {
  const since = new Date();
  const r = await fetch(`${API_URL}/v1/auth/signup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name,
      email,
      phone,
      password: demoPassword(),
      accept_terms: true,
      language: "en",
      client: "web",
    }),
  });
  if (!r.ok) throw new Error(`Sign-up refused: ${r.status}`);
  existingAccounts.add(phone);
  await verifyEmail(email, since);
}

/** Opens the verify link emailed to `email` after `since` (through the API, as the verify-email page does). */
export async function verifyEmail(email: string, since: Date): Promise<void> {
  const { link, text } = await emailFromMailpit(email, since, "Verify your email");
  const token = link ? new URL(link).searchParams.get("token") : null;
  if (!token) throw new Error(`No verify link in the email to ${email}: ${text.slice(0, 300)}`);
  const r = await fetch(`${API_URL}/v1/auth/email/verify-link`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token }),
  });
  if (!r.ok) throw new Error(`Verify link refused: ${r.status}`);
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
 * Opens a choice in one of our dropdowns (the Select component: a combobox button and a listbox of options, a bottom
 * sheet on phones) and picks `optionName`.
 */
export async function chooseOption(trigger: Locator, optionName: string | RegExp): Promise<void> {
  const page = trigger.page();
  // A page that refreshes just then (e.g. Today after the header switch) remounts the control and closes its list:
  // open it again and retry, as a person would.
  for (let attempt = 1; ; attempt++) {
    if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click();
    try {
      await page.getByRole("option", { name: optionName }).first().click({ timeout: 10_000 });
      return;
    } catch (e) {
      if (attempt === 3) throw e;
    }
  }
}

/**
 * Picks a day (ISO, YYYY-MM-DD) in our calendar popover: opens the date field, pages with "Next month" until the
 * day's button (data-day) shows, and clicks it.
 */
export async function pickDate(page: Page, trigger: Locator, iso: string): Promise<void> {
  await trigger.click();
  const day = page.locator(`button[data-day="${iso}"]`);
  const next = page.getByRole("button", { name: en("date.nextMonth") });
  for (let i = 0; i < 36 && !(await day.isVisible()); i++) await next.click();
  await day.click();
}

/**
 * Opens an owner-console page for the PG called `pgName` (picked in the PG switcher). Today shows every property
 * unless filtered, so for Today the filter is set to that PG too.
 */
export async function openOwnerPage(page: Page, path: string, pgName: string): Promise<void> {
  await page.goto(`${WEB_URL}${path}`, { waitUntil: "networkidle" });
  const switcher = page.getByLabel(en("oc.switchProperty"));
  if ((await switcher.count()) && !(await switcher.innerText()).includes(pgName)) {
    await chooseOption(switcher, new RegExp(pgName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    // Today (all properties) does not name the PG in its heading; its filter is set below.
    if (path !== "/owner")
      await expect(page.getByRole("heading", { level: 1 }).locator("..")).toContainText(pgName);
    await page.waitForLoadState("networkidle");
  }
  if (path === "/owner") {
    const filter = page.getByLabel(en("today.showProperties"));
    if (await filter.count()) {
      await chooseOption(filter, pgName);
      await page.waitForLoadState("networkidle");
    }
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

/** Women-only places ask the tenant to confirm before a request goes; tick it when it is shown. */
export async function confirmWomenOnly(page: Page): Promise<void> {
  const box = page.getByLabel(en("request.womenOnly"));
  if (await box.count()) await box.check();
}

/** Below 768px the search bar folds into one summary row (the chips stay visible); open it. */
export async function openPhoneFilters(page: Page): Promise<void> {
  await page.getByTestId("search-summary").click();
}
