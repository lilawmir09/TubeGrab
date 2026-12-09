"""TubeGrab app icon generator — Adriana / Product Studio
Renders a 4x supersampled tile then downsamples for crisp edges.
Output: assets/icon.png (512), assets/icon.ico (multi-size), design/icon-256.png
"""
from PIL import Image, ImageDraw
import os

S = 1024  # supersample canvas
BRAND_TOP = (90, 69, 214)
BRAND_BOT = (46, 35, 96)
INK = (255, 255, 255)

def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))

img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# ---- background: vertical brand gradient clipped to a squircle ----
grad = Image.new("RGBA", (S, S))
gd = ImageDraw.Draw(grad)
for y in range(S):
    gd.line([(0, y), (S, y)], fill=lerp(BRAND_TOP, BRAND_BOT, y / (S - 1)) + (255,))

mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, S - 1, S - 1], radius=228, fill=255)
img.paste(grad, (0, 0), mask)
d = ImageDraw.Draw(img)

# ---- soft top highlight (smooth vertical fade, no seam) ----
hl = Image.new("RGBA", (S, S), (0, 0, 0, 0))
hl_alpha = Image.new("L", (1, S))
for y in range(S):
    t = max(0.0, 1.0 - y / (S * 0.62))
    hl_alpha.putpixel((0, y), int(30 * (t ** 1.6)))
hl.putalpha(hl_alpha.resize((S, S)))
hl_mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(hl_mask).rounded_rectangle([0, 0, S - 1, S - 1], radius=228, fill=255)
hl.putalpha(Image.composite(hl.getchannel("A"), Image.new("L", (S, S), 0), hl_mask))
img.alpha_composite(hl)
d = ImageDraw.Draw(img)

# ---- download arrow ----
cx = S // 2
stem_w = 104
stem_top, stem_bot = 262, 612
d.rounded_rectangle([cx - stem_w // 2, stem_top, cx + stem_w // 2, stem_bot],
                    radius=stem_w // 2, fill=INK)

head_w, head_top, apex = 372, 546, 748
d.polygon([(cx - head_w // 2, head_top), (cx + head_w // 2, head_top), (cx, apex)], fill=INK)

# ---- tray bar ----
d.rounded_rectangle([264, 800, 760, 878], radius=39, fill=INK)

img.putalpha(Image.composite(img.getchannel("A"), Image.new("L", (S, S), 0), mask))

out = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # project root
os.makedirs(os.path.join(out, "assets"), exist_ok=True)

master = img.resize((1024, 1024), Image.LANCZOS)
master.save(os.path.join(out, "assets", "icon-1024.png"))
master.resize((512, 512), Image.LANCZOS).save(os.path.join(out, "assets", "icon.png"))
master.resize((256, 256), Image.LANCZOS).save(os.path.join(out, "assets", "icon-256.png"))

# .ico for electron-builder (win) — needs 256px entry, PIL stores all sizes
ico_sizes = [(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)]
master.save(os.path.join(out, "assets", "icon.ico"), format="ICO", sizes=ico_sizes)

os.makedirs(os.path.join(out, "design"), exist_ok=True)
master.resize((256, 256), Image.LANCZOS).save(os.path.join(out, "design", "icon-256.png"))
print("wrote:", [f for f in os.listdir(os.path.join(out, "assets"))])