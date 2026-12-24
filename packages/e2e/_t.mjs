import { chromium } from "@playwright/test";
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 2 });
await ctx.addCookies([{ name: "nivasgo-locale", value: "te", url: "http://localhost:3200" }]);
const p = await ctx.newPage();
await p.goto("http://localhost:3200/search?city=hyderabad", { waitUntil: "networkidle" });
await p.screenshot({ path: process.argv[2], type: "jpeg", quality: 60 });
await b.close();
