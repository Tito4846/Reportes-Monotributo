# Genera el ícono de la app (el logo de la barra superior: barras blancas sobre
# el degradé azul del encabezado). Uso: python generar-icono.py <salida.ico> [<salida.png>]
import sys
from PIL import Image, ImageDraw

S = 1024
def degrade(s):
    # Mismo degradé que --degrade-marca: #14264a → #1e40af (60%) → #0e7490, a 120°.
    paradas = [(0, (0x14, 0x26, 0x4a)), (0.6, (0x1e, 0x40, 0xaf)), (1, (0x0e, 0x74, 0x90))]
    img = Image.new('RGB', (s, s))
    px = img.load()
    for y in range(s):
        for x in range(s):
            t = (x * 0.866 + y * 0.5) / (s * 1.366)
            for (a, ca), (b, cb) in zip(paradas, paradas[1:]):
                if t <= b:
                    f = (t - a) / (b - a)
                    px[x, y] = tuple(round(ca[i] + (cb[i] - ca[i]) * f) for i in range(3))
                    break
    return img

fondo = degrade(256).resize((S, S), Image.BICUBIC).convert('RGBA')
mascara = Image.new('L', (S, S), 0)
ImageDraw.Draw(mascara).rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.22), fill=255)
icono = Image.new('RGBA', (S, S), (0, 0, 0, 0))
icono.paste(fondo, (0, 0), mascara)

# Ícono «grafico» (viewBox 24): M3 3v18h18, barras en x=18 (17→9), 13 (17→5), 8 (17→14).
d = ImageDraw.Draw(icono)
escala, margen = S * 0.66 / 18, S * 0.17
p = lambda x, y: (margen + (x - 3) * escala, margen + (y - 3) * escala)
ancho = int(2.6 * escala)
blanco = (255, 255, 255, 255)
for a, b in [((3, 3), (3, 21)), ((3, 21), (21, 21)), ((18, 17), (18, 9)), ((13, 17), (13, 5)), ((8, 17), (8, 14))]:
    d.line([p(*a), p(*b)], fill=blanco, width=ancho)
    for q in (a, b):
        cx, cy = p(*q)
        d.ellipse([cx - ancho / 2, cy - ancho / 2, cx + ancho / 2, cy + ancho / 2], fill=blanco)

icono.save(sys.argv[1], sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
if len(sys.argv) > 2:
    icono.resize((512, 512), Image.LANCZOS).save(sys.argv[2])
