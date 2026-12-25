"""目盛りつきの拡大図: python scripts/overlay.py <ref> x0 y0 x1 y1 [scale] [step]  -> scripts/logs/grid_<ref>_<x0>_<y0>.png"""
import os, sys
from PIL import Image, ImageDraw
HERE = os.path.dirname(os.path.abspath(__file__))
ref, x0, y0, x1, y1 = sys.argv[1], *map(int, sys.argv[2:6])
k = float(sys.argv[6]) if len(sys.argv) > 6 else 2.0
step = int(sys.argv[7]) if len(sys.argv) > 7 else 20
im = Image.open(os.path.join(HERE, '..', 'refs', ref + '.png')).convert('RGB').crop((x0, y0, x1, y1))
im = im.resize((int((x1 - x0) * k), int((y1 - y0) * k)), Image.LANCZOS)
d = ImageDraw.Draw(im)
for x in range((x0 // step + 1) * step, x1, step):
    X = (x - x0) * k; big = x % (step * 5) == 0
    d.line([(X, 0), (X, im.height)], fill=(255, 0, 255) if big else (255, 255, 0), width=1)
    if big: d.text((X + 2, 2), str(x), fill=(255, 0, 255))
for y in range((y0 // step + 1) * step, y1, step):
    Y = (y - y0) * k; big = y % (step * 5) == 0
    d.line([(0, Y), (im.width, Y)], fill=(255, 0, 255) if big else (255, 255, 0), width=1)
    if big: d.text((2, Y + 2), str(y), fill=(255, 0, 255))
os.makedirs(os.path.join(HERE, 'logs'), exist_ok=True)
out = os.path.join(HERE, 'logs', f'grid_{ref}_{x0}_{y0}.png'); im.save(out); print(out)
