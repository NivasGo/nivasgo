// Generates src/generated/theme.css (Tailwind v4 theme, @font-face, type utilities for web/admin) and
// src/generated/tokens.ts (typed object for mobile and TS code) from src/tokens.json. Output is
// committed; CI checks it is in sync.
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("../src/", import.meta.url);
const t = JSON.parse(readFileSync(new URL("tokens.json", root), "utf8"));
const header = "Generated from src/tokens.json by scripts/generate.mjs. Do not edit.";
const px = (s) => Number(String(s).replace("px", ""));
const round = (n) => Math.round(n * 10000) / 10000;
// A value that is `min` px on screens up to scale.from px wide and `max` px from scale.to px up, linear in between:
// CSS clamp() in rem (zoom and the OS text size still work) and the same line for the app (type-core.ts).
const { from: FROM, to: TO } = t.scale;
const fluid = (min, max) => {
  if (min === max) return `${round(min / 16)}rem`;
  const slope = (max - min) / (TO - FROM); // px per px of viewport width
  const base = min - slope * FROM;
  return `clamp(${round(min / 16)}rem, ${round(base / 16)}rem + ${round(slope * 100)}vw, ${round(max / 16)}rem)`;
};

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
// Fluid spacing (p-sp-md, gap-sp-sm) and control heights (min-h-field, h-chip): they follow the screen width.
for (const k of Object.keys(t.space)) css.push(`  --spacing-sp-${k}: var(--nv-sp-${k});`);
for (const k of Object.keys(t.control)) css.push(`  --spacing-${k}: var(--nv-control-${k});`);
css.push("}", "");

css.push("@layer base {", "  :root {");
for (const [k, v] of Object.entries(t.type))
  css.push(
    `    --nv-${k}-size: ${k === "display" ? `min(${fluid(v.min, v.max)}, 6.8vh)` : fluid(v.min, v.max)};`,
  );
for (const [k, [min, max]] of Object.entries(t.space))
  css.push(`    --nv-sp-${k}: ${fluid(min, max)};`);
for (const [k, [min, max]] of Object.entries(t.control))
  css.push(`    --nv-control-${k}: ${fluid(min, max)};`);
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
    // Telugu and Devanagari vowel signs reach above and below the letters: the Latin line height makes two lines
    // touch. Here, not in base.css, because a utility beats the base layer.
    `  &:lang(te), &:lang(hi) { line-height: ${v.indicLineHeight}; letter-spacing: 0; }`,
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
  // Form field (docs/design/README.md "Search bar, chips and fields"): the same box as a search bar segment: a small
  // muted label above the value, one height, one radius, a focus ring on the whole box.
  "@utility field-box {",
  "  position: relative;",
  "  display: flex;",
  "  flex-direction: column;",
  "  justify-content: center;",
  "  min-width: 0;",
  "  min-height: var(--nv-control-field);",
  "  gap: 0.125rem;",
  "  padding: var(--nv-sp-xs) var(--nv-sp-md);",
  "  border: 1px solid var(--color-line-input);",
  "  border-radius: var(--radius-field);",
  "  background: var(--color-surface);",
  "  &:focus-within { border-color: var(--color-ink); }",
  // The ring follows the box's radius and shows for keyboard focus only; a click into a text field (which browsers
  // always mark :focus-visible) just darkens the border. data-modality is set on <html> by InputModality.
  "  &:has(:focus-visible) { outline: 2px solid var(--color-focus); outline-offset: 2px; }",
  "  [data-modality='pointer'] &:has(:is(input, textarea):focus-visible) { outline: none; }",
  "  &[aria-invalid='true'] { border-color: var(--color-danger); }",
  "}",
  "@utility field-label {",
  "  font-size: var(--nv-label-size);",
  "  line-height: 1.2;",
  "  font-weight: 600;",
  "  color: var(--color-ink-muted);",
  "}",
  "@utility field-control {",
  "  width: 100%;",
  "  min-width: 0;",
  "  border: 0;",
  "  padding: 0;",
  "  background: transparent;",
  "  color: var(--color-ink);",
  "  font-size: var(--nv-value-size);",
  "  height: 1.75rem;",
  "  outline: none;",
  "  &:is(textarea) { height: auto; }",
  // A select draws its own small chevron (the browser's arrow is a different size on every platform).
  `  &:is(select) { appearance: none; cursor: pointer; padding-right: 1.5rem; background: url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='${t.color["ink-muted"]}' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'><path d='m6 9 6 6 6-6'/></svg>`)}") no-repeat right 0.25rem center; }`,
  "  &::placeholder { color: var(--color-ink-subtle); }",
  "  &:disabled { color: var(--color-ink-muted); }",
  "}",
  // Search bar: ONE rounded container. Segments (label above value) share a height and are split by thin dividers:
  // stacked rows on phones, two columns on tablets, one row with the Search button at its end from 64rem.
  "@utility searchbar {",
  "  --sb-r: var(--radius-search);",
  "  display: flex;",
  "  flex-direction: column;",
  "  border: 1px solid var(--color-line-input);",
  "  border-radius: var(--sb-r);",
  "  background: var(--color-surface);",
  "  @media (min-width: 64rem) { --sb-r: var(--radius-bar); flex-direction: row; align-items: center; padding: 0.25rem; }",
  "}",
  "@utility searchbar-segments {",
  "  display: grid;",
  "  grid-template-columns: minmax(0, 1fr);",
  "  > * + * { border-top: 1px solid var(--color-line); }",
  "  > :first-child { border-top-left-radius: calc(var(--sb-r) - 1px); border-top-right-radius: calc(var(--sb-r) - 1px); }",
  "  @media (min-width: 48rem) {",
  "    grid-template-columns: repeat(2, minmax(0, 1fr));",
  "    > :nth-child(2) { border-top: 0; border-top-right-radius: calc(var(--sb-r) - 1px); }",
  "    > :nth-child(even) { border-left: 1px solid var(--color-line); }",
  "    > :nth-child(odd):last-child { grid-column: span 2; }",
  "  }",
  "  @media (min-width: 64rem) {",
  "    flex: 1;",
  "    grid-template-columns: var(--sb-cols, repeat(4, minmax(0, 1fr)));",
  "    > * { border-top: 0 !important; border-radius: 0 !important; grid-column: auto !important; }",
  "    > * + * { border-left: 1px solid var(--color-line) !important; }",
  "    > :first-child { border-radius: var(--sb-r) 0 0 var(--sb-r) !important; }",
  "  }",
  "}",
  "@utility field-seg {",
  "  position: relative;",
  "  display: flex;",
  "  flex-direction: column;",
  "  justify-content: center;",
  "  min-width: 0;",
  "  min-height: var(--nv-control-field);",
  "  padding: var(--nv-sp-xs) var(--nv-sp-md);",
  "  cursor: pointer;",
  // Focus: a rounded tint inset in the segment (segments themselves are square inside the bar), plus a ring in the
  // focus colour for keyboard focus only. The tint is multiplied over the content rather than put behind it, so the
  // segment needs no stacking context (one would trap the Where suggestions under the rows below).
  "  &:focus-within::after { content: ''; position: absolute; inset: 0.25rem; border-radius: var(--radius-field); background: var(--color-surface-subtle); mix-blend-mode: multiply; pointer-events: none; }",
  "  &:has(:focus-visible)::after { box-shadow: inset 0 0 0 2px var(--color-focus); }",
  "  [data-modality='pointer'] &:has(:is(input, textarea):focus-visible)::after { box-shadow: none; }",
  "}",
  // Filter chip: a compact pill; the 44px touch target is an invisible pseudo-element, not visual size.
  "@utility filter-chip {",
  "  position: relative;",
  "  display: inline-flex;",
  "  flex-shrink: 0;",
  "  align-items: center;",
  "  gap: 0.375rem;",
  "  height: var(--nv-control-chip);",
  "  padding-inline: var(--nv-sp-md);",
  "  border: 1px solid var(--color-line-input);",
  "  border-radius: var(--radius-chip);",
  "  background: var(--color-surface);",
  "  color: var(--color-ink);",
  "  font-size: var(--nv-small-size);",
  "  line-height: 1;",
  "  font-weight: 400;",
  "  white-space: nowrap;",
  "  text-decoration: none;",
  "  cursor: pointer;",
  "  &::before { content: ''; position: absolute; inset-inline: 0; top: 50%; height: max(100%, 2.75rem); transform: translateY(-50%); }",
  "  &:hover { background: var(--color-surface-subtle); color: var(--color-ink); }",
  "  &[data-secondary='true'] { border-color: transparent; background: var(--color-surface-subtle); }",
  "  &[aria-pressed='true'], &[data-selected='true'] { border-color: var(--color-ink); background: var(--color-ink); color: var(--color-surface); }",
  "  &[aria-pressed='true']:hover, &[data-selected='true']:hover { background: var(--color-ink-hover); color: var(--color-surface); }",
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
        size: v.min,
        lineHeight: Math.round(v.min * v.lineHeight),
        web: k === "display" ? `min(${fluid(v.min, v.max)}, 6.8vh)` : fluid(v.min, v.max),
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
  appScale: { ...t.appScale, maxWidth: TO },
  // Spacing and control heights: [min, max] px between refWidth and maxWidth dp (apps/mobile/src/layout-core.ts scaleAt).
  space: t.space,
  control: t.control,
  minFontSize: px(t.minFontSize),
  touchTarget: px(t.touchTarget),
};
writeFileSync(
  new URL("generated/tokens.ts", root),
  `// ${header}\nexport const tokens = ${JSON.stringify(ts, null, 2)} as const;\n\nexport type Tokens = typeof tokens;\nexport type TextRole = keyof Tokens["type"];\n`,
);
console.log("ui-tokens: wrote src/generated/theme.css and src/generated/tokens.ts");
