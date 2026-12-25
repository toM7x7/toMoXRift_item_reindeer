"""output/capture のコマを、組ごとに1枚の一覧にする。  python scripts/sheets.py [組の名前 ...]  ->  output/sheet-<組>.png
組は、ファイル名の最後の「-<名前や番号>」を除いた部分（shape-g-front.png と shape-g-side.png は組 shape-g）。
"""
import glob
import os
import re
import sys

from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'output')
groups = {}
for path in sorted(glob.glob(os.path.join(ROOT, 'capture', '*.png'))):
    name = os.path.basename(path)[:-4]
    m = re.match(r'(.+)-([^-]+)$', name)
    if m:
        groups.setdefault(m.group(1), []).append(path)
want = sys.argv[1:]
for g, paths in groups.items():
    if want and g not in want or len(paths) < 2:
        continue
    ims = [Image.open(p).convert('RGB') for p in paths]
    w, h = ims[0].size
    cols = 2 if len(ims) <= 4 else 3 if len(ims) <= 9 else 4
    scale = min(1.0, (1500 if cols == 2 else 1900) / (cols * w))
    tw, th = int(w * scale), int(h * scale)
    rows = (len(ims) + cols - 1) // cols
    sheet = Image.new('RGB', (cols * tw, rows * th), (30, 30, 30))
    for i, im in enumerate(ims):
        sheet.paste(im.resize((tw, th), Image.LANCZOS), ((i % cols) * tw, (i // cols) * th))
    out = os.path.join(ROOT, f'sheet-{g}.png')
    sheet.save(out)
    print(out)
