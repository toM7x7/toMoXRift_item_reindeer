"""Colours the pictures of perf.mjs with what each spot would press. python scripts/hitmap.py <label>..."""
import json,sys
from pathlib import Path
from PIL import Image
O=Path(__file__).resolve().parent.parent/'output';C={'body':(255,150,0),'back':(0,200,90),'sled':(40,120,255),'#':(255,0,0)}
rows=[]
for l in sys.argv[1:]:
    r=[]
    for v in ('side','rear','front'):
        im=Image.open(O/f'hitmap-{l}-{v}.png').convert('RGB');d=json.loads((O/f'hitmap-{l}-{v}.json').read_text())
        t=Image.new('RGBA',(d['w'],d['h']),(0,0,0,0))
        for i,x in enumerate(d['m']):
            c=C.get(x.split(':')[-1]) if x else None
            if c:t.putpixel((i%d['w'],i//d['w']),(*c,120))
        im.paste(Image.new('RGB',im.size),(0,0),Image.new('L',im.size,0));t=t.resize(im.size,0);im.paste(t,(0,0),t);r.append(im.resize((640,450)))
    rows.append(r)
s=Image.new('RGB',(1920,450*len(rows)))
for j,r in enumerate(rows):
    for i,im in enumerate(r):s.paste(im,(i*640,j*450))
s.save(O/'sheet-hitmap.png')
