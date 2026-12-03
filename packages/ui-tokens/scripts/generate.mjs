// Generates src/generated/theme.css (Tailwind v4 theme, @font-face, type utilities for web/admin) and
// src/generated/tokens.ts (typed object for mobile and TS code) from src/tokens.json. Output is
// committed; CI checks it is in sync.
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("../src/", import.meta.url);
const t = JSON.parse(readFileSync(new URL("tokens.json", root), "utf8"));
const header = "Generated from src/tokens.json by scripts/generate.mjs. Do not edit.";
const px = (s) => Number(String(s).replace("px", ""));

// Self-hosted variable fonts (fonts/web, built by scripts/build_fonts.py from the OFL sources).
// Anek Telugu only downloads when Telugu text is on the page (unicode-range).
const faces = [
  ["Instrument Sans", "InstrumentSans", "400 700", "100%", null],
  ["Anek Latin", "AnekLatin", "500 700", "100% 112%", null],
  [
    "Anek Telugu",
    "AnekTelugu",
    "400 700",
    "100%",
    "U+0C00-0C7F, U+0951-0952, U+0964-0965, U+200C-200D, U+25CC",
  ],
];

const css = [`/* ${header} */`, ""];
for (const [family, file, weight, stretch, range] of faces) {
  css.push(
    "@font-face {",
    `  font-family: "${family}";`,
    `  src: url("../../fonts/web/${file}.woff2") format("woff2");`,
    `  font-weight: ${weight};`,
    `  font-stretch: ${stretch};`,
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
// Text roles: the size and line height switch at the desktop breakpoint through --nv-* variables.
css.push("  --text-*: initial;");
for (const [k, v] of Object.entries(t.type)) {
  if (v.heading) continue;
  css.push(`  --text-${k}: var(--nv-${k}-size);`, `  --text-${k}--line-height: var(--nv-${k}-lh);`);
  if (v.weight) css.push(`  --text-${k}--font-weight: ${v.weight};`);
}
css.push(`  --container-page: ${t.layout.container};`);
css.push(`  --breakpoint-md: ${t.layout.desktopFrom};`);
css.push("}", "");

const sizes = (which) =>
  Object.entries(t.type).flatMap(([k, v]) => [
    `    --nv-${k}-size: ${v[which][0]}px;`,
    `    --nv-${k}-lh: ${v[which][1]}px;`,
  ]);
css.push("@layer base {", "  :root {", ...sizes("mobile"), "  }");
css.push(
  `  @media (min-width: ${t.layout.desktopFrom}) {`,
  "    :root {",
  ...sizes("desktop").map((l) => `  ${l}`),
  "    }",
  "  }",
  "}",
  "",
);

// Headings: one utility per level (family, weight, width, tracking, size, line height).
for (const [k, v] of Object.entries(t.type)) {
  if (!v.heading) continue;
  css.push(
    `@utility type-${k} {`,
    "  font-family: var(--font-heading);",
    `  font-weight: ${t.headingWeight};`,
    `  font-stretch: ${v.stretch}%;`,
    `  letter-spacing: ${t.headingTracking};`,
    `  font-size: var(--nv-${k}-size);`,
    `  line-height: var(--nv-${k}-lh);`,
    "}",
  );
}
// The page container: max 1280 px, 56 px side padding on desktop, 20 px on phones.
css.push(
  "@utility page {",
  "  width: 100%;",
  `  max-width: ${t.layout.container};`,
  "  margin-inline: auto;",
  `  padding-inline: ${t.layout.gutterMobile};`,
  `  @media (min-width: ${t.layout.desktopFrom}) {`,
  `    padding-inline: ${t.layout.gutter};`,
  "  }",
  "}",
  "",
);
writeFileSync(new URL("generated/theme.css", root), css.join("\n"));

// Mobile: React Native uses the phone sizes and one static font file per weight / heading width
// (apps/mobile/assets/fonts, loaded with expo-font under these names).
const ts = {
  color: t.color,
  radius: Object.fromEntries(Object.entries(t.radius).map(([k, v]) => [k, px(v)])),
  type: Object.fromEntries(
    Object.entries(t.type).map(([k, v]) => [
      k,
      {
        size: v.mobile[0],
        lineHeight: v.mobile[1],
        desktopSize: v.desktop[0],
        desktopLineHeight: v.desktop[1],
        heading: !!v.heading,
        ...(v.stretch ? { stretch: v.stretch } : {}),
        ...(v.weight ? { weight: v.weight } : {}),
      },
    ]),
  ),
  fontFamily: t.fontFamily,
  mobileFonts: {
    body: {
      regular: "InstrumentSans-Regular",
      medium: "InstrumentSans-Medium",
      semibold: "InstrumentSans-SemiBold",
      bold: "InstrumentSans-Bold",
    },
    telugu: {
      regular: "AnekTelugu-Regular",
      medium: "AnekTelugu-Medium",
      semibold: "AnekTelugu-SemiBold",
      bold: "AnekTelugu-SemiBold",
    },
    heading: {
      106: "AnekLatin-SemiBold106",
      108: "AnekLatin-SemiBold108",
      112: "AnekLatin-SemiBold112",
    },
  },
  headingTracking: -0.01,
  lineHeight: { telugu: Number(t.lineHeight.telugu) },
  layout: {
    container: px(t.layout.container),
    gutter: px(t.layout.gutter),
    gutterMobile: px(t.layout.gutterMobile),
    grid: px(t.layout.grid),
  },
  minFontSize: px(t.minFontSize),
  touchTarget: px(t.touchTarget),
};
writeFileSync(
  new URL("generated/tokens.ts", root),
  `// ${header}\nexport const tokens = ${JSON.stringify(ts, null, 2)} as const;\n\nexport type Tokens = typeof tokens;\nexport type TextRole = keyof Tokens["type"];\n`,
);
console.log("ui-tokens: wrote src/generated/theme.css and src/generated/tokens.ts");
