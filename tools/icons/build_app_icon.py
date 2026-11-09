#!/usr/bin/env python3
"""Rebuild backon brand icon assets from the user's vector artwork.

Source: tools/icons/app-icon-source.svg (user-supplied vector, 2026-11-09)
  A 1254x1254 auto-traced app-icon artwork: near-white rounded-square badge,
  black "b" glyph, three orange rays. The trace carries ~90 one-pixel sliver
  paths (antialias dust) that cost bytes and add nothing at render size.

Outputs (into static/):
  app-icon.svg           full badge, vector, transparent outside (login page / in-app)
  favicon.svg            tab favicon: badge zoomed 7%, bigger glyph at 16px
  favicon.png            64x64 fallback, transparent
  icon-192.png           192x192, opaque cream plate (iOS home screen needs opaque)
  icon-512.png           512x512, same
  icon-maskable-512.png  512x512, artwork at 62% (inside the 40% radius safe zone)

Usage: python3 tools/icons/build_app_icon.py [--check]
"""
from __future__ import annotations

import io
import re
import subprocess
import sys
from pathlib import Path

import cairosvg
from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[2]
SRC = Path(__file__).resolve().parent / "app-icon-source.svg"
STATIC = ROOT / "codex-source-with-ui-assets" / "source" / "personal-workbench" / "static"

PLATE = "#fcf7f0"          # same cream as the existing maskable icon
DUST_LEN = 120             # paths shorter than this are trace slivers
PAD_RATIO = 0.012          # breathing room around the badge, in source units
GLYPH_RATIO = 0.78         # tab favicon: glyph width as a share of the frame
PLATE_RADIUS = 0.225       # tab favicon plate corner radius (share of side)
PLATE_FACE = "#fdfcfd"     # the artwork's own badge white

PATH_RE = re.compile(r'<path fill="([^"]+)" d="([^"]*)"/>')


def load_paths(src: Path) -> tuple[list[tuple[str, str]], int]:
    text = src.read_text(encoding="utf-8")
    paths = PATH_RE.findall(text)
    if not paths:
        raise SystemExit(f"no <path> found in {src}")
    kept = [(c, d) for c, d in paths if len(d) >= DUST_LEN]
    return kept, len(paths) - len(kept)


def badge_box(paths: list[tuple[str, str]], src: Path) -> tuple[float, float, float, float]:
    """Tight bbox of the artwork, measured by rendering at source resolution."""
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="1254" height="1254">'
           + "".join(f'<path fill="{c}" d="{d}"/>' for c, d in paths) + "</svg>")
    png = cairosvg.svg2png(bytestring=svg.encode(), output_width=1254, output_height=1254)
    alpha = Image.open(io.BytesIO(png)).convert("RGBA").split()[3]
    box = alpha.getbbox()
    if not box:
        raise SystemExit("artwork renders empty")
    return box


def square_viewbox(box: tuple[int, int, int, int]) -> tuple[float, float, float]:
    x0, y0, x1, y1 = box
    side = max(x1 - x0, y1 - y0)
    pad = side * PAD_RATIO
    side += pad * 2
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    return cx - side / 2, cy - side / 2, side


def build_svg(paths: list[tuple[str, str]], view: tuple[float, float, float],
              *, size: int, plate: str | None = None, content_ratio: float = 1.0) -> str:
    x, y, side = view
    body = "".join(f'<path fill="{c}" d="{d}"/>' for c, d in paths)
    head = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x:.2f} {y:.2f} {side:.2f} {side:.2f}" '
            f'width="{size}" height="{size}" role="img" aria-label="backon">')
    if not plate:
        return head + body + "</svg>"

    # Plate + centred artwork for icons that must stay opaque (iOS) or masked (Android).
    outer = size
    inner = outer * content_ratio
    scale = inner / side
    off = (outer - inner) / 2
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {outer} {outer}" '
            f'width="{outer}" height="{outer}" role="img" aria-label="backon">'
            f'<rect width="{outer}" height="{outer}" fill="{plate}"/>'
            f'<g transform="translate({off:.2f} {off:.2f}) scale({scale:.6f}) '
            f'translate({-x:.2f} {-y:.2f})">{body}</g></svg>')


def raster(svg: str, size: int, out: Path) -> None:
    png = cairosvg.svg2png(bytestring=svg.encode(), output_width=size, output_height=size)
    out.write_bytes(png)


def is_glyph(fill: str) -> bool:
    """Dark glyph or orange ray — anything that is not part of the light plate."""
    r, g, b = (int(fill[i:i + 2], 16) for i in (1, 3, 5))
    lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255
    return lum < 0.35 or (r > 200 and r - b > 60)


def build_favicon(paths: list[tuple[str, str]], *, size: int) -> str:
    """Tab favicon: fresh rounded plate + the glyph enlarged to 78% of the frame.

    The artwork's own badge only gives the glyph 67% width, which at 16px reads as
    a smudge. Cropping into the badge instead would slice its rounded corners, so
    the plate is redrawn and the glyph is re-centred on it.
    """
    glyph = [(c, d) for c, d in paths if is_glyph(c)]
    box = render_bbox(glyph)
    gw, gh = box[2] - box[0], box[3] - box[1]
    side = 1000
    scale = side * GLYPH_RATIO / max(gw, gh)
    cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    body = "".join(f'<path fill="{c}" d="{d}"/>' for c, d in glyph)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {side} {side}" '
            f'width="{size}" height="{size}" role="img" aria-label="backon">'
            f'<rect width="{side}" height="{side}" rx="{side * PLATE_RADIUS:.0f}" fill="{PLATE_FACE}"/>'
            f'<g transform="translate({side / 2 - cx * scale:.2f} {side / 2 - cy * scale:.2f}) '
            f'scale({scale:.6f})">{body}</g></svg>')


def render_bbox(items: list[tuple[str, str]]) -> tuple[int, int, int, int]:
    svg = ('<svg xmlns="http://www.w3.org/2000/svg" width="1254" height="1254">'
           + "".join(f'<path fill="{c}" d="{d}"/>' for c, d in items) + "</svg>")
    alpha = Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svg.encode(),
                                                   output_width=1254,
                                                   output_height=1254))).convert("RGBA").split()[3]
    box = alpha.getbbox()
    if not box:
        raise SystemExit("glyph renders empty")
    return box


def main() -> None:
    paths, dropped = load_paths(SRC)
    view = square_viewbox(badge_box(paths, SRC))
    print(f"kept {len(paths)} paths, dropped {dropped} slivers; viewBox "
          f"{view[0]:.1f} {view[1]:.1f} {view[2]:.1f}")

    app_icon = build_svg(paths, view, size=512)
    (STATIC / "app-icon.svg").write_text(app_icon, encoding="utf-8")

    tab_icon = build_favicon(paths, size=64)
    (STATIC / "favicon.svg").write_text(tab_icon, encoding="utf-8")
    raster(tab_icon, 64, STATIC / "favicon.png")

    opaque = build_svg(paths, view, size=512, plate=PLATE, content_ratio=0.96)
    raster(opaque, 192, STATIC / "icon-192.png")
    raster(opaque, 512, STATIC / "icon-512.png")

    maskable = build_svg(paths, view, size=512, plate=PLATE, content_ratio=0.62)
    raster(maskable, 512, STATIC / "icon-maskable-512.png")

    for name in ("app-icon.svg", "favicon.svg", "favicon.png", "icon-192.png",
                 "icon-512.png", "icon-maskable-512.png"):
        p = STATIC / name
        print(f"  {name:22} {p.stat().st_size:>7} B")

    if "--check" in sys.argv:
        verify(paths)


def verify(paths: list[tuple[str, str]]) -> None:
    """Dust removal must not change visible pixels; compare 512px renders in the
    SAME framing (full 1254 canvas), so only the dropped slivers can differ."""
    def render(items):
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1254 1254" width="512" height="512">'
               + "".join(f'<path fill="{c}" d="{d}"/>' for c, d in items) + "</svg>")
        return Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svg.encode(),
                                                      output_width=512, output_height=512))).convert("RGBA")

    orig = PATH_RE.findall(SRC.read_text(encoding="utf-8"))
    a, b = render(orig), render(paths)
    diff = ImageChops.difference(a, b).convert("L")
    changed = sum(1 for v in diff.get_flattened_data() if v > 8)
    total = 512 * 512
    print(f"diff>8: {changed}/{total} px ({changed / total:.3%}) — "
          f"{'OK' if changed / total < 0.01 else 'TOO MUCH'}")


if __name__ == "__main__":
    main()