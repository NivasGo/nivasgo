import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, type BrowserContext, type Page } from "@playwright/test";
import { generate } from "otplib";
import {
  ADMIN_URL,
  SEED_OWNER_PHONE,
  WEB_URL,
  bootstrapAccount,
  clearRateLimits,
  randomPhone,
} from "../stack";
import { en, logIn, useEnglish } from "../tests/helpers";

// Fluid-layout check of every web and admin page, in English and Telugu, at phone to monitor widths plus the two
// widths a 200% browser zoom gives (1366 -> 683, 1920 -> 960 CSS px). Nothing fails: problems are written to
// .shots/fluid/<area>-<locale>.json and printed. Routes come from a seed list plus the links found on each page
// (one per route pattern). Screenshots: FLUID_SHOTS=<dir under docs/qa> FLUID_PAGES="/,/search" (widths 320, 390,
// 1366 and 683).
//   pnpm exec playwright test -c playwright.shots.config.ts fluid.shots.ts --workers=4

test.describe.configure({ mode: "parallel" });

const WIDTHS: [string, number, number][] = [
  ["320", 320, 700],
  ["360", 360, 780],
  ["390", 390, 844],
  ["768", 768, 1024],
  ["1024", 1024, 768],
  ["1366", 1366, 768],
  ["1920", 1920, 1080],
  ["zoom200-1366", 683, 384],
  ["zoom200-1920", 960, 540],
];
const SHOT_WIDTHS = ["320", "390", "1366", "zoom200-1366"];
const outDir = fileURLToPath(new URL("../.shots/fluid/", import.meta.url));
mkdirSync(outDir, { recursive: true });
const shotDir = process.env.FLUID_SHOTS
  ? fileURLToPath(new URL(`../../../docs/qa/${process.env.FLUID_SHOTS}/`, import.meta.url))
  : null;
if (shotDir) mkdirSync(shotDir, { recursive: true });
const only = process.env.FLUID_PAGES?.split(",");

// Route patterns (apps/*/src/app); "*" is a dynamic segment.
const WEB_PATTERNS =
  `/ /account /app /app/confirm /bookings /co-living/* /complaints /complaints/* /contact
/delete-account /forgot-password /guest/confirm /help /help/* /hostels/* /i/* /legal/grievance /legal/* /list-your-pg
/listing/* /listing/*/request /listing/*/reviews /login /owners /owners/pricing /pay/simulated/* /pay/* /pay/*/upi
/payment/choose /payment/upi/* /payment/*/checkout /payment/* /pg/* /pg/*/* /pg/*/*/* /pgs/* /places/* /r/*
/reset-password /reviews /reviews/new/* /safety /search /shortlist /signup /student-housing/* /transparency
/verify-email /owner /owner/account /owner/beds /owner/billing /owner/book /owner/book/add /owner/book/bills
/owner/book/cash /owner/book/categories /owner/book/claims /owner/book/deposits /owner/book/entries/*
/owner/book/reports /owner/complaints /owner/complaints/* /owner/compliance /owner/listing
/owner/listing/check-crops /owner/login /owner/meter-readings /owner/money /owner/more /owner/move-in
/owner/move-out/* /owner/payments /owner/payments/confirm-change /owner/payments/settings /owner/payments/upi
/owner/properties/new /owner/reports /owner/requests /owner/residents /owner/reviews /owner/rooms /owner/signup
/owner/staff /owner/staff/* /owner/tasks /owner/team /owner/verify`.split(/\s+/);
const ADMIN_PATTERNS =
  `/ /audit /authority /authority/requests /authority/requests/* /authority-orgs
/authority-requests /bookings /dashboard /finance /flags /integrations /listings /login /mfa/enroll /mfa/verify
/photos /pricing /pricing/check /pricing/rules /pricing/rules/new /pricing/rules/* /reviews /sms-usage /support
/templates /users /verification`.split(/\s+/);

/** The most literal pattern that matches a path. */
function patternOf(path: string, patterns: string[]): string | null {
  const parts = path.split("/");
  let best: string | null = null;
  let score = -1;
  for (const p of patterns) {
    const pp = p.split("/");
    if (pp.length !== parts.length) continue;
    if (!pp.every((s, i) => (s === "*" ? parts[i] !== "" : s === parts[i]))) continue;
    const literal = pp.filter((s) => s !== "*").length;
    if (literal > score) [best, score] = [p, literal];
  }
  return best;
}

const isStatic = (p: string) => !p.includes("*");

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
  await page.evaluate(() => document.fonts.ready).catch(() => undefined);
}

function audit(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    const selector = (el: Element) => {
      const bits: string[] = [];
      for (let e: Element | null = el; e && e !== document.body && bits.length < 3;) {
        const cls = (e.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).slice(0, 4);
        bits.unshift(e.tagName.toLowerCase() + cls.map((c) => `.${c}`).join(""));
        e = e.parentElement;
      }
      const text = (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
      return `${bits.join(" > ")} "${text}"`;
    };
    const shown = (el: Element) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width <= 1 || r.height <= 1 || cs.visibility === "hidden") return false;
      // Closed <details> and other content-visibility boxes still have rects; they are not on screen.
      if (!el.checkVisibility()) return false;
      if (el.closest("dialog:not([open]), [hidden], .sr-only, nextjs-portal, [inert]"))
        return false;
      for (let e: Element | null = el; e; e = e.parentElement)
        if (getComputedStyle(e).opacity === "0") return false;
      return true;
    };
    const scroller = (el: Element) => {
      for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
        const x = getComputedStyle(e).overflowX;
        if (x === "auto" || x === "scroll") return true;
      }
      return false;
    };
    const ownText = (el: Element) =>
      [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim());

    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth + 1) {
      let worst: Element | null = null;
      let right = root.clientWidth;
      for (const el of document.body.querySelectorAll("*")) {
        const r = el.getBoundingClientRect();
        if (r.right > right + 1 && shown(el) && !scroller(el)) [worst, right] = [el, r.right];
      }
      out.push(
        `page wider than viewport (${root.scrollWidth}/${root.clientWidth}) ${worst ? selector(worst) : ""}`,
      );
    }

    type Box = { el: Element; r: DOMRect };
    const boxes: Box[] = [];
    for (const el of document.body.querySelectorAll("*")) {
      if (["OPTION", "SCRIPT", "STYLE", "SVG"].includes(el.tagName.toUpperCase())) continue;
      if (!shown(el)) continue;
      const cs = getComputedStyle(el);
      const hidesX = cs.overflowX === "hidden" || cs.overflowX === "clip";
      const hidesY = cs.overflowY === "hidden" || cs.overflowY === "clip";
      const text = (el.textContent ?? "").trim();
      const field = ["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName);
      // The owner header's property name is one line by design; the full name is in its menu.
      if (text && !field && !el.closest("[data-testid=property-switcher]")) {
        // Clipped: content bigger than a box that hides it (a text node has to be what is cut).
        const cut = (axis: "x" | "y") => {
          const box = el.getBoundingClientRect();
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const parent = n.parentElement;
            if (!n.textContent?.trim() || !parent || !shown(parent)) continue;
            const range = document.createRange();
            range.selectNodeContents(n);
            for (const r of range.getClientRects()) {
              if (axis === "x" && (r.right > box.right + 2 || r.left < box.left - 2)) return true;
              // Vertical: more than a few px of a line gone (line boxes overhang glyphs slightly).
              if (axis === "y" && (r.bottom > box.bottom + 4 || r.top < box.top - 4)) return true;
            }
          }
          return false;
        };
        if (hidesX && el.scrollWidth > el.clientWidth + 1 && cut("x"))
          out.push(`clipped sideways: ${selector(el)}`);
        if (hidesY && el.scrollHeight > el.clientHeight + 4 && cut("y"))
          out.push(`clipped vertically: ${selector(el)}`);
      }
      // A button, chip or link whose label spills out of it.
      if (
        (el.tagName === "BUTTON" || (el.tagName === "A" && cs.display !== "inline")) &&
        text &&
        !hidesX &&
        el.scrollWidth > el.clientWidth + 2 &&
        cs.overflowX === "visible"
      ) {
        const box = el.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(el);
        const r = range.getBoundingClientRect();
        if (r.right > box.right + 2 || r.left < box.left - 2)
          out.push(`label spills out: ${selector(el)}`);
      }
      if (!ownText(el)) continue;
      // Hard-coded sizes: every computed size should be one of the type tokens.
      const px = parseFloat(cs.fontSize);
      if (px < 12.99) out.push(`text ${px}px (min 13): ${selector(el)}`);
      // Overlap candidates: visible text not floating over the page by design.
      let floating = false;
      let clip = { l: -1e9, t: -1e9, r: 1e9, b: 1e9 };
      for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) {
        const s = getComputedStyle(e);
        if (s.position === "fixed" || s.position === "sticky") floating = true;
        if (s.overflowX !== "visible" || s.overflowY !== "visible") {
          const r = e.getBoundingClientRect();
          clip = {
            l: Math.max(clip.l, r.left),
            t: Math.max(clip.t, r.top),
            r: Math.min(clip.r, r.right),
            b: Math.min(clip.b, r.bottom),
          };
        }
      }
      if (floating) continue;
      for (const n of el.childNodes) {
        if (n.nodeType !== 3 || !n.textContent?.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        for (const r of range.getClientRects()) {
          const l = Math.max(r.left, clip.l);
          const t = Math.max(r.top, clip.t);
          const w = Math.min(r.right, clip.r) - l;
          const h = Math.min(r.bottom, clip.b) - t;
          if (w > 2 && h > 2) boxes.push({ el, r: new DOMRect(l, t, w, h) });
        }
      }
    }
    for (const { el, r } of boxes)
      if ((r.right > vw + 2 || r.left < -2) && !scroller(el))
        out.push(`text outside the screen: ${selector(el)}`);
    boxes.sort((a, b) => a.r.top - b.r.top);
    for (let i = 0; i < boxes.length; i++) {
      const a = boxes[i]!;
      for (let j = i + 1; j < boxes.length && boxes[j]!.r.top < a.r.bottom; j++) {
        const b = boxes[j]!;
        if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (x > 3 && y > 0.4 * Math.min(a.r.height, b.r.height))
          out.push(`overlap: ${selector(a.el)} WITH ${selector(b.el)}`);
      }
    }
    return [...new Set(out)].slice(0, 25);
  });
}

type Result = { page: string; url: string; width: string; problems: string[] };

async function walk(
  page: Page,
  base: string,
  patterns: string[],
  seeds: string[],
  name: string,
  locale: string,
  accept: (pattern: string) => boolean,
): Promise<void> {
  const queue = new Map<string, string>();
  const add = (href: string) => {
    let url: URL;
    try {
      url = new URL(href, base);
    } catch {
      return;
    }
    if (url.origin !== new URL(base).origin) return;
    const pattern = patternOf(url.pathname, patterns);
    if (pattern && accept(pattern) && !queue.has(pattern))
      queue.set(pattern, url.pathname + url.search);
  };
  for (const s of seeds) add(s);
  for (const p of patterns.filter(isStatic)) add(p);
  const results: Result[] = [];
  const visited: string[] = [];
  // A Map iterates entries added while it is being walked, so links found on a page are visited too.
  for (const [pattern, path] of queue) {
    try {
      await page.setViewportSize({ width: 1366, height: 768 });
      const res = await page.goto(base + path, { timeout: 90_000 });
      await settle(page);
      for (const href of await page.$$eval("a[href]", (as) =>
        as.map((a) => a.getAttribute("href")!),
      ))
        add(href);
      const at = new URL(page.url()).pathname;
      visited.push(
        `${res?.status() ?? "?"} ${path}${at === path.split("?")[0] ? "" : ` -> ${at}`}`,
      );
      if (only && !only.includes(pattern)) continue;
      for (const [label, width, height] of WIDTHS) {
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(150);
        const problems = await audit(page);
        results.push({ page: pattern, url: path, width: label, problems });
        if (shotDir && only && SHOT_WIDTHS.includes(label)) {
          const slug = pattern.replace(/[*]/g, "x").replace(/\W+/g, "-").replace(/^-|-$/g, "");
          await page.screenshot({
            path: `${shotDir}${process.env.FLUID_TAG ?? "after"}-${name}-${slug || "home"}-${locale}-${label}.png`,
            fullPage: false,
            animations: "disabled",
          });
        }
      }
    } catch (e) {
      visited.push(`ERROR ${path}: ${String(e).split("\n")[0]}`);
    }
  }
  const missing = patterns.filter((p) => accept(p) && !queue.has(p));
  writeFileSync(
    `${outDir}${name}-${locale}.json`,
    JSON.stringify({ visited, missing, results }, null, 1),
  );
  const bad = results.filter((r) => r.problems.length);
  console.log(
    `[${name} ${locale}] ${visited.length} pages, ${results.length} checks, ${bad.length} with problems; no link to: ${missing.join(" ")}`,
  );
}

async function localeCookie(context: BrowserContext, locale: string): Promise<void> {
  await context.addCookies([
    { name: "nivasgo-locale", value: locale, url: WEB_URL },
    { name: "nivasgo-admin-locale", value: locale, url: ADMIN_URL },
  ]);
}

const SEEDS = [
  "/search?city=hyderabad&q=Gachibowli",
  "/pg/hyderabad",
  "/pg/hyderabad/gachibowli",
  "/pg/hyderabad/gachibowli/women",
  "/hostels/hyderabad",
  "/co-living/hyderabad",
  "/pgs/hyderabad",
  "/places/hyderabad",
  "/student-housing/hyderabad",
  "/i/not-a-real-token",
  "/r/BK-0000",
  "/pay/not-a-real-token",
  "/pay/not-a-real-token/upi",
  "/legal/privacy",
  "/legal/terms",
  "/legal/refunds",
];

for (const locale of ["en", "te"]) {
  test(`public ${locale}`, async ({ page, context }) => {
    test.setTimeout(900_000);
    await localeCookie(context, locale);
    await walk(
      page,
      WEB_URL,
      WEB_PATTERNS,
      SEEDS,
      "public",
      locale,
      (p) => !p.startsWith("/owner/") && p !== "/owner",
    );
  });

  test(`tenant ${locale}`, async ({ page, context }) => {
    test.setTimeout(900_000);
    clearRateLimits();
    await useEnglish(context);
    await logIn(page, WEB_URL, "+919000019997");
    await localeCookie(context, locale);
    const seeds = [
      "/search?city=hyderabad&q=Gachibowli",
      "/account",
      "/bookings",
      "/complaints",
      "/shortlist",
      "/reviews",
    ];
    await walk(page, WEB_URL, WEB_PATTERNS, seeds, "tenant", locale, (p) =>
      /^\/($|account|bookings|complaints|listing|payment|reviews|shortlist|search|help\/?$)/.test(
        p,
      ),
    );
  });

  test(`owner ${locale}`, async ({ page, context }) => {
    test.setTimeout(900_000);
    clearRateLimits();
    await useEnglish(context);
    await logIn(page, WEB_URL, SEED_OWNER_PHONE);
    await localeCookie(context, locale);
    await walk(page, WEB_URL, WEB_PATTERNS, ["/owner"], "owner", locale, (p) =>
      /^\/owner($|\/)/.test(p),
    );
  });

  test(`admin ${locale}`, async ({ page, context }) => {
    test.setTimeout(900_000);
    clearRateLimits();
    await useEnglish(context);
    // The two screens before a session.
    await localeCookie(context, locale);
    await walk(page, ADMIN_URL, ADMIN_PATTERNS, [], "admin-out", locale, (p) => p === "/login");
    await localeCookie(context, "en");
    const phone = randomPhone();
    bootstrapAccount("--admin", "--owner", "Fluid Admin", "--phone", phone, "--language", "en");
    await logIn(page, ADMIN_URL, phone);
    await page.waitForURL(/\/mfa\/enroll/);
    await localeCookie(context, locale);
    await walk(
      page,
      ADMIN_URL,
      ADMIN_PATTERNS,
      [],
      "admin-enrol",
      locale,
      (p) => p === "/mfa/enroll",
    );
    await localeCookie(context, "en");
    await page.goto(`${ADMIN_URL}/mfa/enroll`);
    await page.getByRole("button", { name: en("mfa.start") }).click();
    const secret = (await page.locator("code").first().innerText()).replace(/\s/g, "");
    await page.getByLabel(en("login.code")).fill(await generate({ secret }));
    await page.getByTestId("recovery-codes").waitFor();
    await page.getByRole("button", { name: en("mfa.continue") }).click();
    await page.waitForURL(/\/dashboard/);
    await localeCookie(context, locale);
    await walk(
      page,
      ADMIN_URL,
      ADMIN_PATTERNS,
      ["/dashboard"],
      "admin",
      locale,
      (p) => p !== "/login" && !p.startsWith("/mfa"),
    );
  });
}
