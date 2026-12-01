"""Image processing for every photo (listing, review, CCTV), real or demo:

- decode defensively (decompression-bomb limit, verify first),
- apply EXIF orientation, then drop ALL metadata (EXIF incl. GPS location, XMP, comments),
- resize to at most 1600 px on the longest side,
- re-encode as WebP.

Also sniffs real file types from magic bytes: the declared Content-Type is never trusted.
"""
from dataclasses import dataclass
from io import BytesIO

from PIL import Image, ImageOps

MAX_EDGE = 1600            # px, longest side after resize
WEBP_QUALITY = 80
MAX_INPUT_PIXELS = 40_000_000  # refuse decompression bombs early


@dataclass(frozen=True)
class ProcessedImage:
    data: bytes
    width: int
    height: int
    content_type: str = "image/webp"


class InvalidImage(ValueError):
    pass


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


def process_image(raw: bytes, *, max_edge: int = MAX_EDGE) -> ProcessedImage:
    try:
        with Image.open(BytesIO(raw)) as probe:
            probe.verify()
        with Image.open(BytesIO(raw)) as im:
            if im.width * im.height > MAX_INPUT_PIXELS:
                raise InvalidImage("Image is too large")
            im = ImageOps.exif_transpose(im)          # bake in orientation before dropping EXIF
            im = im.convert("RGB")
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
