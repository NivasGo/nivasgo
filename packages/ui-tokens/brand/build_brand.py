"""Builds every NivasGo brand file from the interim mark (one place to swap the final logo later).

Sources: MARK below (arched door with a keyhole on a coral step, viewBox 0 0 48 50) and Instrument Sans
Bold (brand/font, instanced from the variable OFL source) for the name, which is outlined so the lockup
needs no font. The apps no longer load Instrument Sans (body: Hind, headings: Baloo 2); the wordmark keeps
it until the final logo replaces it.
Outputs:
  packages/ui-tokens/brand/   mark.svg, mark-white.svg, lockup.svg, lockup-white.svg
  apps/web/src/app, apps/admin/src/app   favicon.ico (16+32), icon.svg, apple-icon.png (180)
  apps/web/public, apps/admin/public     icon-192.png, icon-512.png (web manifest)
  apps/mobile/assets   icon.png (1024), android-icon-{foreground,background,monochrome}.png, splash-icon.png,
                       notification-icon.png (96, white on transparent), favicon.png
  store/android        icon-512.png, feature-1024x500.png (Google Play listing; no device frames, no claims)

Run in Docker (Python runs in Docker only), from the repo root:
  docker run --rm -v "$PWD:/w" -w /w python:3.12-slim sh -c "apt-get update -qq && \
    apt-get install -y -qq libcairo2 >/dev/null && pip install -q fonttools==4.59.0 uharfbuzz==0.51.1 \
    cairosvg==2.8.2 pillow==11.3.0 && python packages/ui-tokens/brand/build_brand.py"
To replace the interim logo: change MARK (and the lockup numbers) or drop final SVGs in, then rerun.
"""

import io
import json
from pathlib import Path

import cairosvg
import uharfbuzz as hb
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from PIL import Image

ROOT = Path(__file__).resolve().parents[3]
BRAND = ROOT / "packages/ui-tokens/brand"
TOKENS = json.loads((ROOT / "packages/ui-tokens/src/tokens.json").read_text())["color"]
INK, ACCENT, WHITE = TOKENS["ink"], TOKENS["accent"], "#FFFFFF"
FONT_SRC = BRAND / "font/InstrumentSans[wdth,wght].ttf"


def bold_font() -> bytes:
    from fontTools.varLib import instancer

    buf = io.BytesIO()
    instancer.instantiateVariableFont(TTFont(FONT_SRC), {"wght": 700, "wdth": 100}).save(buf)
    return buf.getvalue()


FONT = bold_font()

DOOR = ("M9 42V21a15 15 0 0 1 30 0v21zM24 18a5.6 5.6 0 0 1 2.6 10.56L28 37h-8l1.4-8.44A5.6 5.6 0 0 1 24 18z")


def mark_body(door: str) -> str:
    return (f'<path fill-rule="evenodd" fill="{door}" d="{DOOR}"/>'
            f'<rect x="5" y="43" width="38" height="4" rx="2" fill="{ACCENT}"/>')


def mark_svg(door: str) -> str:
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 50" role="img" aria-label="NivasGo">'
            + mark_body(door) + "</svg>\n")


def name_path(text: str = "NivasGo", size: float = 24, tracking_em: float = -0.02) -> tuple[str, float]:
    """The name as one SVG path (shaped with HarfBuzz for kerning), baseline at y=0. Returns (d, width)."""
    blob = hb.Blob(FONT)
    face = hb.Face(blob)
    font = hb.Font(face)
    upem = face.upem
    buf = hb.Buffer()
    buf.add_str(text)
    buf.guess_segment_properties()
    hb.shape(font, buf, {"kern": True, "liga": True})
    tt = TTFont(io.BytesIO(FONT))
    glyphs = tt.getGlyphSet()
    order = tt.getGlyphOrder()
    scale = size / upem
    pen = SVGPathPen(glyphs)
    x = 0.0
    n = len(buf.glyph_infos)
    for i, (info, pos) in enumerate(zip(buf.glyph_infos, buf.glyph_positions)):
        name = order[info.codepoint]
        # Font units -> px, y flipped (SVG y grows downwards).
        tpen = TransformPen(pen, (scale, 0, 0, -scale, x + pos.x_offset * scale, -pos.y_offset * scale))
        glyphs[name].draw(tpen)
        x += pos.x_advance * scale + (tracking_em * size if i < n - 1 else 0)
    return pen.getCommands(), x


def lockup_svg(door: str, text: str) -> str:
    # The mark at 30px tall, a 10px gap, then the name (24px, -0.02em); the name's baseline sits on the
    # door's base line, so the coral step runs just under the text line.
    mark_h = 30
    s = mark_h / 50
    d, w = name_path()
    text_x = 48 * s + 10
    baseline = 42 * s
    width = round(text_x + w + 1, 2)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {mark_h}" width="{width}" '
            f'height="{mark_h}" role="img" aria-label="NivasGo">'
            f'<g transform="scale({s})">{mark_body(door)}</g>'
            f'<path fill="{text}" transform="translate({text_x} {baseline})" d="{d}"/></svg>\n')


def tile_svg(size: int, mark_ratio: float, background: str | None, door: str, radius: float = 0) -> str:
    """A square: optional background, the mark centred at mark_ratio of the size."""
    mh = size * mark_ratio
    s = mh / 50
    mw = 48 * s
    bg = (f'<rect width="{size}" height="{size}" rx="{radius}" fill="{background}"/>' if background else "")
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" width="{size}" height="{size}">'
            f'{bg}<g transform="translate({(size - mw) / 2} {(size - mh) / 2}) scale({s})">{mark_body(door)}</g>'
            "</svg>")


def png(svg: str, path: Path, size: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    cairosvg.svg2png(bytestring=svg.encode(), write_to=str(path), output_width=size, output_height=size)


def main() -> None:
    (BRAND / "mark.svg").write_text(mark_svg(INK))
    (BRAND / "mark-white.svg").write_text(mark_svg(WHITE))
    (BRAND / "lockup.svg").write_text(lockup_svg(INK, INK))
    (BRAND / "lockup-white.svg").write_text(lockup_svg(WHITE, WHITE))

    # App icon: navy, white mark at 62% (iOS masks the corners itself).
    mobile = ROOT / "apps/mobile/assets"
    png(tile_svg(1024, 0.62, INK, WHITE), mobile / "icon.png", 1024)
    # Android adaptive icon: 108dp canvas, the inner 66% is safe, so the mark is smaller on the foreground.
    png(tile_svg(1024, 0.42, None, WHITE), mobile / "android-icon-foreground.png", 1024)
    png(f'<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" '
        f'fill="{INK}"/></svg>', mobile / "android-icon-background.png", 1024)
    mono = tile_svg(1024, 0.42, None, WHITE).replace(f'fill="{ACCENT}"', f'fill="{WHITE}"')
    png(mono, mobile / "android-icon-monochrome.png", 1024)
    # Splash: the white mark on navy (background colour set in app.json).
    png(tile_svg(1024, 0.62, None, WHITE), mobile / "splash-icon.png", 1024)
    png(tile_svg(196, 0.62, INK, WHITE, radius=40), mobile / "favicon.png", 196)
    # Notification icon: Android wants a white silhouette on transparent (the keyhole is a hole in the door).
    png(tile_svg(96, 0.84, None, WHITE).replace(f'fill="{ACCENT}"', f'fill="{WHITE}"'),
        mobile / "notification-icon.png", 96)
    # Google Play listing: icon 512 (a full square, Play rounds it) and the 1024x500 feature graphic (the white
    # lockup on navy: no device frames, no claims).
    store = ROOT / "store/android"
    store.mkdir(parents=True, exist_ok=True)
    png(tile_svg(512, 0.62, INK, WHITE), store / "icon-512.png", 512)
    lock = lockup_svg(WHITE, WHITE)
    lw = float(lock.split('viewBox="0 0 ')[1].split(" ")[0])
    k = 1024 * 0.46 / lw
    inner = lock.split('aria-label="NivasGo">')[1].replace("</svg>\n", "")
    feature = (f'<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="500" viewBox="0 0 1024 500">'
               f'<rect width="1024" height="500" fill="{INK}"/>'
               f'<g transform="translate({(1024 - lw * k) / 2} {(500 - 30 * k) / 2}) scale({k})">{inner}</g></svg>')
    cairosvg.svg2png(bytestring=feature.encode(), write_to=str(store / "feature-1024x500.png"),
                     output_width=1024, output_height=500)
    # The lockup for the app (React Native has no SVG here): 3x, 90px tall.
    for name, svg in (("lockup.png", lockup_svg(INK, INK)), ("lockup-white.png", lockup_svg(WHITE, WHITE))):
        out = mobile / "brand" / name
        out.parent.mkdir(parents=True, exist_ok=True)
        cairosvg.svg2png(bytestring=svg.encode(), write_to=str(out), scale=3)

    # The email header (app/notifications/email_layout.py): the lockup as a PNG, since email clients do
    # not show SVG; 2x for sharp screens, displayed at 160px wide.
    email = ROOT / "apps/web/public/brand/lockup-email.png"
    email.parent.mkdir(parents=True, exist_ok=True)
    cairosvg.svg2png(bytestring=lockup_svg(INK, INK).encode(), write_to=str(email), output_width=320)

    for app in ("web", "admin"):
        app_dir = ROOT / f"apps/{app}/src/app"
        public = ROOT / f"apps/{app}/public"
        (app_dir / "icon.svg").write_text(tile_svg(64, 0.66, INK, WHITE, radius=14) + "\n")
        png(tile_svg(180, 0.62, INK, WHITE), app_dir / "apple-icon.png", 180)
        png(tile_svg(192, 0.62, INK, WHITE, radius=40), public / "icon-192.png", 192)
        png(tile_svg(512, 0.62, INK, WHITE, radius=104), public / "icon-512.png", 512)
        frames = []
        for size in (16, 32):
            buf = io.BytesIO()
            cairosvg.svg2png(bytestring=tile_svg(size, 0.74, INK, WHITE, radius=size * 0.22).encode(),
                             write_to=buf, output_width=size, output_height=size)
            frames.append(Image.open(io.BytesIO(buf.getvalue())).convert("RGBA"))
        frames[1].save(app_dir / "favicon.ico", sizes=[(16, 16), (32, 32)], append_images=[frames[0]])
    print("brand: wrote", ", ".join(p.name for p in sorted(BRAND.glob("*.svg"))), "+ app icons and favicons")


if __name__ == "__main__":
    main()
