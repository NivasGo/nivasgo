import { chromium } from "@playwright/test";
const [out, slug] = process.argv.slice(2);
const sizes = { w360: [360, 640], w412: [412, 915], w768: [768, 1024], w1366: [1366, 768] };
const pages = { home: "/", search: "/search?city=hyderabad", listing: `/listing/${slug}` };
const b = await chromium.launch();
for (const lang of ["en", "te"]) for (const [sn, [w, h]] of Object.entries(sizes)) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
  await ctx.addCookies([{ name: "nivasgo-locale", value: lang, url: "http://localhost:3200" }]);
  const p = await ctx.newPage();
  for (const [pn, path] of Object.entries(pages)) {
    await p.goto("http://localhost:3200" + path, { waitUntil: "networkidle" });
    await p.waitForTimeout(500);
    const over = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    if (over) console.log("OVERFLOW", pn, sn, lang);
    await p.screenshot({ path: `${out}/after-web-${pn}-${sn}-${lang}.jpg`, type: "jpeg", quality: 60 });
  }
  await ctx.close();
}
await b.close();
