// Generates src/generated/theme.css (Tailwind v4 theme, @font-face, type utilities for web/admin) and
// src/generated/tokens.ts (typed object for mobile and TS code) from src/tokens.json. Output is
// committed; CI checks it is in sync.
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("../src/", import.meta.url);
const t = JSON.parse(readFileSync(new URL("tokens.json", root), "utf8"));
const header = "Generated from src/tokens.json by scripts/generate.mjs. Do not edit.";
const px = (s) => Number(String(s).replace("px", ""));

// Self-hosted fonts (fonts/web, built by scripts/build_fonts.py from the OFL sources): Baloo 2 (headings)
// and Hind (body) for Latin; Baloo Tammudu 2 and Hind Guntur for Telugu, which only download when Telugu
// text is on the page (unicode-range). The CSP allows fonts from 'self' only: never link a font CDN.
const TELUGU_RANGE = "U+0C00-0C7F, U+200C-200D, U+25CC";
// Noto Sans Devanagari (Hindi, one variable file for body and headings) downloads only for Devanagari text.
const DEVANAGARI_RANGE = "U+0900-097F";
const faces = [
  ["Noto Sans Devanagari", "NotoSansDevanagari", "400 700", DEVANAGARI_RANGE],
  ["Baloo 2", "Baloo2", "600 700", null],
  ["Baloo Tammudu 2", "BalooTammudu2", "600 700", TELUGU_RANGE],
  ...[400, 500, 600, 700].flatMap((w) => [
    ["Hind", `Hind-${w}`, String(w), null],
    ["Hind Guntur", `HindGuntur-${w}`, String(w), TELUGU_RANGE],
  ]),
];

const css = [`/* ${header} */`, ""];
for (const [family, file, weight, range] of faces) {
  css.push(
    "@font-face {",
    `  font-family: "${family}";`,
    `  src: url("../../fonts/web/${file}.woff2") format("woff2");`,
    `  font-weight: ${weight};`,
    "  font-style: normal;",
    "  font-display: swap;",
    ...(range ? [`  unicode-range: ${range};`] : []),
    "}",
  );
}

css.push(
  "",
  "@theme {",
  "  --color-*: initial;",
  "  --color-white: #FFFFFF;",
  "  --color-transparent: transparent;",
  "  --color-current: currentColor;",
);
for (const [k, v] of Object.entries(t.color)) css.push(`  --color-${k}: ${v};`);
for (const [k, v] of Object.entries(t.radius)) css.push(`  --radius-${k}: ${v};`);
css.push("  --shadow-*: initial;");
for (const [k, v] of Object.entries(t.shadow)) css.push(`  --shadow-${k}: ${v};`);
css.push(`  --font-heading: ${t.fontFamily.heading};`, `  --font-body: ${t.fontFamily.body};`);
css.push(`  --font-sans: ${t.fontFamily.body};`);
// Text roles: rem sizes, fluid (clamp) for headings and lead, so browser zoom and the OS text size work.
css.push("  --text-*: initial;");
for (const [k, v] of Object.entries(t.type)) {
  if (v.heading) continue;
  css.push(`  --text-${k}: var(--nv-${k}-size);`, `  --text-${k}--line-height: ${v.lineHeight};`);
  if (v.weight) css.push(`  --text-${k}--font-weight: ${v.weight};`);
}
const L = t.layout;
css.push(`  --container-page: ${L.container};`);
css.push(`  --breakpoint-md: ${L.desktopFrom};`);
// Layout lengths as spacing tokens: h-header, top-header, gap-section, min-h-hero.
css.push("  --spacing-header: var(--nv-header-h);");
css.push(`  --spacing-section: ${L.sectionGap};`);
css.push(`  --spacing-hero: ${L.hero};`);
css.push(`  --spacing-gutter: ${L.gutter};`);
css.push("}", "");

css.push("@layer base {", "  :root {");
for (const [k, v] of Object.entries(t.type)) css.push(`    --nv-${k}-size: ${v.size};`);
css.push(
  `    --nv-header-h: ${L.header.phone};`,
  "  }",
  `  @media (min-width: ${L.desktopFrom}) {`,
  `    :root { --nv-header-h: ${L.header.laptop}; }`,
  "  }",
  `  @media ${L.wideFrom} {`,
  `    :root { --nv-header-h: ${L.header.wide}; }`,
  "  }",
  "}",
  "",
);

// Headings: one utility per level (family, weight, tracking, size, line height).
for (const [k, v] of Object.entries(t.type)) {
  if (!v.heading) continue;
  css.push(
    `@utility type-${k} {`,
    "  font-family: var(--font-heading);",
    `  font-weight: ${v.weight ?? t.headingWeight};`,
    `  letter-spacing: ${v.tracking ?? t.headingTracking};`,
    `  font-size: var(--nv-${k}-size);`,
    `  line-height: ${v.lineHeight};`,
    "}",
  );
}
// The page container: max 80rem, fluid side padding (1rem on phones up to 3.5rem on wide screens).
css.push(
  "@utility page {",
  "  width: 100%;",
  `  max-width: ${L.container};`,
  "  margin-inline: auto;",
  `  padding-inline: ${L.gutter};`,
  "}",
  // Card grids: as many columns as fit at 17rem each (1 on phones, 2 on tablets, 3-4 on wide screens).
  // grid-cards keeps empty columns (results); grid-cards-fit stretches a short row (home, 3 cards).
  "@utility grid-cards {",
  `  grid-template-columns: repeat(auto-fill, minmax(min(${L.cardMin}, 100%), 1fr));`,
  "}",
  "@utility grid-cards-fit {",
  `  grid-template-columns: repeat(auto-fit, minmax(min(${L.cardMin}, 100%), 1fr));`,
  "}",
  // The full header nav needs this much width; below it the header shows the menu button.
  "@custom-variant nav (@media (min-width: " + L.navFrom + "));",
  "",
);
writeFileSync(new URL("generated/theme.css", root), css.join("\n"));

// Mobile: React Native uses the phone sizes in px (scaled by the device font setting, up to maxFontScale) and one static font file per weight
// (apps/mobile/assets/fonts, loaded with expo-font under these names).
const ts = {
  color: t.color,
  radius: Object.fromEntries(Object.entries(t.radius).map(([k, v]) => [k, px(v)])),
  type: Object.fromEntries(
    Object.entries(t.type).map(([k, v]) => [
      k,
      {
        size: v.app[0],
        lineHeight: v.app[1],
        web: v.size,
        webLineHeight: v.lineHeight,
        maxSize: v.max,
        heading: !!v.heading,
        ...(v.weight ? { weight: v.weight } : {}),
      },
    ]),
  ),
  fontFamily: t.fontFamily,
  mobileFonts: {
    body: {
      regular: "Hind-Regular",
      medium: "Hind-Medium",
      semibold: "Hind-SemiBold",
      bold: "Hind-Bold",
    },
    telugu: {
      regular: "HindGuntur-Regular",
      medium: "HindGuntur-Medium",
      semibold: "HindGuntur-SemiBold",
      bold: "HindGuntur-Bold",
    },
    hindi: {
      regular: "NotoSansDevanagari-Regular",
      medium: "NotoSansDevanagari-Medium",
      semibold: "NotoSansDevanagari-SemiBold",
      bold: "NotoSansDevanagari-Bold",
    },
    heading: { semibold: "Baloo2-SemiBold", bold: "Baloo2-Bold" },
    // Telugu headings on the phone use Hind Guntur: Android drops the virama (్) when it draws Baloo
    // Tammudu 2 ("లాగిన" for "లాగిన్"); the web draws it correctly and keeps it (--font-heading).
    teluguHeading: { semibold: "HindGuntur-SemiBold", bold: "HindGuntur-Bold" },
  },
  headingWeight: t.headingWeight,
  headingTracking: parseFloat(t.headingTracking),
  lineHeight: { telugu: Number(t.lineHeight.telugu), hindi: Number(t.lineHeight.hindi) },
  layout: {
    gutterMobile: px(t.layout.gutterApp),
    grid: px(t.layout.grid),
  },
  maxFontScale: t.maxFontScale,
  // Phone type scales with the screen width: 1x at refWidth dp, down to minFactor on narrower screens, up to
  // each role's maxSize / size on wider ones (apps/mobile/src/type-core.ts widthFactor).
  appScale: t.appScale,
  minFontSize: px(t.minFontSize),
  touchTarget: px(t.touchTarget),
};
writeFileSync(
  new URL("generated/tokens.ts", root),
  `// ${header}\nexport const tokens = ${JSON.stringify(ts, null, 2)} as const;\n\nexport type Tokens = typeof tokens;\nexport type TextRole = keyof Tokens["type"];\n`,
);
console.log("ui-tokens: wrote src/generated/theme.css and src/generated/tokens.ts");
