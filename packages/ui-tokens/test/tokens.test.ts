import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { tokens } from "../src";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

// WCAG 2.2 relative luminance and contrast ratio for #RRGGBB colours.
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}
const c = tokens.color;

describe("ui-tokens", () => {
  it("matches the brand values in docs/design/README.md", () => {
    expect(c.ink).toBe("#0E2236");
    expect(c["ink-muted"]).toBe("#4C5666");
    expect(c.accent).toBe("#E2583E");
    expect(c["accent-text"]).toBe("#B63A22");
    expect(c.available).toBe("#1E7A46");
    expect(c.danger).toBe("#C62828");
    expect(c.surface).toBe("#FFFFFF");
    expect(c["surface-subtle"]).toBe("#F5F6F8");
    expect(c.line).toBe("#E6E7EA");
    expect(c.focus).toBe("#2D4BE0");
    expect(tokens.type.body.size).toBe(17);
    expect(tokens.type.display.maxSize).toBe(48);
    expect(tokens.radius.photo).toBe(18);
    expect(tokens.radius.chip).toBe(999);
  });

  it("text colours pass 4.5:1 on the backgrounds they are used on", () => {
    const pairs: [string, string, string][] = [
      ["ink", c.ink, c.surface],
      ["ink-muted", c["ink-muted"], c.surface],
      ["ink-muted on surface-subtle", c["ink-muted"], c["surface-subtle"]],
      ["accent-text", c["accent-text"], c.surface],
      ["available", c.available, c.surface],
      ["available on available-bg", c.available, c["available-bg"]],
      ["warn-text on warn-bg", c["warn-text"], c["warn-bg"]],
      ["danger", c.danger, c.surface],
      ["danger on danger-bg", c.danger, c["danger-bg"]],
      ["white on ink (buttons)", c.surface, c.ink],
      ["white on ink-hover", c.surface, c["ink-hover"]],
      ["coral label on ink (owners band)", c["accent-on-ink"], c.ink],
      ["accent-text on accent-tint (icon tiles)", c["accent-text"], c["accent-tint"]],
      ["ink on accent-tint", c.ink, c["accent-tint"]],
      ["white on accent-text (owner key actions, count badges)", c.surface, c["accent-text"]],
      ["white on accent-hover", c.surface, c["accent-hover"]],
    ];
    for (const [name, fg, bg] of pairs) {
      expect(contrast(fg, bg), name).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("input borders and the focus ring pass 3:1 (non-text contrast)", () => {
    expect(contrast(c["line-input"], c.surface)).toBeGreaterThanOrEqual(3);
    expect(contrast(c.focus, c.surface)).toBeGreaterThanOrEqual(3);
    expect(contrast(c.accent, c["accent-tint"]), "coral icon on its tile").toBeGreaterThanOrEqual(
      3,
    );
  });

  it("nothing is green except availability", () => {
    const greenish = Object.entries(c).filter(([, v]) => {
      if (!v.startsWith("#")) return false;
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16) / 255) as [
        number,
        number,
        number,
      ];
      const max = Math.max(r, g, b);
      const d = max - Math.min(r, g, b);
      if (d < 0.03 || max !== g) return false;
      const hue = 60 * ((b - r) / d + 2);
      return hue > 75 && hue < 175;
    });
    expect(greenish.map(([k]) => k).sort()).toEqual(["available", "available-bg"]);
  });

  it("never sets a font size below the minimum", () => {
    for (const t of Object.values(tokens.type)) {
      expect(t.size).toBeGreaterThanOrEqual(tokens.minFontSize);
      expect(t.maxSize).toBeGreaterThanOrEqual(t.size);
      expect(t.maxSize).toBeLessThanOrEqual(48);
    }
  });

  it("every type step is fluid between a min and a max, and page headings are small", () => {
    for (const [role, t] of Object.entries(tokens.type)) {
      expect(t.maxSize, role).toBeGreaterThan(t.size);
      expect(t.web, role).toMatch(/clamp\(/);
    }
    expect(tokens.type.h1.size).toBe(24);
    expect(tokens.type.h1.maxSize).toBeLessThanOrEqual(32);
    expect(tokens.type.h2.maxSize).toBeLessThanOrEqual(26);
  });

  it("spacing and control heights are fluid [min, max] pairs; a chip is compact, a field fills a touch target", () => {
    for (const [k, [min, max]] of [
      ...Object.entries(tokens.space),
      ...Object.entries(tokens.control),
    ]) {
      expect(max, k).toBeGreaterThanOrEqual(min);
    }
    expect(tokens.control.chip[1]).toBeLessThan(tokens.touchTarget);
    expect(tokens.control.field[0]).toBeGreaterThanOrEqual(tokens.touchTarget);
    expect(tokens.radius.field).toBe(14);
  });

  it("web type sizes are rem (browser zoom and OS text size work), never px", () => {
    const rem = (v: string) => [...v.matchAll(/(\d*\.?\d+)rem/g)].map((m) => Number(m[1]) * 16);
    for (const [role, t] of Object.entries(tokens.type)) {
      expect(t.web, role).not.toMatch(/px/);
      // The first rem value in the clamp() is the floor (the smallest size); never below 13px.
      expect(rem(t.web)[0]!, role).toBeGreaterThanOrEqual(tokens.minFontSize);
    }
    const css = read("../src/generated/theme.css");
    expect(css).not.toMatch(/--nv-[a-z0-9]+-size: [^;]*px/);
  });

  it("ships the font files and their OFL licences", () => {
    const web = ["Baloo2", "BalooTammudu2"];
    for (const w of [400, 500, 600, 700]) web.push(`Hind-${w}`, `HindGuntur-${w}`);
    web.push("NotoSansDevanagari");
    for (const f of web) {
      expect(existsSync(new URL(`../fonts/web/${f}.woff2`, import.meta.url)), f).toBe(true);
    }
    for (const f of ["baloo2", "balootammudu2", "hind", "hindguntur", "notosansdevanagari"]) {
      expect(read(`../fonts/src/OFL-${f}.txt`)).toContain("SIL OPEN FONT LICENSE");
    }
    for (const name of [
      ...Object.values(tokens.mobileFonts.body),
      ...Object.values(tokens.mobileFonts.telugu),
      ...Object.values(tokens.mobileFonts.hindi),
      ...Object.values(tokens.mobileFonts.heading),
      ...Object.values(tokens.mobileFonts.teluguHeading),
    ]) {
      const file = new URL(`../../../apps/mobile/assets/fonts/${name}.ttf`, import.meta.url);
      expect(existsSync(file), name).toBe(true);
    }
  });

  it("web headings fall back to a Telugu font, so Telugu headings never use a Latin-only face", () => {
    // Baloo 2 has no Telugu glyphs; Baloo Tammudu 2 must follow it in the stack (checked in Chrome).
    const stack = tokens.fontFamily.heading.split(",").map((f) => f.trim().replace(/'/g, ""));
    expect(stack.indexOf("Baloo Tammudu 2")).toBe(stack.indexOf("Baloo 2") + 1);
    expect(read("../src/generated/theme.css")).toMatch(/font-family: "Baloo Tammudu 2"/);
  });

  it("generated files are in sync with tokens.json", () => {
    const before = [read("../src/generated/theme.css"), read("../src/generated/tokens.ts")];
    execFileSync(process.execPath, [
      fileURLToPath(new URL("../scripts/generate.mjs", import.meta.url)),
    ]);
    expect([read("../src/generated/theme.css"), read("../src/generated/tokens.ts")]).toEqual(
      before,
    );
  });
});
