"""Site artwork from CI screenshots (PLAYBOOK H1: real, `ci-` named).

CI keeps no artifacts (self-hosted runner, 2026-12-20): collect the shots on this PC instead, from
`pnpm e2e:spec packages/e2e/tests/site-artwork.spec.ts` (packages/e2e/screenshots) and the Maestro owner flow
(apps/mobile/.maestro/owner.yaml, `*-site-app-owner-*`; docs/runbooks/mobile-device-tests.md), then:

    python scripts/site-artwork.py <folder with both artifacts>

Writes apps/web/public/site/ci-owner-*.webp (1200 x 750) and ci-app-owner-*.webp (540 wide, status bar cut
off). Demo data only; nothing else is read.
"""
import sys
from pathlib import Path

from PIL import Image

OUT = Path(__file__).resolve().parent.parent / "apps" / "web" / "public" / "site"
WEB = ("owner-dashboard", "owner-beds", "owner-payments", "owner-residents")
APP = ("home", "beds", "requests")
STATUS_BAR = 0.055  # share of the height the Android status bar takes on the pixel_6 emulator


def one(root: Path, name: str) -> Path:
    found = sorted(root.rglob(name))
    if not found:
        sys.exit(f"missing {name} under {root}")
    return found[-1]


def main(root: Path) -> None:
    for n in WEB:
        img = Image.open(one(root, f"ci-{n}.png")).convert("RGB").resize((1200, 750), Image.Resampling.LANCZOS)
        img.save(OUT / f"ci-{n}.webp", "WEBP", quality=85, method=6)
        print("wrote", f"ci-{n}.webp")
    for n in APP:
        img = Image.open(one(root, f"ci-site-app-owner-{n}.png")).convert("RGB")
        w, h = img.size
        img = img.crop((0, round(h * STATUS_BAR), w, h))
        img = img.resize((540, round(img.height * 540 / w)), Image.Resampling.LANCZOS)
        img.save(OUT / f"ci-app-owner-{n}.webp", "WEBP", quality=85, method=6)
        print("wrote", f"ci-app-owner-{n}.webp")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
