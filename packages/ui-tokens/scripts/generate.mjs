// Generates src/generated/theme.css (Tailwind v4 @theme for web/admin) and src/generated/tokens.ts
// (typed object for mobile and TS code) from src/tokens.json. Output is committed; CI checks it.
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("../src/", import.meta.url);
const t = JSON.parse(readFileSync(new URL("tokens.json", root), "utf8"));
const header = "Generated from src/tokens.json by scripts/generate.mjs. Do not edit.";

const css = [`/* ${header} */`, "@theme {"];
for (const [k, v] of Object.entries(t.color)) css.push(`  --color-${k}: ${v};`);
for (const [k, v] of Object.entries(t.radius)) css.push(`  --radius-${k}: ${v};`);
for (const [k, [size, lh]] of Object.entries(t.fontSize)) {
  css.push(`  --text-${k}: ${size};`, `  --text-${k}--line-height: ${lh};`);
}
css.push(
  `  --font-sans: var(--font-inter), "${t.fontFamily.sans}", var(--font-noto-telugu), "${t.fontFamily.telugu}", system-ui, sans-serif;`,
);
css.push(
  `  --font-telugu: var(--font-noto-telugu), "${t.fontFamily.telugu}", var(--font-inter), sans-serif;`,
);
css.push("}", "");
writeFileSync(new URL("generated/theme.css", root), css.join("\n"));

const px = (s) => Number(String(s).replace("px", ""));
const ts = {
  color: t.color,
  radius: Object.fromEntries(Object.entries(t.radius).map(([k, v]) => [k, px(v)])),
  fontSize: Object.fromEntries(
    Object.entries(t.fontSize).map(([k, [s, lh]]) => [k, { size: px(s), lineHeight: Number(lh) }]),
  ),
  fontFamily: t.fontFamily,
  lineHeight: { telugu: Number(t.lineHeight.telugu) },
  minFontSize: px(t.minFontSize),
  touchTarget: px(t.touchTarget),
};
writeFileSync(
  new URL("generated/tokens.ts", root),
  `// ${header}\nexport const tokens = ${JSON.stringify(ts, null, 2)} as const;\n\nexport type Tokens = typeof tokens;\n`,
);
console.log("ui-tokens: wrote src/generated/theme.css and src/generated/tokens.ts");
