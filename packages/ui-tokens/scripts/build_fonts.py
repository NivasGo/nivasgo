"""Builds the font files the apps load from the OFL sources in fonts/src (github.com/google/fonts).

Families (docs/design/README.md, "Type"):
- Hindi (body and headings): Noto Sans Devanagari, one variable source (wdth pinned to 100, wght 400-700).
- Headings: Baloo 2 (600, 700); Telugu headings: Baloo Tammudu 2 (600, 700). Variable sources (wght).
- Body and UI: Hind (400, 500, 600, 700); Telugu body: Hind Guntur (400-700). Static sources.

What the build changes in every file (so web, admin and mobile behave the same):
- Vertical metrics (Latin families only): ascent/descent are set so capitals sit in the middle of the line
  box (Hind and Baloo 2 ship with a tall ascent and a deep descent, which put text low in buttons and
  pills). Telugu families keep their metrics: vowel signs need the room.
- Tabular figures: Hind and Hind Guntur have no `tnum` feature, so the build adds one (each digit copied
  at the widest digit's width, centred), and `font-variant-numeric: tabular-nums` lines up prices.
- Subsets: Latin files carry Latin + ₹; Telugu files carry Telugu + the punctuation and digits Telugu
  text uses (the mobile Telugu files also carry Latin, because React Native picks one font per text).

Outputs:
- Web (web, admin): WOFF2 in fonts/web, loaded by the @font-face rules in scripts/generate.mjs.
- Mobile (Expo): static TTF per weight in apps/mobile/assets/fonts, loaded by apps/mobile/src/theme.ts.

Run in Docker (Python runs in Docker only):
  docker run --rm -v "$PWD:/w" -w /w python:3.12-slim sh -c \
    "pip install -q fonttools==4.59.0 brotli==1.1.0 && python packages/ui-tokens/scripts/build_fonts.py"
The outputs are committed; rerun only when the sources change.
"""

from pathlib import Path

from fontTools import subset
from fontTools.otlLib.builder import buildLookup, buildSingleSubstSubtable
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables import otTables
from fontTools.ttLib.tables._g_l_y_f import Glyph, GlyphComponent
from fontTools.varLib import instancer

ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT / "packages/ui-tokens/fonts/src"
WEB = ROOT / "packages/ui-tokens/fonts/web"
MOBILE = ROOT / "apps/mobile/assets/fonts"

LATIN = "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20B9,U+2122,U+2212"
TELUGU = "U+0C00-0C7F,U+0951-0952,U+0964-0965,U+200C-200D,U+25CC,U+0020-0040,U+20B9"
TELUGU_APP = TELUGU + "," + LATIN

# Hindi: Devanagari + Vedic signs + danda; Devanagari digits and punctuation come with the block.
DEVANAGARI = "U+0900-097F,U+200C-200D,U+25CC,U+0020-0040,U+20B9"
DEVANAGARI_APP = DEVANAGARI + "," + LATIN
NOTO = "NotoSansDevanagari[wdth,wght].ttf"

WEIGHTS = {400: "Regular", 500: "Medium", 600: "SemiBold", 700: "Bold"}
HEADING_WEIGHTS = {600: "SemiBold", 700: "Bold"}
# Descent below the baseline for the Latin families, in font units (1000/em). The ascent is this plus the
# capital height, so capitals are centred in the line box. Deepest descender: Hind -198, Baloo 2 -199;
# tallest accent: Hind 898, Baloo 2 840 - all inside.
DESCENT = 300


def unicodes(spec: str) -> list[int]:
    out: list[int] = []
    for part in spec.split(","):
        a, _, b = part.removeprefix("U+").partition("-")
        out.extend(range(int(a, 16), int(b or a, 16) + 1))
    return out


def centre_capitals(font: TTFont) -> None:
    os2, hhea = font["OS/2"], font["hhea"]
    ascent = DESCENT + os2.sCapHeight
    os2.sTypoAscender, os2.sTypoDescender, os2.sTypoLineGap = ascent, -DESCENT, 0
    hhea.ascent, hhea.descent, hhea.lineGap = ascent, -DESCENT, 0
    # usWin* only decide clipping on old Windows renderers: keep them at least as large as the glyphs.
    os2.usWinAscent = max(os2.usWinAscent, ascent)
    os2.usWinDescent = max(os2.usWinDescent, DESCENT)
    os2.fsSelection |= 1 << 7  # USE_TYPO_METRICS


def add_tabular_figures(font: TTFont) -> None:
    """Adds digit.tnum glyphs (composites of the digit, centred in the widest digit's width) and a GSUB
    `tnum` feature in every script and language."""
    cmap, hmtx, glyf = font.getBestCmap(), font["hmtx"], font["glyf"]
    digits = [cmap[ord(c)] for c in "0123456789"]
    width = max(hmtx[g][0] for g in digits)
    order = list(font.getGlyphOrder())
    mapping = {}
    for g in digits:
        advance, lsb = hmtx[g]
        dx = round((width - advance) / 2)
        comp = GlyphComponent()
        comp.glyphName, comp.x, comp.y, comp.flags = g, dx, 0, 0x0002 | 0x0004  # ARGS_ARE_XY_VALUES, ROUND
        glyph = Glyph()
        glyph.numberOfContours, glyph.components = -1, [comp]
        name = f"{g}.tnum"
        order.append(name)
        glyf.glyphs[name] = glyph
        hmtx[name] = (width, lsb + dx)
        mapping[g] = name
    glyf.glyphOrder = order
    font.setGlyphOrder(order)
    for name in mapping.values():
        glyf[name].recalcBounds(glyf)

    gsub = font["GSUB"].table
    gsub.LookupList.Lookup.append(buildLookup([buildSingleSubstSubtable(mapping)]))
    gsub.LookupList.LookupCount = len(gsub.LookupList.Lookup)
    feature = otTables.Feature()
    feature.FeatureParams, feature.LookupListIndex = None, [gsub.LookupList.LookupCount - 1]
    feature.LookupCount = 1
    record = otTables.FeatureRecord()
    record.FeatureTag, record.Feature = "tnum", feature
    # The feature list is sorted by tag: insert, then renumber every language's feature indices.
    records = gsub.FeatureList.FeatureRecord
    old = list(records)
    records.append(record)
    records.sort(key=lambda r: r.FeatureTag)
    new_index = {id(r): i for i, r in enumerate(records)}
    remap = {i: new_index[id(r)] for i, r in enumerate(old)}
    gsub.FeatureList.FeatureCount = len(records)
    for script in gsub.ScriptList.ScriptRecord:
        langs = [script.Script.DefaultLangSys] + [r.LangSys for r in script.Script.LangSysRecord]
        for lang in filter(None, langs):
            lang.FeatureIndex = sorted([remap[i] for i in lang.FeatureIndex] + [new_index[id(record)]])
            lang.FeatureCount = len(lang.FeatureIndex)


def load(src: str, ranges: str, axes: dict | None = None, latin: bool = True, tabular: bool = False) -> TTFont:
    """Source font, subset to `ranges` (first: instancing a whole variable font is slow), then instanced at
    `axes`, with centred capitals (`latin`) and tabular figures (`tabular`, static fonts only)."""
    font = TTFont(SRC / src, lazy=False)
    if tabular:
        add_tabular_figures(font)
    subset_font(font, ranges)
    if axes:
        font = instancer.instantiateVariableFont(font, axes, updateFontNames=False)
    if latin:
        centre_capitals(font)
    return font


def subset_font(font: TTFont, ranges: str) -> None:
    opts = subset.Options()
    opts.layout_features = ["*"]
    opts.name_IDs = ["*"]
    opts.notdef_outline = True
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=unicodes(ranges))
    sub.subset(font)


def web(font: TTFont, dest: str) -> None:
    font.flavor = "woff2"
    font.save(WEB / dest)


def mobile(font: TTFont, dest: str, style: str) -> None:
    # One family name per file: React Native looks fonts up by the name they are loaded under, but
    # Android also reads the internal name, so make it match the file.
    family = dest.removesuffix(".ttf")
    names = font["name"]
    for rec in list(names.names):
        if rec.nameID in (1, 4, 6, 16, 17):
            names.removeNames(nameID=rec.nameID)
    names.setName(family, 1, 3, 1, 0x409)
    names.setName("Regular", 2, 3, 1, 0x409)
    names.setName(f"{family} {style}", 4, 3, 1, 0x409)
    names.setName(family, 6, 3, 1, 0x409)
    font.save(MOBILE / dest)


def main() -> None:
    for d in (WEB, MOBILE):
        d.mkdir(parents=True, exist_ok=True)
        for old in d.iterdir():
            if old.suffix in (".woff2", ".ttf"):
                old.unlink()

    # Web: one variable file per heading family (600-700), one static file per body weight.
    web(load("Baloo2[wght].ttf", LATIN, {"wght": (600, 700)}), "Baloo2.woff2")
    web(load("BalooTammudu2[wght].ttf", TELUGU, {"wght": (600, 700)}, latin=False), "BalooTammudu2.woff2")
    # Hindi: one variable Noto Sans Devanagari file (400-700) for body and headings.
    web(load(NOTO, DEVANAGARI, {"wdth": 100, "wght": (400, 700)}, latin=False), "NotoSansDevanagari.woff2")
    for weight, name in WEIGHTS.items():
        web(load(f"Hind-{name}.ttf", LATIN, tabular=True), f"Hind-{weight}.woff2")
        web(load(f"HindGuntur-{name}.ttf", TELUGU, latin=False, tabular=True), f"HindGuntur-{weight}.woff2")

    # Mobile: React Native cannot pick variable-font axes, so one static file per weight.
    for name in WEIGHTS.values():
        mobile(load(f"Hind-{name}.ttf", LATIN, tabular=True), f"Hind-{name}.ttf", name)
        te = load(f"HindGuntur-{name}.ttf", TELUGU_APP, latin=False, tabular=True)
        mobile(te, f"HindGuntur-{name}.ttf", name)
    for weight, name in WEIGHTS.items():
        hi = load(NOTO, DEVANAGARI_APP, {"wdth": 100, "wght": weight}, latin=False)
        mobile(hi, f"NotoSansDevanagari-{name}.ttf", name)
    for weight, name in HEADING_WEIGHTS.items():
        mobile(load("Baloo2[wght].ttf", LATIN, {"wght": weight}), f"Baloo2-{name}.ttf", name)
        te = load("BalooTammudu2[wght].ttf", TELUGU_APP, {"wght": weight}, latin=False)
        mobile(te, f"BalooTammudu2-{name}.ttf", name)

    for p in sorted(WEB.iterdir()) + sorted(MOBILE.iterdir()):
        if p.suffix in (".woff2", ".ttf"):
            print(f"{p.relative_to(ROOT)}  {p.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
