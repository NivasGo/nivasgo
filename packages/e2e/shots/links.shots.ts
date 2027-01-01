import { test } from "@playwright/test";
import { MAILPIT_URL, WEB_URL, clearRateLimits, compose, randomPhone } from "../stack";
import { demoPassword, en, useEnglish } from "../tests/helpers";

// Every link on every public page (no login), then every public form sent once. Nothing fails: results are
// printed. pnpm exec playwright test -c playwright.shots.config.ts links.shots.ts

const SEEDS = [
  "/",
  "/search?city=hyderabad&q=Gachibowli",
  "/owners",
  "/owners/pricing",
  "/list-your-pg",
  "/help",
  "/safety",
  "/transparency",
  "/contact",
  "/app",
  "/login",
  "/signup",
  "/legal/grievance",
  "/delete-account",
];
/** One page per route is enough for the long lists (listings, places, help articles are all followed). */
const key = (u: URL) =>
  u.pathname.replace(/^\/(search|login|signup)$/, "/$1") +
  (u.pathname === "/search" ? "" : u.search);

test("links", async ({ page, context }) => {
  test.setTimeout(900_000);
  await useEnglish(context);
  const base = new URL(WEB_URL).origin;
  const queue = new Map<string, string>(); // path -> page that links to it
  const external = new Map<string, string>();
  for (const s of SEEDS) queue.set(s, "(seed)");
  const bad: string[] = [];
  let pages = 0;
  for (const [path, from] of queue) {
    if (pages >= 250) break;
    pages++;
    const res = await page.goto(base + path, { timeout: 90_000 }).catch(() => null);
    const status = res?.status() ?? 0;
    // A file download (a calendar, a PDF) has no response to navigate to: ask for it instead.
    const real = status || (await page.request.get(base + path).then((r) => r.status()));
    if (real >= 400) bad.push(`${real} ${path} (linked from ${from})`);
    if (!status) continue;
    const links = await page.$$eval("a[href]", (as) => as.map((a) => a.getAttribute("href")!));
    for (const href of links) {
      if (/^(mailto|tel|upi|whatsapp):/.test(href)) continue;
      const url = new URL(href, page.url());
      if (url.origin !== base) {
        if (!external.has(url.href)) external.set(url.href, path);
      } else if (url.hash && url.pathname === new URL(page.url()).pathname) {
        const found = await page.evaluate(
          (id) => !!document.getElementById(id),
          decodeURIComponent(url.hash.slice(1)),
        );
        if (!found) bad.push(`missing anchor ${url.pathname}${url.hash} (on ${path})`);
      } else if (!queue.has(key(url))) queue.set(key(url), path);
    }
    const dead = await page.$$eval("a", (as) =>
      as.filter((a) => ["", "#", null].includes(a.getAttribute("href"))).map((a) => a.textContent),
    );
    if (dead.length) bad.push(`links without a target on ${path}: ${dead.join(" | ")}`);
  }
  console.log(`[links] ${pages} internal pages, ${external.size} external links`);
  for (const [url, from] of external) {
    const r = await page.request.get(url, { timeout: 30_000 }).catch((e) => String(e));
    console.log(
      `[external] ${typeof r === "string" ? r.split("\n")[0] : r.status()} ${url} (${from})`,
    );
  }
  console.log(`[links] broken: ${bad.length}\n${bad.join("\n")}`);
});

async function mailed(address: string): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const list = (await (await fetch(`${MAILPIT_URL}/api/v1/messages?limit=50`)).json()) as {
      messages: { Subject: string; To?: { Address: string }[] }[];
    };
    const hit = list.messages.find((m) => m.To?.some((t) => t.Address.toLowerCase() === address));
    if (hit) return hit.Subject;
    await new Promise((r) => setTimeout(r, 500));
  }
  return "NO MAIL";
}

test("forms", async ({ page, context }) => {
  test.setTimeout(600_000);
  clearRateLimits();
  await useEnglish(context);
  const run = Date.now();
  const attempt = async (name: string, fn: () => Promise<string>) => {
    try {
      console.log(`[form] OK ${name}: ${(await fn()).replace(/\s+/g, " ").slice(0, 160)}`);
    } catch (e) {
      console.log(`[form] FAIL ${name}: ${String(e).split("\n").slice(0, 3).join(" ")}`);
    }
  };
  const main = () => page.locator("main");

  for (const [name, path, scope] of [
    ["contact", "/contact", "main"],
    ["grievance", "/legal/grievance", "#complaint"],
  ] as const) {
    await attempt(name, async () => {
      const email = `${name}-${run}@example.com`;
      await page.goto(WEB_URL + path);
      const form = page.locator(scope);
      await form.getByLabel(en("contact.name")).fill("Priya Reddy");
      await form.getByLabel(en("contact.contact")).fill(email);
      await form.getByLabel(en("contact.message")).fill("Checking that this form sends, please.");
      await form.getByRole("button", { name: en("contact.send") }).click();
      const text = await form.getByRole("status").innerText();
      return `${text} / mail: ${await mailed(email)}`;
    });
  }

  await attempt("sign-up", async () => {
    const email = `signup-${run}@example.com`;
    await page.goto(`${WEB_URL}/signup`);
    await page.getByRole("radio", { name: en("signup.tenantShort") }).click();
    await page.getByLabel(en("signup.name")).fill("Form Check");
    await page.getByLabel(en("auth.emailLabel")).fill(email);
    await page.getByLabel(en("login.phone")).fill(randomPhone().slice(3));
    await page.getByLabel(en("password"), { exact: true }).fill(demoPassword());
    await page.getByLabel(en("signup.terms")).check();
    await page.getByRole("button", { name: en("signup.create") }).click();
    await page.getByRole("heading", { name: en("signup.checkEmail") }).waitFor();
    return `check-your-email screen / mail: ${await mailed(email)}`;
  });

  await context.clearCookies();
  await useEnglish(context);
  await attempt("login", async () => {
    await page.goto(`${WEB_URL}/login`);
    await page.getByLabel(en("auth.emailLabel")).fill("demo9000019997@example.com");
    await page.getByLabel(en("password"), { exact: true }).fill(demoPassword());
    await page
      .locator("form")
      .getByRole("button", { name: en("login"), exact: true })
      .click();
    await page.waitForURL((u) => u.pathname !== "/login");
    return `signed in, now on ${new URL(page.url()).pathname}`;
  });

  await context.clearCookies();
  await useEnglish(context);
  await attempt("forgot password", async () => {
    await page.goto(`${WEB_URL}/forgot-password`);
    await page.locator("main input").first().fill("demo9000019997@example.com");
    const before = Date.now();
    await page.locator("main form button[type=submit]").click();
    await page.waitForTimeout(3_000);
    return `${(await main().innerText()).slice(0, 120)} / mail: ${await mailed("demo9000019997@example.com")} (${before})`;
  });

  await attempt("owner app waitlist", async () => {
    const email = `waitlist-${run}@example.com`;
    await page.goto(`${WEB_URL}/app`);
    await page.locator("main form input:not([type=checkbox])").first().fill(email);
    for (const box of await page.locator("main form input[type=checkbox]").all()) await box.check();
    await page.locator("main form button[type=submit]").click();
    await page.waitForTimeout(3_000);
    return `${(await main().innerText()).slice(-200)} / mail: ${await mailed(email)}`;
  });

  for (const kind of ["visit", "book"] as const) {
    await attempt(`guest ${kind} request`, async () => {
      clearRateLimits();
      const email = `guest-${kind}-${run}@example.com`;
      await page.goto(`${WEB_URL}/search?city=hyderabad&q=Gachibowli`);
      const href = await page.locator('a[href^="/listing/"]').first().getAttribute("href");
      await page.goto(`${WEB_URL}${href!.split("?")[0]}/request?type=${kind}`);
      await page.getByRole("button", { name: /guest/i }).first().click();
      await page.getByLabel(en("signup.name")).fill("Guest Check");
      await page.getByLabel(en("auth.emailLabel")).fill(email);
      await page.getByLabel(en("login.phone")).fill(randomPhone().slice(3));
      for (const box of await page.locator("main input[type=checkbox]").all())
        if (await box.isVisible()) await box.check();
      if (kind === "visit")
        await page
          .locator("main button")
          .filter({ hasText: /^\d{1,2}:\d{2}/ })
          .first()
          .click();
      await page
        .locator("main button")
        .filter({ hasText: /send|schedule visit|request to book|continue/i })
        .last()
        .click();
      await page.waitForTimeout(3_000);
      return `${(await main().innerText()).slice(0, 200)} / mail: ${await mailed(email)}`;
    });
  }

  console.log(
    "[form] tickets:",
    compose(
      "db",
      "psql",
      "-U",
      "postgres",
      "-d",
      "nivasgo",
      "-qtAc",
      "SELECT count(*) FROM support_tickets",
    ).trim(),
  );
});
