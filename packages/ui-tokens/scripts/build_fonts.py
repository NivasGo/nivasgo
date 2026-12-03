"""Builds the font files the apps load from the OFL sources in fonts/src (github.com/google/fonts).

- Web (web, admin): variable WOFF2 files in fonts/web. Anek Telugu is subset to Telugu plus the
  punctuation and digits Telugu text uses; Latin text uses Instrument Sans / Anek Latin.
- Mobile (Expo): React Native cannot pick variable-font axes, so static TTF instances per weight
  (and per width for headings) go to apps/mobile/assets/fonts.

Run in Docker (Python runs in Docker only):
  docker run --rm -v "$PWD:/w" -w /w python:3.12-slim sh -c \
    "pip install -q fonttools==4.59.0 brotli==1.1.0 && python packages/ui-tokens/scripts/build_fonts.py"
The outputs are committed; rerun only when the sources change.
"""

from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT / "packages/ui-tokens/fonts/src"
WEB = ROOT / "packages/ui-tokens/fonts/web"
MOBILE = ROOT / "apps/mobile/assets/fonts"

LATIN = "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20B9,U+2122,U+2212"
TELUGU = "U+0C00-0C7F,U+0951-0952,U+0964-0965,U+200C-200D,U+25CC,U+0020-0040,U+20B9"


def unicodes(spec: str) -> list[int]:
    out: list[int] = []
    for part in spec.split(","):
        a, _, b = part.removeprefix("U+").partition("-")
        out.extend(range(int(a, 16), int(b or a, 16) + 1))
    return out


def web_font(src: str, dest: str, ranges: str, axes: dict) -> None:
    # Keep only the axis ranges the type scale uses: smaller files.
    font = TTFont(SRC / src, lazy=False)
    opts = subset.Options()
    opts.layout_features = ["*"]
    opts.flavor = "woff2"
    opts.name_IDs = ["*"]
    opts.notdef_outline = True
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=unicodes(ranges))
    sub.subset(font)
    font = instancer.instantiateVariableFont(font, axes)
    font.flavor = "woff2"
    font.save(WEB / dest)


def static(src: str, dest: str, family: str, style: str, axes: dict[str, float]) -> None:
    font = instancer.instantiateVariableFont(TTFont(SRC / src), axes, updateFontNames=False)
    # One family name per file: React Native looks fonts up by the name they are loaded under, but
    # Android also reads the internal name, so make it match the file.
    names = font["name"]
    for rec in list(names.names):
        if rec.nameID in (1, 4, 6, 16, 17):
            names.removeNames(nameID=rec.nameID)
    names.setName(family, 1, 3, 1, 0x409)
    names.setName("Regular", 2, 3, 1, 0x409)
    names.setName(f"{family} {style}", 4, 3, 1, 0x409)
    names.setName(dest.removesuffix(".ttf"), 6, 3, 1, 0x409)
    font.save(MOBILE / dest)


def main() -> None:
    WEB.mkdir(parents=True, exist_ok=True)
    MOBILE.mkdir(parents=True, exist_ok=True)
    web_font("InstrumentSans[wdth,wght].ttf", "InstrumentSans.woff2", LATIN, {"wdth": 100, "wght": (400, 700)})
    web_font("AnekLatin[wdth,wght].ttf", "AnekLatin.woff2", LATIN, {"wdth": (100, 112), "wght": (500, 700)})
    web_font("AnekTelugu[wdth,wght].ttf", "AnekTelugu.woff2", TELUGU, {"wdth": 100, "wght": (400, 700)})

    for weight, name in ((400, "Regular"), (500, "Medium"), (600, "SemiBold"), (700, "Bold")):
        static(
            "InstrumentSans[wdth,wght].ttf",
            f"InstrumentSans-{name}.ttf",
            f"InstrumentSans-{name}",
            name,
            {"wght": weight, "wdth": 100},
        )
    # Headings: weight 600 at the widths the type scale uses (h3 106%, h2 108%, display 112%).
    for width in (106, 108, 112):
        static(
            "AnekLatin[wdth,wght].ttf",
            f"AnekLatin-SemiBold{width}.ttf",
            f"AnekLatin-SemiBold{width}",
            "SemiBold",
            {"wght": 600, "wdth": width},
        )
    for weight, name in ((400, "Regular"), (500, "Medium"), (600, "SemiBold")):
        static(
            "AnekTelugu[wdth,wght].ttf",
            f"AnekTelugu-{name}.ttf",
            f"AnekTelugu-{name}",
            name,
            {"wght": weight, "wdth": 100},
        )
    for p in sorted(WEB.iterdir()) + sorted(MOBILE.iterdir()):
        print(f"{p.relative_to(ROOT)}  {p.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
