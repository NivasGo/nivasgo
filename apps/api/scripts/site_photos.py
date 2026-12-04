"""Site photos (home hero, type tiles, log-in panel) from docs/design/photos, through the same pipeline as
every listing photo (app/photos.py: EXIF and location stripped, resized, WebP). No exceptions, including
marketing photos. Writes apps/web/public/site/<name>.webp; the output is committed.

    docker compose -f infra/docker-compose.yml run --rm --no-deps -v "$PWD:/repo" --entrypoint uv api-test \
        run python -m scripts.site_photos /repo
"""
import sys
from pathlib import Path

from app.photos import process_image

# The photos the web pages use (docs/design/photos/CREDITS.md). No people in any of them.
NAMES = ["room-two-beds-rug", "room-green-two-beds", "room-bunks-window", "desk-laptop", "room-desk-bright",
         "building-balconies", "room-white-linen"]


def main(repo: str) -> None:
    src = Path(repo) / "docs/design/photos"
    out = Path(repo) / "apps/web/public/site"
    out.mkdir(parents=True, exist_ok=True)
    for name in NAMES:
        img = process_image((src / f"{name}.jpg").read_bytes(), max_edge=2000)
        (out / f"{name}.webp").write_bytes(img.data)
        print(f"{name}.webp {img.width}x{img.height} {len(img.data) // 1024} KB")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "/repo")
