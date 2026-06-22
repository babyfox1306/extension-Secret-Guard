"""Generate Secret Guard icon variants — 128x128 PNG, solid background."""

from pathlib import Path
from PIL import Image, ImageDraw

SIZE = 128
BG = (0x1E, 0x1E, 0x2E)
SHIELD = (0x10, 0xB9, 0x81)
SHIELD_EDGE = (0x0D, 0x96, 0x69)
INNER = (0xFF, 0xFF, 0xFF)
OUT = Path(__file__).resolve().parent.parent / "media"


def shield_points(cx: int = 64, cy: int = 64) -> list[tuple[int, int]]:
    return [
        (cx, cy - 46),
        (cx + 30, cy - 32),
        (cx + 30, cy + 4),
        (cx, cy + 44),
        (cx - 30, cy + 4),
        (cx - 30, cy - 32),
    ]


def draw_shield(draw: ImageDraw.ImageDraw) -> None:
    draw.polygon(shield_points(), fill=SHIELD, outline=SHIELD_EDGE, width=2)


def draw_lock(draw: ImageDraw.ImageDraw) -> None:
    cx, cy = 64, 62
    # Shackle (closed U)
    draw.arc((cx - 13, cy - 26, cx + 13, cy - 4), 200, -20, fill=INNER, width=5)
    # Body
    draw.rounded_rectangle((cx - 15, cy - 6, cx + 15, cy + 18), radius=5, fill=INNER)
    # Keyhole
    draw.ellipse((cx - 4, cy + 2, cx + 4, cy + 10), fill=SHIELD)
    draw.rectangle((cx - 2, cy + 6, cx + 2, cy + 14), fill=SHIELD)


def draw_key(draw: ImageDraw.ImageDraw) -> None:
    cx, cy = 64, 64
    # Bow
    draw.ellipse((cx - 20, cy - 20, cx - 4, cy - 4), outline=INNER, width=5)
    # Shaft
    draw.line((cx - 12, cy - 12, cx + 16, cy + 16), fill=INNER, width=5)
    # Bit
    draw.line((cx + 8, cy + 8, cx + 20, cy + 8), fill=INNER, width=5)
    draw.line((cx + 14, cy + 12, cx + 22, cy + 12), fill=INNER, width=5)


def draw_star(draw: ImageDraw.ImageDraw, cx: int, cy: int, r: int = 7) -> None:
    """Simple 6-point asterisk as lines."""
    for angle in (0, 60, 120):
        import math

        rad = math.radians(angle)
        x1 = cx + int(r * math.cos(rad))
        y1 = cy + int(r * math.sin(rad))
        x2 = cx - int(r * math.cos(rad))
        y2 = cy - int(r * math.sin(rad))
        draw.line((x1, y1, x2, y2), fill=INNER, width=3)


def draw_masked(draw: ImageDraw.ImageDraw) -> None:
    cy = 64
    for i, cx in enumerate((44, 64, 84)):
        draw_star(draw, cx, cy, r=8)


def make_icon(draw_fn, path: Path) -> None:
    img = Image.new("RGB", (SIZE, SIZE), BG)
    draw = ImageDraw.Draw(img)
    draw_shield(draw)
    draw_fn(draw)
    img.save(path, format="PNG", optimize=True)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    variants = [
        ("icon-v1-shield-lock.png", draw_lock),
        ("icon-v2-shield-key.png", draw_key),
        ("icon-v3-shield-masked.png", draw_masked),
    ]
    for name, fn in variants:
        p = OUT / name
        make_icon(fn, p)
        print(f"{name}: {p.stat().st_size} bytes ({p.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
