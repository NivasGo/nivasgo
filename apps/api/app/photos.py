"""Image processing for every photo (listing, review, CCTV), real or demo:

- decode defensively (decompression-bomb limit, verify first),
- apply EXIF orientation, then drop ALL metadata (EXIF incl. GPS location, XMP, comments),
- resize to at most 1600 px on the longest side,
- re-encode as WebP,
- and make the smaller copies (thumb, card; PHOTO_WIDTHS) from the clean result: `make_variants`.

Listing photos are one platform shape, 4:3 (PHOTO_RATIO). The owner's edits are parameters (`Edits`); the server
renders them from a clean private master (`make_master`, its 4:3 crop at most 2400 px wide):
`render(master, edits)` applies rotate, straighten, crop, brightness/contrast, auto-fix and outputs 4:3 WebP full,
card and thumb. `smart_crop` picks the default window, `quality` returns warning codes (small, dark, blurry; never
blocks). The same functions serve upload,
re-edit, backfill and seed/demo photos. No output carries any metadata.

Also sniffs real file types from magic bytes: the declared Content-Type is never trusted.
"""
import math
from dataclasses import dataclass
from io import BytesIO

from PIL import Image, ImageEnhance, ImageFilter, ImageOps, ImageStat

from app.config import settings

MAX_EDGE = 1600            # px, longest side after resize
WEBP_QUALITY = 80
MAX_INPUT_PIXELS = 40_000_000  # refuse decompression bombs early
MASTER_EDGE = 2400         # px, the widest 4:3 crop of the private master (see master_size)
MASTER_LONG_EDGE = 4800    # px, hard cap on the master's long side (very tall or wide photos)
PHOTO_RATIO = 4 / 3        # width / height of every listing photo (mirrored in @nivasgo/ui-tokens)
RATIO_TOLERANCE = 0.02     # a crop from a client may be this far from 4:3 (pixel rounding)
SMALL_WIDTH = 1200         # px wide after the crop: below this a photo is "small"
DARK_LUMINANCE = 70        # mean luminance (0..255) below which a photo is "dark"
BLURRY_VARIANCE = 60.0     # variance of the Laplacian (at 800 px wide) below which a photo is "blurry". Tuned on
#                            the 21 demo photos (PR 5): sharp ones score 104-1835 (none warn); a 2-3 px blur
#                            scores 15-65 (14/21 and 20/21 warn; at the old 35 only 7/21 and 11/21 did).


@dataclass(frozen=True)
class ProcessedImage:
    data: bytes
    width: int
    height: int
    content_type: str = "image/webp"


class InvalidImage(ValueError):
    pass


VARIANTS = ("thumb", "card")  # the third width, "full", is the photo itself (MAX_EDGE)


def variant_key(key: str, variant: str) -> str:
    """photos/<id>.webp -> photos/<id>-thumb.webp (also p/<id>.webp for the media bucket)."""
    stem, dot, ext = key.rpartition(".")
    return f"{stem}-{variant}{dot}{ext}"


def make_variants(clean: ProcessedImage) -> dict[str, ProcessedImage]:
    """Thumb and card WebP copies of an already processed photo, by width (PHOTO_WIDTHS = thumb,card,full).
    A photo narrower than a width keeps its own size: nothing is enlarged."""
    out: dict[str, ProcessedImage] = {}
    with Image.open(BytesIO(clean.data)) as im:
        im.load()
        for name, width in zip(VARIANTS, settings.photo_widths, strict=False):
            copy = im.copy()
            copy.thumbnail((width, 100_000), Image.Resampling.LANCZOS)
            buf = BytesIO()
            copy.save(buf, "WEBP", quality=WEBP_QUALITY, method=4, icc_profile=im.info.get("icc_profile"))
            out[name] = ProcessedImage(buf.getvalue(), copy.width, copy.height)
    return out


def sniff(head: bytes) -> str | None:
    """Content type from the first bytes of a file, or None if not an accepted type."""
    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image/webp"
    if head.startswith(b"%PDF-"):
        return "application/pdf"
    return None


def master_size(width: int, height: int) -> tuple[int, int]:
    """Size of the private master: the widest 4:3 crop at most MASTER_EDGE wide and the long side at most
    MASTER_LONG_EDGE, never enlarged. Bounding the long side instead would starve tall phone photos: a 1836x4080
    portrait shrunk to 2400 tall leaves a 4:3 crop only 1080 wide, under SMALL_WIDTH (mirrored in
    @nivasgo/photo-edit downscaledSize)."""
    crop_w = min(width, height * PHOTO_RATIO)
    k = min(1.0, MASTER_EDGE / crop_w, MASTER_LONG_EDGE / max(width, height))
    return max(1, round(width * k)), max(1, round(height * k))


def process_image(raw: bytes, *, max_edge: int = MAX_EDGE, master: bool = False) -> ProcessedImage:
    try:
        with Image.open(BytesIO(raw)) as probe:
            probe.verify()
        with Image.open(BytesIO(raw)) as im:
            if im.width * im.height > MAX_INPUT_PIXELS:
                raise InvalidImage("Image is too large")
            im = ImageOps.exif_transpose(im)          # bake in orientation before dropping EXIF
            im = im.convert("RGB")
            if master:
                size = master_size(im.width, im.height)
                if size != im.size:
                    im = im.resize(size, Image.Resampling.LANCZOS)
            else:
                im.thumbnail((max_edge, max_edge), Image.Resampling.LANCZOS)
            out = BytesIO()
            # No exif=/xmp= arguments: Pillow writes none of the source metadata. The ICC colour
            # profile is kept; it carries no personal or location data.
            im.save(out, "WEBP", quality=WEBP_QUALITY, method=4, icc_profile=im.info.get("icc_profile"))
            return ProcessedImage(out.getvalue(), im.width, im.height)
    except InvalidImage:
        raise
    except Exception as e:  # noqa: BLE001 - any decoder error means "not an image we accept"
        raise InvalidImage("Not a valid image") from e


# --- 4:3 listing photos: master, edits, render ------------------------------------------------------
@dataclass(frozen=True)
class Crop:
    """A window as fractions (0..1) of the working image: the master after rotation and straightening."""
    x: float
    y: float
    w: float
    h: float


@dataclass(frozen=True)
class Edits:
    crop: Crop | None = None      # None: the smart crop
    rotation: int = 0             # 0, 90, 180, 270 (clockwise)
    straighten: float = 0.0       # degrees, -10..10 (clockwise positive)
    brightness: int = 0           # -50..50
    contrast: int = 0             # -50..50
    auto_fix: bool = False


@dataclass(frozen=True)
class Rendered:
    full: ProcessedImage
    card: ProcessedImage
    thumb: ProcessedImage
    crop: Crop                    # the crop used (the smart one when the edits had none)
    quality: list[str]            # warning codes, see `quality`


def make_master(raw: bytes) -> ProcessedImage:
    """The clean master: orientation applied, metadata stripped, sized by master_size, WebP. Kept private."""
    return process_image(raw, master=True)


def _open(data: bytes) -> Image.Image:
    with Image.open(BytesIO(data)) as im:
        im.load()
        out = im.convert("RGB")
        out.info["icc_profile"] = im.info.get("icc_profile")
        return out


def _zoom_for(width: int, height: int, degrees: float) -> float:
    """Scale that lets a straightened canvas of this size be cut without empty corners."""
    a = math.radians(abs(degrees))
    return math.cos(a) + math.sin(a) * max(width / height, height / width)


def working_size(width: int, height: int, rotation: int = 0, straighten: float = 0.0) -> tuple[int, int]:
    """Pixel size of the working image (what crop fractions refer to): rotated by quarter turns, then
    straightened and trimmed so no empty corner remains."""
    if rotation in (90, 270):
        width, height = height, width
    if straighten:
        zoom = _zoom_for(width, height, straighten)
        width, height = max(1, round(width / zoom)), max(1, round(height / zoom))
    return width, height


def _working(im: Image.Image, edits: Edits) -> Image.Image:
    if edits.rotation:
        im = im.rotate(-edits.rotation, expand=True)  # PIL turns counter-clockwise; ours is clockwise
    if edits.straighten:
        w, h = im.size
        turned = im.rotate(-edits.straighten, resample=Image.Resampling.BICUBIC)
        nw, nh = working_size(w, h, 0, edits.straighten)
        left, top = round((w - nw) / 2), round((h - nh) / 2)
        im = turned.crop((left, top, left + nw, top + nh))
    return im


def _box(crop: Crop, size: tuple[int, int]) -> tuple[int, int, int, int]:
    """Pixel box of a crop, forced to exactly 4:3 (shrunk around its centre) and inside the image."""
    w, h = size
    bw, bh = crop.w * w, crop.h * h
    if bw / bh > PHOTO_RATIO:
        bw = bh * PHOTO_RATIO
    else:
        bh = bw / PHOTO_RATIO
    cx, cy = (crop.x + crop.w / 2) * w, (crop.y + crop.h / 2) * h
    left = min(max(cx - bw / 2, 0), w - bw)
    top = min(max(cy - bh / 2, 0), h - bh)
    return round(left), round(top), round(left + bw), round(top + bh)


def crop_is_43(crop: Crop, size: tuple[int, int]) -> bool:
    """Is this crop 4:3 in pixels of the working image (within tolerance)?"""
    return abs((crop.w * size[0]) / (crop.h * size[1]) / PHOTO_RATIO - 1) <= RATIO_TOLERANCE


def smart_crop(master: bytes | Image.Image) -> Crop:
    """The 4:3 window with the most edge detail (deterministic). It spans the whole short side and slides along the
    long one; for portrait photos it prefers the middle, a little high (ceilings matter less than beds)."""
    im = master if isinstance(master, Image.Image) else _open(master)
    w, h = im.size
    if abs(w / h - PHOTO_RATIO) < 1e-3:
        return Crop(0.0, 0.0, 1.0, 1.0)
    small = im.convert("L")
    small.thumbnail((240, 240), Image.Resampling.BILINEAR)
    sw, sh = small.size
    px = small.filter(ImageFilter.FIND_EDGES).load()
    wide = w / h > PHOTO_RATIO               # slide sideways; else slide up and down
    if wide:
        win, total = min(sw, max(1, round(sh * PHOTO_RATIO))), sw
        energy = [sum(px[x, y] for y in range(sh)) for x in range(sw)]
    else:
        win, total = min(sh, max(1, round(sw / PHOTO_RATIO))), sh
        energy = [sum(px[x, y] for x in range(sw)) for y in range(sh)]
    slide = total - win
    prefer = slide / 2 if wide else slide * 0.4   # a little above the middle for portrait photos
    best, best_pos = -1.0, 0
    running = sum(energy[:win])
    for pos in range(slide + 1):
        if pos:
            running += energy[pos + win - 1] - energy[pos - 1]
        score = running * (1 - 0.25 * abs(pos - prefer) / (slide or 1))
        if score > best + 1e-9:
            best, best_pos = score, pos
    if wide:
        frac_w = min((h * PHOTO_RATIO) / w, 1.0)
        return Crop(round(min(best_pos / sw, 1 - frac_w), 6), 0.0, round(frac_w, 6), 1.0)
    frac_h = min((w / PHOTO_RATIO) / h, 1.0)
    return Crop(0.0, round(min(best_pos / sh, 1 - frac_h), 6), 1.0, round(frac_h, 6))


def _luminance(im: Image.Image) -> float:
    return ImageStat.Stat(im.convert("L")).mean[0]


def _sharpness(im: Image.Image) -> float:
    gray = im.convert("L")
    gray.thumbnail((800, 800), Image.Resampling.LANCZOS)
    laplacian = ImageFilter.Kernel((3, 3), (0, 1, 0, 1, -4, 1, 0, 1, 0), scale=1, offset=128)
    return ImageStat.Stat(gray.filter(laplacian)).var[0]


def _codes(piece: Image.Image) -> list[str]:
    codes = []
    if piece.width < SMALL_WIDTH:
        codes.append("small")
    if _luminance(piece) < DARK_LUMINANCE:
        codes.append("dark")
    if _sharpness(piece) < BLURRY_VARIANCE:
        codes.append("blurry")
    return codes


def quality(master: bytes | Image.Image, crop: Crop | None = None, edits: Edits | None = None) -> list[str]:
    """Warning codes for a photo's crop, as it will look after the edits: `small` (under 1200 px wide), `dark`,
    `blurry`. They only warn: nothing is ever blocked. Without a crop, the edits' crop or the smart crop."""
    im = master if isinstance(master, Image.Image) else _open(master)
    edits = edits or Edits()
    work = _working(im, edits)
    crop = crop or edits.crop or smart_crop(work)
    return _codes(_tone(work.crop(_box(crop, work.size)), edits))


def _tone(im: Image.Image, edits: Edits) -> Image.Image:
    if edits.brightness:
        im = ImageEnhance.Brightness(im).enhance(1 + edits.brightness / 100)
    if edits.contrast:
        im = ImageEnhance.Contrast(im).enhance(1 + edits.contrast / 100)
    if edits.auto_fix:  # auto contrast plus a mild exposure lift
        im = ImageEnhance.Brightness(ImageOps.autocontrast(im, cutoff=1)).enhance(1.08)
    return im


def render(master: bytes | Image.Image, edits: Edits | None = None) -> Rendered:
    """Rotate, straighten, crop, brightness/contrast, auto-fix, then WebP at full, card and thumb widths
    (PHOTO_WIDTHS), always 4:3 and never enlarged past the crop. Output carries no metadata."""
    edits = edits or Edits()
    src = master if isinstance(master, Image.Image) else _open(master)
    icc = src.info.get("icc_profile")
    work = _working(src, edits)
    crop = edits.crop or smart_crop(work)
    box = _box(crop, work.size)
    piece = _tone(work.crop(box), edits)
    codes = _codes(piece)
    out: dict[str, ProcessedImage] = {}
    for name, cap in zip(("thumb", "card", "full"), settings.photo_widths, strict=False):
        width = max(4, min(cap, piece.width) // 4 * 4)           # divisible by 4, so exactly 4:3
        copy = piece.resize((width, width * 3 // 4), Image.Resampling.LANCZOS)
        buf = BytesIO()
        copy.save(buf, "WEBP", quality=WEBP_QUALITY, method=4, icc_profile=icc)   # no exif/xmp argument
        out[name] = ProcessedImage(buf.getvalue(), copy.width, copy.height)
    return Rendered(out["full"], out["card"], out["thumb"], crop, codes)
