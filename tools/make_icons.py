"""Genera los iconos PNG de Sonora a partir del monograma acustico vectorial.

Uso: python tools/make_icons.py
"""
from __future__ import annotations

import math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ICONS = ROOT / "icons"
ICONS.mkdir(exist_ok=True)


def cubic_bezier(
    p0: tuple[float, float],
    p1: tuple[float, float],
    p2: tuple[float, float],
    p3: tuple[float, float],
    steps: int = 80,
) -> list[tuple[float, float]]:
    pts: list[tuple[float, float]] = []
    for i in range(steps + 1):
        t = i / steps
        mt = 1.0 - t
        x = (
            (mt**3) * p0[0]
            + 3 * (mt**2) * t * p1[0]
            + 3 * mt * (t**2) * p2[0]
            + (t**3) * p3[0]
        )
        y = (
            (mt**3) * p0[1]
            + 3 * (mt**2) * t * p1[1]
            + 3 * mt * (t**2) * p2[1]
            + (t**3) * p3[1]
        )
        pts.append((x, y))
    return pts


def lerp_color(
    c1: tuple[int, int, int, int],
    c2: tuple[int, int, int, int],
    t: float,
) -> tuple[int, int, int, int]:
    t = max(0.0, min(1.0, t))
    return (
        int(round(c1[0] + (c2[0] - c1[0]) * t)),
        int(round(c1[1] + (c2[1] - c1[1]) * t)),
        int(round(c1[2] + (c2[2] - c1[2]) * t)),
        int(round(c1[3] + (c2[3] - c1[3]) * t)),
    )


def draw_gradient_stroke(
    draw: ImageDraw.ImageDraw,
    pts: list[tuple[float, float]],
    radius: float,
    c_start: tuple[int, int, int, int],
    c_end: tuple[int, int, int, int],
) -> None:
    """Dibuja un trazo suave con extremos redondeados y degradado a lo largo de la curva."""
    n = len(pts)
    if n < 2:
        return
    # Re-muestrea a pasos subpixel para un trazo perfectamente uniforme.
    dense: list[tuple[float, float, float]] = []
    for i in range(n - 1):
        x0, y0 = pts[i]
        x1, y1 = pts[i + 1]
        dist = math.hypot(x1 - x0, y1 - y0)
        sub = max(1, int(math.ceil(dist / max(1.0, radius * 0.25))))
        for j in range(sub):
            frac = j / sub
            t_global = (i + frac) / (n - 1)
            dense.append((x0 + (x1 - x0) * frac, y0 + (y1 - y0) * frac, t_global))
    dense.append((pts[-1][0], pts[-1][1], 1.0))

    for x, y, t in dense:
        col = lerp_color(c_start, c_end, t)
        draw.ellipse([x - radius, y - radius, x + radius, y + radius], fill=col)


def build_background(s: int) -> Image.Image:
    """Degradado diagonal oscuro con brillo ambiental naranja coral en la esquina superior derecha."""
    # Renderiza a baja resolucion (128x128) y escala con BICUBIC para un gradiente suave y rapido.
    g = 128
    bg = Image.new("RGBA", (g, g))
    px = bg.load()
    c_top = (24, 28, 40)
    c_mid = (13, 15, 22)
    c_bot = (7, 8, 12)
    gx, gy = 0.72 * g, 0.20 * g
    gr = 0.68 * g

    for y in range(g):
        for x in range(g):
            t = (x * 0.55 + y * 0.85) / (g * 1.4)
            t = max(0.0, min(1.0, t))
            if t < 0.52:
                k = t / 0.52
                r = c_top[0] + (c_mid[0] - c_top[0]) * k
                grn = c_top[1] + (c_mid[1] - c_top[1]) * k
                b = c_top[2] + (c_mid[2] - c_top[2]) * k
            else:
                k = (t - 0.52) / 0.48
                r = c_mid[0] + (c_bot[0] - c_mid[0]) * k
                grn = c_mid[1] + (c_bot[1] - c_mid[1]) * k
                b = c_mid[2] + (c_bot[2] - c_mid[2]) * k

            d = math.hypot(x - gx, y - gy) / gr
            if d < 1.0:
                glow = (1.0 - d) ** 2.1 * 0.21
                r = r * (1 - glow) + 255 * glow
                grn = grn * (1 - glow) + 122 * glow
                b = b * (1 - glow) + 77 * glow

            px[x, y] = (int(r), int(grn), int(b), 255)

    return bg.resize((s, s), Image.BICUBIC)


def draw_icon(size: int, maskable: bool = False) -> Image.Image:
    """Dibuja el icono a 4x y lo reduce con Lanczos para bordes nitidos."""
    s = size * 4
    bg = build_background(s)

    if maskable:
        canvas = bg
        scale = 0.76
    else:
        mask = Image.new("L", (s, s), 0)
        md = ImageDraw.Draw(mask)
        radius = int(round(s * 0.25))
        md.rounded_rectangle([0, 0, s - 1, s - 1], radius=radius, fill=255)
        canvas = Image.new("RGBA", (s, s), (0, 0, 0, 0))
        canvas.paste(bg, (0, 0), mask)

        # Borde interior fino con brillo sutil
        rim = Image.new("RGBA", (s, s), (0, 0, 0, 0))
        rd = ImageDraw.Draw(rim)
        bw = max(2, int(round(s * 0.010)))
        rd.rounded_rectangle(
            [bw // 2, bw // 2, s - 1 - bw // 2, s - 1 - bw // 2],
            radius=max(1, radius - bw // 2),
            outline=(255, 255, 255, 34),
            width=bw,
        )
        canvas = Image.alpha_composite(canvas, rim)
        scale = 1.0

    # Transforma coordenadas del viewBox 64x64 al lienzo s x s
    def tx(x: float, y: float) -> tuple[float, float]:
        nx = (x - 32.0) * scale + 32.0
        ny = (y - 32.0) * scale + 32.0
        return (nx / 64.0 * s, ny / 64.0 * s)

    unit = (s / 64.0) * scale

    # Capa de resplandor detras del monograma
    glow_layer = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow_layer)

    # Curva superior (Onda A)
    pts_a = (
        cubic_bezier((42.5, 17.8), (39.5, 13.6), (33.2, 12.6), (27.4, 14.4), 64)
        + cubic_bezier((27.4, 14.4), (20.8, 16.4), (18.6, 21.8), (22.2, 25.4), 64)[1:]
        + cubic_bezier((22.2, 25.4), (25.2, 28.4), (31.2, 28.6), (37.2, 29.6), 64)[1:]
    )
    pts_a_px = [tx(x, y) for x, y in pts_a]

    # Curva inferior (Onda B, simetria rotacional 180 grados)
    pts_b = [(64.0 - x, 64.0 - y) for x, y in pts_a]
    pts_b_px = [tx(x, y) for x, y in pts_b]

    # Resplandor sutil detras de las ondas
    glow_col = (255, 122, 77, 68)
    draw_gradient_stroke(gd, pts_a_px, 2.9 * unit, glow_col, glow_col)
    draw_gradient_stroke(gd, pts_b_px, 2.9 * unit, glow_col, glow_col)
    glow_layer = glow_layer.filter(ImageFilter.GaussianBlur(radius=3.2 * unit))
    canvas = Image.alpha_composite(canvas, glow_layer)

    # Capa principal de trazos
    fg = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    fd = ImageDraw.Draw(fg)

    # Ondas acusticas exteriores (arcos de eco)
    def arc_points(cx: float, cy: float, r: float, a0_deg: float, a1_deg: float, steps: int = 36):
        out = []
        for i in range(steps + 1):
            a = math.radians(a0_deg + (a1_deg - a0_deg) * (i / steps))
            out.append(tx(cx + r * math.cos(a), cy + r * math.sin(a)))
        return out

    echo_col = (255, 122, 77, 92)
    echo_r = 1.0 * unit
    draw_gradient_stroke(fd, arc_points(32.0, 32.0, 22.8, -34.0, 2.0), echo_r, echo_col, echo_col)
    draw_gradient_stroke(fd, arc_points(32.0, 32.0, 22.8, 146.0, 182.0), echo_r, echo_col, echo_col)

    # Monograma S principal
    r_main = 2.5 * unit
    draw_gradient_stroke(fd, pts_a_px, r_main, (255, 176, 138, 255), (255, 122, 77, 255))
    draw_gradient_stroke(fd, pts_b_px, r_main, (230, 82, 34, 255), (255, 122, 77, 255))

    canvas = Image.alpha_composite(canvas, fg)
    return canvas.resize((size, size), Image.LANCZOS)


def main() -> None:
    icon_192 = draw_icon(192)
    icon_512 = draw_icon(512)
    icon_192.save(ICONS / "icon-192.png")
    icon_512.save(ICONS / "icon-512.png")
    draw_icon(512, maskable=True).save(ICONS / "icon-maskable-512.png")
    draw_icon(192, maskable=True).save(ICONS / "icon-maskable-192.png")
    icon_512.save(
        ICONS / "sonora.ico",
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    android_launcher = ROOT / "android" / "app" / "src" / "main" / "res" / "mipmap-xxxhdpi" / "ic_launcher.png"
    if android_launcher.parent.exists():
        icon_192.save(android_launcher)
    print("Iconos generados en", ICONS)


if __name__ == "__main__":
    main()
