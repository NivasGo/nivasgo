import { chromium } from "@playwright/test";
const b = await chromium.launch();
for (const lang of ["en","te"]) {
const ctx = await b.newContext({ viewport: { width: 360, height: 640 } });
await ctx.addCookies([{ name: "nivasgo-locale", value: lang, url: "http://localhost:3200" }]);
const p = await ctx.newPage();
await p.goto("http://localhost:3200/search?city=hyderabad", { waitUntil: "networkidle" });
const r = await p.evaluate(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; };
  const art = document.querySelector("main article");
  const bars = [...document.querySelectorAll("nav")].filter(n => getComputedStyle(n).position === "fixed");
  return { h1: box(document.querySelector("h1")), card: box(art), img: box(art.querySelector("img")), tab: bars.map(box) };
});
console.log(lang, JSON.stringify(r));
await ctx.close(); }
await b.close();
