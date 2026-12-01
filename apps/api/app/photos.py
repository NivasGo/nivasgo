"""Photo pipeline. Every listing photo, real or demo, goes through here:

    client --presigned PUT--> uploads/raw/<uuid>   (untrusted original)
    ingest_photo(): read raw -> process_image() -> properties/<id>/photos/<photo>.jpg -> delete raw
                    -> property_photos row (status 'pending' until reviewed)

process_image() strips ALL metadata (EXIF incl. GPS location, XMP, comments), applies the EXIF
orientation first so photos are not sideways, bounds the size, and re-encodes as JPEG."""
from dataclasses import dataclass
from io import BytesIO
from typing import Literal
from uuid import UUID, uuid4

import psycopg
from PIL import Image, ImageOps

from app import storage

MAX_EDGE = 1600            # px, longest side after resize
JPEG_QUALITY = 82
MAX_INPUT_PIXELS = 40_000_000  # refuse decompression bombs early

PhotoLabel = Literal["room", "bathroom", "food", "building", "other"]


@dataclass(frozen=True)
class ProcessedImage:
    data: bytes
    width: int
    height: int
    content_type: str = "image/jpeg"


class InvalidImage(ValueError):
    pass


def process_image(raw: bytes) -> ProcessedImage:
    try:
        with Image.open(BytesIO(raw)) as probe:
            probe.verify()
        with Image.open(BytesIO(raw)) as im:
            if im.width * im.height > MAX_INPUT_PIXELS:
                raise InvalidImage("Image is too large")
            im = ImageOps.exif_transpose(im)          # bake in orientation before dropping EXIF
            im = im.convert("RGB")
            im.thumbnail((MAX_EDGE, MAX_EDGE), Image.Resampling.LANCZOS)
            out = BytesIO()
            # No exif=/xmp=/comment= arguments: Pillow writes none of the source metadata.
            # The ICC colour profile is kept; it carries no personal or location data.
            im.save(out, "JPEG", quality=JPEG_QUALITY, optimize=True, progressive=True,
                    icc_profile=im.info.get("icc_profile"))
            return ProcessedImage(out.getvalue(), im.width, im.height)
    except InvalidImage:
        raise
    except Exception as e:  # noqa: BLE001 - any decoder error means "not an image we accept"
        raise InvalidImage("Not a valid image") from e


def ingest_photo(conn: psycopg.Connection, *, property_id: UUID, raw_key: str, label: PhotoLabel,
                 uploaded_by: UUID, sort_order: int = 0, is_demo: bool = False) -> dict:
    processed = process_image(storage.get_bytes(raw_key))
    photo_id = uuid4()
    key = f"properties/{property_id}/photos/{photo_id}.jpg"
    storage.put_bytes(key, processed.data, processed.content_type)
    storage.delete(raw_key)
    return conn.execute(
        """INSERT INTO property_photos (id, property_id, storage_key, label, width, height,
                                        sort_order, is_demo, uploaded_by)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
           RETURNING id, property_id, storage_key, label::text AS label, status::text AS status,
                     width, height, sort_order, is_demo""",
        (photo_id, property_id, key, label, processed.width, processed.height, sort_order,
         is_demo, uploaded_by),
    ).fetchone()
