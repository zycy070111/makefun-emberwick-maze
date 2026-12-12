#!/usr/bin/env python3
"""Rasterize recorded Emberwick draw commands (record-shots.mjs) to screenshots/*.jpg.

No browser was available in the build environment, so the game's own render()
output is rasterized here with PIL; the same staged states open in a browser
via game/index.html?shot=cover etc. and draw identical canvas calls.
"""
import json
import pathlib
import re

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
SS = 2  # supersample for antialiasing
W, H = 1240, 668
FONTS = {
    ("serif", False, False): "/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf",
    ("serif", True, False): "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf",
    ("serif", False, True): "/usr/share/fonts/truetype/liberation/LiberationSerif-Italic.ttf",
    ("serif", True, True): "/usr/share/fonts/truetype/liberation/LiberationSerif-BoldItalic.ttf",
    ("mono", False, False): "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
    ("mono", True, False): "/usr/share/fonts/truetype/liberation/LiberationMono-Bold.ttf",
}
# Emoji the serif font lacks -> close glyphs it has (browser shows the emoji).
SUB = {
    "🗝": "⚿", "🗺": "✦", "⏱": "◷", "👣": "»", "🕯": "♨", "👻": "☠",
    "⛏": "⚒", "📜": "✎", "⭐": "★", "🔒": "⚿", "❚": "‖", "🖱": "➤",
}
_font_cache = {}


def parse_color(c, alpha=1.0):
    if not isinstance(c, str):
        return (255, 0, 255, 255)
    if c == "transparent":
        return (0, 0, 0, 0)
    if c.startswith("#"):
        h = c[1:]
        if len(h) == 3:
            h = "".join(ch * 2 for ch in h)
        if len(h) == 8:  # RRGGBBAA
            return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4)) + (int(int(h[6:8], 16) * alpha),)
        return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4)) + (int(255 * alpha),)
    m = re.match(r"rgba?\(([^)]+)\)", c)
    if m:
        parts = [float(p) for p in m.group(1).split(",")]
        a = parts[3] if len(parts) > 3 else 1.0
        return tuple(int(p) for p in parts[:3]) + (int(255 * a * alpha),)
    return (255, 0, 255, 255)


def gradient_image(grad, box, alpha):
    """RGBA gradient over box=(x0,y0,x1,y1) in supersampled coords."""
    x0, y0, x1, y1 = [int(round(v)) for v in box]
    w, h = max(1, x1 - x0), max(1, y1 - y0)
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float64)
    xs = (xs + x0) / SS
    ys = (ys + y0) / SS
    stops = sorted(grad["stops"], key=lambda s: s[0])
    if grad["type"] == "radial":
        cx, cy, r0, _cx1, _cy1, r1 = grad["coords"]
        t = (np.hypot(xs - cx, ys - cy) - r0) / max(1.0, r1 - r0)
    else:
        gx0, gy0, gx1, gy1 = grad["coords"]
        dx, dy = gx1 - gx0, gy1 - gy0
        t = ((xs - gx0) * dx + (ys - gy0) * dy) / max(1.0, dx * dx + dy * dy)
    t = np.clip(t, 0.0, 1.0)
    out = np.zeros((h, w, 4), dtype=np.float64)
    positions = np.array([s[0] for s in stops])
    colors = np.array([parse_color(s[1], alpha) for s in stops], dtype=np.float64)
    for ch in range(4):
        out[:, :, ch] = np.interp(t, positions, colors[:, ch])
    return Image.fromarray(out.astype(np.uint8), "RGBA"), (x0, y0)


def load_font(spec):
    m = re.search(r"(\d+(?:\.\d+)?)px", spec)
    size = float(m.group(1)) if m else 12
    bold = "bold" in spec
    italic = "italic" in spec
    family = "mono" if "Courier" in spec or "monospace" in spec else "serif"
    key = (family, bold, italic, round(size * SS))
    if key not in _font_cache:
        path = FONTS.get((family, bold, italic)) or FONTS[(family, bold, False)]
        _font_cache[key] = ImageFont.truetype(path, max(6, round(size * SS)))
    return _font_cache[key]


def apply_clip(overlay, clip):
    if not clip:
        return overlay
    mask = Image.new("L", overlay.size, 0)
    d = ImageDraw.Draw(mask)
    d.rectangle([clip[0] * SS, clip[1] * SS, clip[2] * SS, clip[3] * SS], fill=255)
    a = overlay.split()[3]
    overlay.putalpha(Image.composite(a, Image.new("L", overlay.size, 0), mask))
    return overlay


def render(cmds, out_path):
    img = Image.new("RGBA", (W * SS, H * SS), (10, 14, 11, 255))
    for cmd in cmds:
        overlay = Image.new("RGBA", img.size, (0, 0, 0, 0))
        d = ImageDraw.Draw(overlay)
        alpha = cmd.get("alpha", 1)
        color = cmd["color"]
        if cmd["op"] in ("fill", "stroke"):
            paths = [[(x * SS, y * SS) for x, y in sub] for sub in cmd["path"] if len(sub) >= 2]
            if not paths:
                continue
            if cmd["op"] == "fill" and isinstance(color, dict):
                pts = [p for sub in cmd["path"] for p in sub]
                box = (min(p[0] for p in pts) * SS, min(p[1] for p in pts) * SS,
                       max(p[0] for p in pts) * SS, max(p[1] for p in pts) * SS)
                grad, origin = gradient_image(color, box, alpha)
                mask = Image.new("L", img.size, 0)
                md = ImageDraw.Draw(mask)
                for sub in paths:
                    if len(sub) >= 3:
                        md.polygon(sub, fill=255)
                grad_full = Image.new("RGBA", img.size, (0, 0, 0, 0))
                grad_full.paste(grad, origin)
                a = grad_full.split()[3]
                grad_full.putalpha(Image.composite(a, Image.new("L", img.size, 0), mask))
                overlay = grad_full
            elif cmd["op"] == "fill":
                rgba = parse_color(color, alpha)
                for sub in paths:
                    if len(sub) >= 3:
                        d.polygon(sub, fill=rgba)
                    elif len(sub) == 2:
                        d.line(sub, fill=rgba, width=2)
            else:
                rgba = parse_color(color, alpha)
                width = max(1, round(cmd.get("width", 1) * SS))
                for sub in paths:
                    d.line(sub, fill=rgba, width=width, joint="curve")
                    for x, y in (sub[0], sub[-1]):
                        r = width / 2
                        d.ellipse([x - r, y - r, x + r, y + r], fill=rgba)
        elif cmd["op"] == "text":
            text = cmd["text"]
            for emoji, glyph in SUB.items():
                text = text.replace(emoji, glyph)
            font = load_font(cmd["font"])
            if any(ch in text for ch in "★☆☀▶"):
                size = float(re.search(r"(\d+(?:\.\d+)?)px", cmd["font"]).group(1))
                font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", max(6, round(size * SS)))
            rgba = parse_color(color, alpha)
            anchor = {"left": "ls", "center": "ms", "right": "rs"}.get(cmd["align"], "ls")
            pos = (cmd["x"] * SS, cmd["y"] * SS)
            if cmd.get("shadow"):
                shadow = Image.new("RGBA", img.size, (0, 0, 0, 0))
                sd = ImageDraw.Draw(shadow)
                sd.text(pos, text, font=font, fill=parse_color(cmd["shadow"]["color"], alpha), anchor=anchor)
                shadow = shadow.filter(ImageFilter.GaussianBlur(cmd["shadow"]["blur"] * SS / 2))
                img.alpha_composite(apply_clip(shadow, cmd.get("clip")))
            d.text(pos, text, font=font, fill=rgba, anchor=anchor)
        img.alpha_composite(apply_clip(overlay, cmd.get("clip")))
    final = img.convert("RGB").resize((W, H), Image.LANCZOS)
    final.save(out_path, quality=88)
    print(out_path.name, out_path.stat().st_size, "bytes")


SHOTS = [("cover", "1-cover.jpg"), ("gate", "2-sun-gate.jpg"),
         ("title", "3-title.jpg"), ("clear", "4-clear.jpg")]
if __name__ == "__main__":
    (ROOT / "screenshots").mkdir(exist_ok=True)
    for name, filename in SHOTS:
        cmds = json.loads((ROOT / "tools" / "shots-data" / f"{name}.json").read_text())
        render(cmds, ROOT / "screenshots" / filename)
