"""トナカイの形・毛の色・骨と骨ごとの重みを、真横の写真 1 枚から作る（fish-kit・文鳥と同じ考え方）。
python making/scripts/deergen.py   ->  public/reindeer.glb, making/scripts/logs/deer_analysis.png

- 体（胴・首・頭・尾）: 写真の輪郭（脚と耳は切り取る）を膨らませる。厚み = gain(x) * sqrt(h)、h は輪郭の中で
  laplace(h) = -4 を解いたもの（円は球に、帯は丸い棒になる）。gain は「その列でいちばん太い所の半幅」が
  WIDTH の値（m）になるように列ごとに決める（上から見た写真と正面の写真で見積もった体の幅）
- 脚: 写真の手前の脚（前・後ろ 1 本ずつ）の骨の線に沿って、骨に直角な向きに脚の太さ（前後）を測り、
  だ円の管にする。左右 2 本ずつ同じ形
- 耳: 手前の耳の輪郭を、くぼんだ葉の形にする（内側は写真、外側は首の毛の色）
- ひづめ・副蹄・目・角・首輪と鈴: 形の式（sdf.py）から作り、頂点色で塗る
- 骨: 28 本（胴 3・首 2・頭・下あご・耳 2・尾、前脚 5×2、後ろ脚 4×2）。どの頂点にも 4 本までの重み
- テクスチャ: 写真そのもの（輪郭の外へ色を押し広げる）

座標（m、実物大）: +Z = 鼻の向き、+Y = 上、+X = トナカイの左（写真に写っている側）。原点は前脚と後ろ脚の間の地面。
GLB の root の extras.deer に骨（名前・親・軸の位置）と目印（ひづめの接地点など）を書く。
"""
import hashlib
import io
import json
import os
import struct
import subprocess
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage, sparse
from scipy.sparse.linalg import spsolve
from scipy.spatial import Delaunay

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import sdf as SD  # noqa: E402
import coat as CO  # noqa: E402

ROOT = os.path.abspath(os.path.join(HERE, '..'))
REF = os.path.join(ROOT, 'refs')
LOG = os.path.join(HERE, 'logs')
OUT = os.path.abspath(os.path.join(ROOT, '..', 'public', 'reindeer.glb'))
CACHE = os.path.join(HERE, 'cache')
BLENDER = os.environ.get('BLENDER', r'C:\Program Files\Blender Foundation\Blender 5.1\blender.exe')
os.makedirs(LOG, exist_ok=True)

# ---------------- landmarks: refs/body_side.png pixels (x right, y down), read off logs/grid_*.png (overlay.py) ----------------
P = dict(
    ground_y=976, withers=(680, 205), shoulder_height=1.15,
    nose=(83, 240), eye=(258, 141, 10),
    gape=[(92, 265), (105, 270), (125, 273), (150, 272), (172, 270)],
    chin=[(232, 289), (190, 291), (160, 294), (135, 294), (112, 288), (98, 278)],
    jaw_hinge=(262, 228),
    ear_near=[(337, 102), (340, 72), (347, 62), (362, 50), (380, 42), (395, 38), (405, 39), (408, 50), (407, 62), (402, 85),
              (392, 100), (375, 114), (357, 125), (345, 118)],
    ear_far=[(243, 49), (256, 43), (272, 49), (287, 61), (297, 75), (288, 81), (270, 85), (256, 87), (245, 74)],
    # the back of the head under the near ear (filled in again after the ear is cut out)
    poll=[(316, 80), (334, 90), (350, 102), (364, 116), (376, 132), (340, 146), (306, 124)],
    ear_base=(350, 113),
    # spine joints: lumbosacral, thoracolumbar, neck base, mid neck, atlas; the tail base and tip
    spine=dict(ls=(1150, 275), tl=(860, 262), nb=(600, 290), mid=(452, 212), atlas=(332, 142)),
    tail=dict(base=(1285, 232), tip=(1368, 420)),
    # the neck/chest boundary (head side of this line goes with the neck)
    neck_line=((640, 228), (522, 565)),
    # near legs: joints from the body down
    fore=dict(top=(690, 235), shoulder=(582, 415), elbow=(617, 545), carpus=(607, 735), fetlock=(613, 898), coronet=(596, 936),
              toe=(552, 975), heel=(633, 962), dew=(641, 931)),
    hind=dict(hip=(1245, 330), stifle=(1188, 560), hock=(1268, 642), fetlock=(1236, 900), coronet=(1222, 936),
              toe=(1193, 973), heel=(1268, 960), dew=(1290, 930)),
    # where the legs leave the outline: everything below y in these columns is leg
    cut=[(495, 668, 552)],
)
# half width of the body (m) along the photo's x: the widest point of each column comes out at this
WIDTH = [(84, 0.028), (110, 0.040), (160, 0.050), (215, 0.066), (258, 0.082), (300, 0.080), (345, 0.085), (400, 0.100),
         (470, 0.125), (560, 0.165), (650, 0.205), (760, 0.228), (900, 0.236), (1050, 0.232), (1150, 0.226),
         (1250, 0.200), (1310, 0.150), (1380, 0.060)]
HALF_TRACK = dict(fore=0.135, hind=0.14)          # x of the legs (m)

# ---------------- helpers ----------------
def seg_dist3(v, a, b):
    """distance of points v [N,3] from the segment a-b"""
    ab = b - a
    t = np.clip(((v - a) @ ab) / max(float(ab @ ab), 1e-12), 0, 1)
    return np.linalg.norm(v - (a + t[:, None] * ab), axis=1)


def smax(a, b, k):
    """a smooth maximum (k: how far round the corner is, same units)"""
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return a * (1 - h) + b * h + k * h * (1 - h)


def ss(e0, e1, x):
    t = np.clip((np.asarray(x, float) - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def to_lin(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def bilinear(a, x, y):
    h, w = a.shape[:2]
    x = np.clip(x, 0, w - 1.001); y = np.clip(y, 0, h - 1.001)
    x0 = np.floor(x).astype(np.int64); y0 = np.floor(y).astype(np.int64)
    fx = x - x0; fy = y - y0
    if a.ndim == 3:
        fx = fx[..., None]; fy = fy[..., None]
    return ((a[y0, x0] * (1 - fx) + a[y0, x0 + 1] * fx) * (1 - fy) + (a[y0 + 1, x0] * (1 - fx) + a[y0 + 1, x0 + 1] * fx) * fy)


def poly_mask(poly, shape):
    img = Image.new('L', (shape[1], shape[0]), 0)
    ImageDraw.Draw(img).polygon([tuple(p) for p in poly], fill=255)
    return np.asarray(img) > 127


def seg_t(px, py, a, b):
    ax, ay = a; bx, by = b
    dx, dy = bx - ax, by - ay
    t = np.clip(((px - ax) * dx + (py - ay) * dy) / max(dx * dx + dy * dy, 1e-9), 0, 1)
    return t, np.hypot(px - (ax + t * dx), py - (ay + t * dy))


def line_dist(px, py, line):
    d = np.full(np.shape(px), 1e9)
    for a, b in zip(line[:-1], line[1:]):
        d = np.minimum(d, seg_t(px, py, a, b)[1])
    return d


def fill_from(img, valid):
    out = img * valid[..., None]
    wgt = valid.astype(np.float32)
    for r in (2, 4, 8, 16, 32, 64, 128):
        fb = ndimage.uniform_filter(out, size=(2 * r + 1, 2 * r + 1, 1), mode='nearest')
        wb = ndimage.uniform_filter(wgt, size=2 * r + 1, mode='nearest')
        need = wgt < 0.5
        out = np.where(need[..., None], fb / np.maximum(wb, 1e-5)[..., None], out)
        wgt = np.where(need, (wb > 1e-3).astype(np.float32), wgt)
    return out.astype(np.float32)


def hex_points(x0, y0, x1, y1, s):
    ys = np.arange(y0, y1, s * 0.8660254)
    pts = []
    for j, y in enumerate(ys):
        xs = np.arange(x0 + (s / 2 if j % 2 else 0), x1, s)
        pts.append(np.stack([xs, np.full_like(xs, y)], -1))
    return np.concatenate(pts)


def thin(points, s):
    kept, grid = [], {}
    for p in points:
        cx, cy = int(p[0] // s), int(p[1] // s)
        ok = True
        for i in (cx - 1, cx, cx + 1):
            for j in (cy - 1, cy, cy + 1):
                for q in grid.get((i, j), ()):
                    if (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 < s * s:
                        ok = False
                        break
                if not ok:
                    break
            if not ok:
                break
        if ok:
            grid.setdefault((cx, cy), []).append(p)
            kept.append(p)
    return np.array(kept)


def ordered_rim(mask, spacing):
    """the outline of a mask as evenly spaced points in order round it"""
    from skimage import measure
    c = max(measure.find_contours(mask.astype(np.float32), 0.5), key=len)
    pts = c[:, ::-1]
    seg = np.cumsum(np.r_[0, np.hypot(*np.diff(pts, axis=0).T)])
    t = np.arange(0, seg[-1], spacing)
    return np.stack([np.interp(t, seg, pts[:, 0]), np.interp(t, seg, pts[:, 1])], -1)


# ---------------- the photo ----------------
class Photo:
    def __init__(self):
        self.src = np.asarray(Image.open(os.path.join(REF, 'body_side.png')).convert('RGB'), np.float32) / 255
        raw = self.src.copy()
        self.H, self.W = self.src.shape[:2]
        self.S = P['shoulder_height'] / float(P['ground_y'] - P['withers'][1])     # m per pixel
        self.X0 = (P['fore']['fetlock'][0] + P['hind']['fetlock'][0]) / 2
        self.Y0 = float(P['ground_y'])
        s = self.src
        green = s[..., 1] - np.maximum(s[..., 0], s[..., 2])
        border = np.concatenate([green[:12].ravel(), green[-12:].ravel(), green[:, :12].ravel(), green[:, -12:].ravel()])
        self.key = np.clip(green / float(np.median(border)), 0, 1)
        m = ndimage.gaussian_filter(1 - self.key, 1.0) > 0.5
        lab, n = ndimage.label(m)
        m = lab == (1 + int(np.argmax(ndimage.sum(m, lab, range(1, n + 1)))))
        self.animal = ndimage.binary_fill_holes(m)
        shape = (self.H, self.W)
        yy, xx = np.mgrid[0:self.H, 0:self.W]
        legs = np.zeros(shape, bool)
        for x0, x1, cy in P['cut']:
            legs |= (yy > cy) & (xx > x0) & (xx < x1)
        g = np.array(CO.GROIN, float)
        legs |= (yy > np.interp(xx, g[:, 0], g[:, 1])) & (xx > g[0, 0]) & (xx < g[-1, 0])
        self.legs_mask = self.animal & legs
        ears = poly_mask(P['ear_near'], shape) | poly_mask(P['ear_far'], shape)
        b = self.animal & ~legs & ~ears
        b |= poly_mask(P['poll'], shape) & self.animal
        lab, n = ndimage.label(b)
        b = lab == (1 + int(np.argmax(ndimage.sum(b, lab, range(1, n + 1)))))
        self.body = ndimage.gaussian_filter(b.astype(np.float32), 2.0) > 0.5
        self.dist = ndimage.distance_transform_edt(self.body)
        ys, xs = np.nonzero(self.body)
        self.box = (int(xs.min()) - 10, int(ys.min()) - 10, int(xs.max()) + 11, int(ys.max()) + 11)
        self._inflate()
        # the backdrop's green bleeds into the pale mane and the white socks: no pixel may be greener than it is red or blue
        rgb = raw.copy()
        rgb[..., 1] = np.minimum(rgb[..., 1], np.maximum(rgb[..., 0], rgb[..., 2]) * 1.02)
        valid = ndimage.binary_erosion(self.animal, iterations=4) & (self.key < 0.08)
        self.skin = fill_from(rgb, valid)
        ys, xs = np.nonzero(self.animal)
        self.tex_box = (max(0, int(xs.min()) - 24), max(0, int(ys.min()) - 24), min(self.W, int(xs.max()) + 25), min(self.H, int(ys.max()) + 25))

    def to_m(self, px, py):
        """photo pixel -> (z, y) metres"""
        return (self.X0 - np.asarray(px, float)) * self.S, (self.Y0 - np.asarray(py, float)) * self.S

    def to_px(self, z, y):
        return self.X0 - np.asarray(z, float) / self.S, self.Y0 - np.asarray(y, float) / self.S

    def _inflate(self):
        x0, y0, x1, y1 = self.box
        sub = self.body[y0:y1, x0:x1]
        hh, ww = sub.shape[0] // 2, sub.shape[1] // 2
        small = sub[:hh * 2, :ww * 2].reshape(hh, 2, ww, 2).mean((1, 3)) > 0.5
        idx = -np.ones(small.shape, np.int64)
        n = int(small.sum())
        idx[small] = np.arange(n)
        ys, xs = np.nonzero(small)
        rows, cols, vals = [np.arange(n)], [np.arange(n)], [np.full(n, 4.0)]
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            yy, xx = ys + dy, xs + dx
            ok = (yy >= 0) & (yy < hh) & (xx >= 0) & (xx < ww)
            j = np.where(ok, idx[np.clip(yy, 0, hh - 1), np.clip(xx, 0, ww - 1)], -1)
            keep = j >= 0
            rows.append(np.arange(n)[keep]); cols.append(j[keep]); vals.append(np.full(int(keep.sum()), -1.0))
        A = sparse.csr_matrix((np.concatenate(vals), (np.concatenate(rows), np.concatenate(cols))), shape=(n, n))
        h = np.zeros(small.shape)
        h[small] = spsolve(A.tocsc(), np.full(n, 4.0)) * 4.0
        self._h = h
        # gain per column: the widest point of the column comes out at WIDTH (the head's columns measured on the head only)
        H = np.sqrt(np.maximum(h, 0))
        cols_x = x0 + np.arange(ww) * 2 + 1.0
        yy = y0 + np.arange(hh)[:, None] * 2 + 1.0
        head = self.w_head_zone(np.broadcast_to(cols_x[None, :], H.shape), np.broadcast_to(yy, H.shape)) > 0.5
        Hh = np.where(head, H, 0).max(0)
        Ha = H.max(0)
        use = np.where((cols_x < 345) & (Hh > 1), Hh, Ha)
        wx, wv = np.array(WIDTH).T
        target = np.interp(cols_x, wx, wv) / self.S
        gain = np.where(use > 2, target / np.maximum(use, 1e-6), 1.0)
        gain = ndimage.gaussian_filter1d(np.clip(gain, 0.2, 2.0), 6)
        self.gain_x, self.gain_v = cols_x, gain

    def w_head_zone(self, px, py):
        """1 on the head (in front of a line behind the jaw and the ear base)"""
        a, b = (382, 112), (262, 318)
        L = float(np.hypot(b[0] - a[0], b[1] - a[1]))
        nx, ny = (b[1] - a[1]) / L, -(b[0] - a[0]) / L
        return ss(-14, 14, -((px - a[0]) * nx + (py - a[1]) * ny))

    def thick(self, px, py):
        """half thickness (photo pixels)"""
        x0, y0 = self.box[:2]
        px, py = np.asarray(px, float), np.asarray(py, float)
        h = bilinear(self._h, (px - x0) / 2 - 0.25, (py - y0) / 2 - 0.25)
        return np.sqrt(np.maximum(h, 0)) * np.interp(px, self.gain_x, self.gain_v)

    def uv(self, px, py):
        """the side photo fills the top SIDE_V of the texture"""
        x0, y0, x1, y1 = self.tex_box
        return np.stack([(np.asarray(px, float) - x0) / (x1 - x0), (np.asarray(py, float) - y0) / (y1 - y0) * SIDE_V], -1)

    def atlas(self, cloth):
        """top: the side photo; below: the back from the photo from above (left), the saddle cloth (right)"""
        x0, y0, x1, y1 = self.tex_box
        im = Image.new('RGB', (ATLAS, ATLAS))
        side = Image.fromarray((np.clip(self.skin[y0:y1, x0:x1], 0, 1) * 255 + 0.5).astype(np.uint8), 'RGB')
        rows = round(ATLAS * SIDE_V)
        im.paste(side.resize((ATLAS, rows), Image.LANCZOS), (0, 0))
        # the back: along (z) the same u as the side photo, across (x) +-BACK_X
        top = np.asarray(Image.open(os.path.join(REF, 'body_top.png')).convert('RGB'), np.float32) / 255
        green = top[..., 1] - np.maximum(top[..., 0], top[..., 2])
        ok = ndimage.binary_erosion(green < 0.04, iterations=5)
        top[..., 1] = np.minimum(top[..., 1], np.maximum(top[..., 0], top[..., 2]) * 1.02)
        top = fill_from(top, ok)
        h2 = ATLAS - rows
        w2 = round(ATLAS * BACK_U)
        zpx = x0 + (np.arange(w2) + 0.5) / ATLAS * (x1 - x0) + BACK_X0
        tx = 30 + (zpx - 83) * 1.1354
        mid = np.interp(tx, [30, 300, 640, 1000, 1400, 1500], [510, 450, 425, 445, 480, 490])
        half = np.interp(zpx, *np.array(WIDTH).T)
        wide = np.interp(tx, [0, 300, 560, 700, 1000, 1300, 1500], [40, 110, 190, 205, 230, 190, 60])       # half width in the photo
        xm = ((np.arange(h2) + 0.5) / h2 * 2 - 1) * BACK_X
        sy = mid[None, :] + xm[:, None] / np.maximum(half, 0.05)[None, :] * wide[None, :]
        back = bilinear(top, np.broadcast_to(tx[None, :], sy.shape), sy)
        im.paste(Image.fromarray((np.clip(back, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGB'), (0, rows))
        im.paste(cloth.resize((ATLAS - w2, h2), Image.LANCZOS), (w2, rows))
        return im


# the texture: a square; the side photo on top, below it the back (left BACK_U) and the saddle cloth (the rest)
ATLAS, SIDE_V, BACK_U, BACK_X, BACK_X0 = 1024, 0.76, 0.74, 0.26, 300.0


def cloth_image(n=512):
    """the saddle cloth: red wool with a woven border and rows of a snow-crystal and diamond pattern (drawn on a coarse grid of stitches)"""
    red, dark, cream, gold = (150, 26, 30), (92, 14, 22), (238, 226, 204), (206, 158, 70)
    W, H = 96, 88
    im = Image.new('RGB', (W, H), red)
    px = im.load()
    def put(x, y, c):
        if 0 <= x < W and 0 <= y < H:
            px[x, y] = c
    star = ['...x...', '.x.x.x.', '..xxx..', 'xxx.xxx', '..xxx..', '.x.x.x.', '...x...']
    for y in range(H):
        for x in range(W):
            e = min(x, y, W - 1 - x, H - 1 - y)
            if e < 2:
                put(x, y, gold)
            elif e < 4:
                put(x, y, dark)
            elif e == 5 and (x + y) % 4 < 2:
                put(x, y, cream)
            elif e == 7:
                put(x, y, cream)
    # the cloth is read down both sides: v runs from the left hem over the back to the right hem
    for band in (14, 34, H - 41, H - 21):
        for cx in range(12, W - 14, 12):
            for j, r in enumerate(star):
                for i, c in enumerate(r):
                    if c == 'x':
                        put(cx + i, band + j, cream)
            put(cx + 9, band + 2, gold); put(cx + 9, band + 3, gold); put(cx + 9, band + 4, gold); put(cx + 8, band + 3, gold); put(cx + 10, band + 3, gold)
    for y in (24, 30, H - 31, H - 25):
        for x in range(9, W - 9):
            put(x, y, gold if (x // 2) % 2 else dark)
    big = np.asarray(im.resize((W * 8, H * 8), Image.NEAREST), np.float32)
    # stitches: a little V in every cell
    yy, xx = np.mgrid[0:H * 8, 0:W * 8]
    v = 0.80 + 0.20 * np.abs(np.sin((yy + np.abs(xx % 8 - 3.5) * 1.4) * np.pi / 8)) ** 0.7
    v *= 0.90 + 0.10 * np.clip(np.minimum(xx % 8, 7 - xx % 8), 0, 2) / 2
    rng = np.random.default_rng(3)
    v *= 1 + ndimage.gaussian_filter(rng.standard_normal(v.shape), 2) * 0.12
    return Image.fromarray(np.clip(big * v[..., None], 0, 255).astype(np.uint8), 'RGB').resize((n, n), Image.LANCZOS)


# ---------------- skeleton ----------------
BONES = []           # (name, parent, pivot (x, y, z) m)


def bone(name, parent, pivot):
    BONES.append((name, parent, [float(v) for v in pivot]))
    return len(BONES) - 1


def skeleton(Ph):
    def m3(p, x=0.0):
        z, y = Ph.to_m(*p)
        return (x, float(y), float(z))
    sp, fo, hi = P['spine'], P['fore'], P['hind']
    mid_trunk = ((sp['ls'][0] + sp['tl'][0]) / 2, (sp['ls'][1] + sp['tl'][1]) / 2 + 40)
    bone('loin', None, m3(mid_trunk))
    bone('pelvis', 'loin', m3(sp['ls']))
    bone('chest', 'loin', m3(sp['tl']))
    bone('neck', 'chest', m3(sp['nb']))
    bone('neck2', 'neck', m3(sp['mid']))
    bone('head', 'neck2', m3(sp['atlas']))
    bone('jaw', 'head', m3(P['jaw_hinge']))
    bone('tail', 'pelvis', m3(P['tail']['base']))
    eb = P['ear_base']
    ex = float(Ph.thick(*eb) * Ph.S) * 0.8
    bone('earL', 'head', m3(eb, ex))
    bone('earR', 'head', m3(eb, -ex))
    for side, sx in (('L', 1), ('R', -1)):
        tf, th = HALF_TRACK['fore'] * sx, HALF_TRACK['hind'] * sx
        bone('scap' + side, 'chest', m3(fo['top'], tf * 0.7))
        bone('hum' + side, 'scap' + side, m3(fo['shoulder'], tf * 0.95))
        bone('rad' + side, 'hum' + side, m3(fo['elbow'], tf))
        bone('can' + side, 'rad' + side, m3(fo['carpus'], tf))
        bone('fhoof' + side, 'can' + side, m3(fo['fetlock'], tf))
        bone('fem' + side, 'pelvis', m3(hi['hip'], th * 0.9))
        bone('tib' + side, 'fem' + side, m3(hi['stifle'], th))
        bone('met' + side, 'tib' + side, m3(hi['hock'], th))
        bone('hhoof' + side, 'met' + side, m3(hi['fetlock'], th))


def B(name):
    for i, b in enumerate(BONES):
        if b[0] == name:
            return i
    raise KeyError(name)


def top4(W):
    """[N, nbones] -> joints [N,4] uint8, weights [N,4] float (normalised)"""
    idx = np.argsort(-W, axis=1)[:, :4]
    w = np.take_along_axis(W, idx, 1)
    w = w / np.maximum(w.sum(1, keepdims=True), 1e-9)
    return idx.astype(np.uint8), w.astype(np.float32)


# ---------------- the coat: trunk, neck, head and the four legs in one skin ----------------
COAT_TRIS = 11000


def coat_mesh(Ph):
    field = CO.Field(Ph, poly_mask)
    x0, y0, x1, y1 = Ph.tex_box
    z1, yt = Ph.to_m(x0, y0)
    z0, _ = Ph.to_m(x1, y1)
    yb = float(Ph.to_m(0, 944)[1])
    box = ([-0.27, yb, float(z0)], [0.27, float(yt), float(z1)])
    s = SD.Sdf(field, *box)
    # taking the skin out of the field is the slow part: keep it while the field is the same
    sig = hashlib.sha1(b'coat1' + b''.join(np.float32(a).tobytes() for a in [field.trunk[0]] + [field.legs[k][0][0] for k in field.legs] + [field.legs[k][1] for k in field.legs] + list(box))).hexdigest()[:20]
    path = os.path.join(CACHE, 'skin_' + sig + '.npz')
    if os.path.exists(path):
        with np.load(path) as d_:
            v, f = d_['v'], d_['f']
    else:
        _, v, f = CO.extract(field, *box, 0.0065)
        v = v.astype(np.float32); np.savez_compressed(path, v=v, f=f)
    v, f = decimate({'coat': (v, f, COAT_TRIS)})['coat']
    v, n, f = SD.finish(s, v, f, 0.0065)
    # the mouth: two rows of points either side of its line
    g = P['gape']
    for off in (-1.6, 1.6):
        px, py = Ph.to_px(v[:, 2], v[:, 1])
        d = line_dist(px, py, g)
        ly = np.interp(px, [q[0] for q in g], [q[1] for q in g])
        near = (d < 34) & (px < g[-1][0] + 2)
        v, f = CO.split_along(v, f, (py - ly) - off, near)
    # the rump and tail: the outline's little steps show as scales there, so the skin is evened out
    soft = (1 - ss(-0.47, -0.36, v[:, 2])) * ss(0.70, 0.80, v[:, 1])
    v = v + (CO.smooth_weights(v, f, 14) - v) * soft[:, None]
    n = SD.grad(s, v, 0.0016)
    n /= np.maximum(np.linalg.norm(n, axis=1), 1e-9)[:, None]
    fn = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    own = np.zeros_like(v)
    for i in range(3):
        np.add.at(own, f[:, i], fn)
    own = CO.smooth_weights(own / np.maximum(np.linalg.norm(own, axis=1), 1e-12)[:, None], f, 3)
    n = n * (1 - soft)[:, None] + own * soft[:, None]
    n /= np.maximum(np.linalg.norm(n, axis=1), 1e-9)[:, None]
    px, py = Ph.to_px(v[:, 2], v[:, 1])
    t, fo, hi = field.parts(v)
    half = np.maximum(Ph.thick(px, py) * Ph.S, 0.03)
    sgn = np.sign(v[:, 0])
    legness = ss(-0.012, 0.012, t - np.minimum(fo, hi))
    xrel = np.clip(v[:, 0] / half, -1, 1) * (1 - legness) + sgn * legness
    W = body_weights(Ph, px, py, xrel)
    for kind, names, d in (('fore', ('rad', 'can', 'fhoof'), fo), ('hind', ('tib', 'met', 'hhoof'), hi)):
        L = P[kind]
        chain = np.array([L['shoulder'], L['elbow'], L['carpus'], L['fetlock'], L['coronet']] if kind == 'fore'
                         else [L['hip'], L['stifle'], L['hock'], L['fetlock'], L['coronet']], float)
        ln = np.hypot(*np.diff(chain, axis=0).T)
        seg = np.cumsum(np.r_[0, ln])
        st = [seg_t(px, py, a, b) for a, b in zip(chain[:-1], chain[1:])]
        k = np.argmin(np.stack([q[1] for q in st]), 0)
        spar = np.choose(k, [seg[i] + st[i][0] * ln[i] for i in range(4)])
        u1, u2 = ss(seg[2] - 18, seg[2] + 18, spar), ss(seg[3] - 10, seg[3] + 10, spar)
        mine = (ss(-0.006, 0.02, t - d) if kind == 'fore' else ss(-0.006, 0.025, t - d)) * ((fo < hi) if kind == 'fore' else (hi <= fo))
        into = ss(seg[1] - 30, seg[1] + 22, spar) * mine
        Wl = np.zeros_like(W)
        for side, sx in (('L', 1), ('R', -1)):
            on = sgn == sx
            Wl[on, B(names[0] + side)] = (1 - u1)[on]
            Wl[on, B(names[1] + side)] = (u1 * (1 - u2))[on]
            Wl[on, B(names[2] + side)] = u2[on]
        W = W * (1 - into)[:, None] + Wl * into[:, None]
    # the jaw: which side of the mouth's line
    g = P['gape']
    ly = np.interp(px, [q[0] for q in g], [q[1] for q in g])
    lower = poly_mask(g + P['chin'] + [(g[0][0] - 12, 300), (g[0][0] - 12, g[0][1])], (Ph.H, Ph.W)).astype(np.float32)
    lower = ndimage.maximum_filter(lower, 7)
    j = np.where((py > ly) & (bilinear(lower, px, py) > 0.5), 1.0, 0.0) * (1 - ss(g[-1][0] - 6, g[-1][0] + 26, px))
    hd = W[:, B('head')] + W[:, B('jaw')]
    fixed = (line_dist(px, py, g) < 30) & (px < g[-1][0] + 30)
    W = CO.smooth_weights(W, f, 2)
    tot = np.where(fixed, 1.0, 0.0)
    W = W * (1 - tot)[:, None]
    W[:, B('jaw')] += tot * j
    W[:, B('head')] += tot * (1 - j)
    del hd
    # where the back's own photo may be used: the trunk and the neck, not the head or the legs
    fur = (1 - Ph.w_head_zone(px, py)) * (1 - legness * ss(560, 600, py)) * ss(300, 380, px)
    return field, dict(pos=v, nrm=n, uv=Ph.uv(px, py), faces=f, W=W, fur=fur)


def saddle(Ph, field):
    """the saddle cloth (textured, part of the coat), a small leather saddle and its girth (hard parts)"""
    z_mid = 0.035
    def section(z, angles):
        y = 0.90
        return CO.wrap(field, [0.0, y, z], [0, 1, 0], [1, 0, 0], angles)
    # cloth: over the back from hem to hem
    zs = np.linspace(-0.27, 0.27, 13)
    an = np.linspace(np.radians(97), np.radians(-97), 23)
    rows = np.stack([section(z, an) for z in zs])                      # [z, angle, 3]
    rows = ndimage.gaussian_filter1d(rows, 0.8, axis=0, mode='nearest')
    du, dv = np.gradient(rows, axis=0), np.gradient(rows, axis=1)
    n = np.cross(du, dv); n /= np.linalg.norm(n, axis=2, keepdims=True)
    if (n[:, 11, 1]).mean() < 0:
        n = -n
    top = rows + n * 0.012
    uu = np.linspace(0, 1, len(zs)); vv = np.linspace(0, 1, len(an))
    x0 = BACK_U + 0.004; y0 = SIDE_V + 0.004
    uv = np.stack(np.broadcast_arrays(x0 + uu[:, None] * (1 - x0 - 0.004), y0 + vv[None, :] * (1 - y0 - 0.004)), -1)
    A, C = len(zs), len(an)
    F = []
    for i in range(A - 1):
        for k in range(C - 1):
            a, b, c, d = i * C + k, i * C + k + 1, (i + 1) * C + k, (i + 1) * C + k + 1
            F += [[a, b, c], [b, d, c]]
    pos, nrm, tex = top.reshape(-1, 3), n.reshape(-1, 3), uv.reshape(-1, 2)
    # the hem: the edge turned down onto the coat
    loop = [i * C for i in range(A)] + [(A - 1) * C + k for k in range(1, C)] + [i * C + C - 1 for i in range(A - 2, -1, -1)] + [k for k in range(C - 2, 0, -1)]
    base = len(pos)
    under = rows.reshape(-1, 3)[loop] - nrm[loop] * 0.004
    mid = pos[loop].mean(0)
    out = pos[loop] - mid; out -= nrm[loop] * np.einsum('ij,ij->i', out, nrm[loop])[:, None]; out /= np.linalg.norm(out, axis=1, keepdims=True)
    pos = np.vstack([pos, pos[loop], under]); nrm = np.vstack([nrm, out, out]); tex = np.vstack([tex, tex[loop], tex[loop]])
    m = len(loop)
    for i in range(m):
        a, b = base + i, base + (i + 1) % m
        F += [[a, b, a + m], [b, b + m, a + m]]
    F = np.array(F)
    fn = np.cross(pos[F[:, 1]] - pos[F[:, 0]], pos[F[:, 2]] - pos[F[:, 0]])
    F = np.where((np.einsum('ij,ij->i', fn, nrm[F].mean(1)) < 0)[:, None], F[:, ::-1], F)
    def trunk_w(p, x=None):
        px, py = Ph.to_px(p[:, 2], p[:, 1])
        W = body_weights(Ph, px, np.clip(py, 215, 520), np.zeros(len(p)))
        # it goes with the trunk only (the shoulder blades slide under it)
        keep = [B('loin'), B('pelvis'), B('chest')]
        W2 = np.zeros_like(W); W2[:, keep] = W[:, keep]
        return W2 / np.maximum(W2.sum(1, keepdims=True), 1e-9)
    cloth = dict(pos=pos, nrm=nrm, uv=tex, faces=F, W=trunk_w(pos), fur=np.full(len(pos), -1.0))
    y_back = float(section(z_mid, [0.0])[0][1])
    # the girth, under the belly from hem to hem
    ga = np.linspace(np.radians(92), np.radians(268), 26)
    g_ring = section(0.13, ga)
    gv, gn, gf = CO.strap(g_ring, np.array([0, 0.9, 0.13]), 0.022, 0.004, closed=False)
    girth = dict(pos=gv, nrm=gn, faces=gf, W=trunk_w(gv))
    # the saddle: a low leather seat with a rounded pommel and cantle
    pad = SD.ell(0.130, 0.044, 0.205).move(0, y_back + 0.010, z_mid)
    t, u = y_back + 0.052, z_mid
    pommel = SD.union(SD.capsule((-0.045, t - 0.012, u + 0.148), (0, t + 0.006, u + 0.160), 0.024, 0.026), SD.capsule((0.045, t - 0.012, u + 0.148), (0, t + 0.006, u + 0.160), 0.024, 0.026), k=0.02)
    cantle = SD.union(SD.capsule((-0.088, t - 0.020, u - 0.150), (0, t + 0.004, u - 0.178), 0.022, 0.024), SD.capsule((0.088, t - 0.020, u - 0.150), (0, t + 0.004, u - 0.178), 0.022, 0.024), k=0.02)
    seat = SD.union(pad, pommel, cantle, k=0.04)
    return cloth, girth, seat, y_back, trunk_w


def body_weights(Ph, px, py, xrel):
    nb = len(BONES)
    W = np.zeros((len(px), nb))
    sp = P['spine']
    # trunk: by x
    xs = px
    t_ls = ss(sp['ls'][0] - 70, sp['ls'][0] + 70, xs)          # 1 behind the lumbosacral joint
    t_tl = ss(sp['tl'][0] - 110, sp['tl'][0] + 110, xs)        # 1 behind the thoracolumbar joint
    trunk = np.stack([t_tl * (1 - t_ls), t_ls, 1 - t_tl], -1)   # loin, pelvis, chest
    # neck and head: along the line neck base -> mid neck -> atlas -> nose
    chain = [sp['nb'], sp['mid'], sp['atlas'], P['nose']]
    segs = [seg_t(px, py, a, b) for a, b in zip(chain[:-1], chain[1:])]
    lens = [float(np.hypot(b[0] - a[0], b[1] - a[1])) for a, b in zip(chain[:-1], chain[1:])]
    dists = np.stack([s[1] for s in segs], -1)
    k = np.argmin(dists, 1)
    tt = np.choose(k, [s[0] for s in segs])
    s_par = np.choose(k, [np.cumsum([0] + lens)[i] + segs[i][0] * lens[i] for i in range(3)])
    del tt
    s_mid, s_at = lens[0], lens[0] + lens[1]
    u_mid = ss(s_mid - 55, s_mid + 55, s_par)
    u_at = ss(s_at - 20, s_at + 22, s_par)
    neckw = np.stack([1 - u_mid, u_mid * (1 - u_at), u_at], -1)  # neck, neck2, head
    # which of the two: in front of the neck line goes with the neck
    (ax, ay), (bx, by) = P['neck_line']
    L = float(np.hypot(bx - ax, by - ay))
    side = -((px - ax) * (by - ay) - (py - ay) * (bx - ax)) / L    # + = towards the head
    wn = ss(-45, 45, side)
    # the head itself is rigid: the head zone overrides the chain
    wh = Ph.w_head_zone(px, py)
    neckw = neckw * (1 - wh)[:, None] + np.stack([np.zeros_like(wh), np.zeros_like(wh), wh], -1)
    W[:, B('loin')] = trunk[:, 0] * (1 - wn)
    W[:, B('pelvis')] = trunk[:, 1] * (1 - wn)
    W[:, B('chest')] = trunk[:, 2] * (1 - wn)
    W[:, B('neck')] = neckw[:, 0] * wn
    W[:, B('neck2')] = neckw[:, 1] * wn
    W[:, B('head')] = neckw[:, 2] * wn
    # tail
    tb, tp = P['tail']['base'], P['tail']['tip']
    TL = float(np.hypot(tp[0] - tb[0], tp[1] - tb[1]))
    along = ((px - tb[0]) * (tp[0] - tb[0]) + (py - tb[1]) * (tp[1] - tb[1])) / TL
    across = np.abs((px - tb[0]) * (tp[1] - tb[1]) - (py - tb[1]) * (tp[0] - tb[0])) / TL
    wt = ss(-18, 22, along) * (1 - ss(40, 70, across)) * ss(1180, 1270, px)
    W *= (1 - wt)[:, None]; W[:, B('tail')] += wt
    # lower jaw
    lower = poly_mask(P['gape'] + P['chin'], (Ph.H, Ph.W)).astype(np.float32)
    lower = ndimage.gaussian_filter(lower, 2.0)
    wj = np.clip(bilinear(lower, px, py) * 1.6, 0, 1) * (1 - ss(225, 250, px))
    W *= (1 - wj)[:, None]; W[:, B('jaw')] += wj
    # shoulders and haunches go with the legs (on their own side)
    fo, hi = P['fore'], P['hind']
    for side_name, sx in (('L', 1.0), ('R', -1.0)):
        f_side = ss(-0.1, 0.75, xrel * sx)
        _, ds = seg_t(px, py, fo['top'], fo['shoulder'])
        _, dh = seg_t(px, py, fo['shoulder'], fo['elbow'])
        ws = np.exp(-(ds / 55) ** 2) * 0.7
        wh_ = np.exp(-(dh / 50) ** 2) * 0.85
        _, df = seg_t(px, py, hi['hip'], hi['stifle'])
        _, dt = seg_t(px, py, hi['stifle'], hi['hock'])
        wf = np.exp(-(df / 70) ** 2) * 0.85
        wtb = np.exp(-(dt / 45) ** 2) * 0.9
        lw = np.stack([ws, wh_, wf, wtb], -1) * f_side[:, None]
        lw *= (1 - wj - wt)[:, None].clip(0, 1)
        tot = np.clip(lw.sum(1), 0, 0.92)
        lw = lw / np.maximum(lw.sum(1, keepdims=True), 1e-9) * tot[:, None]
        W *= (1 - tot)[:, None]
        for j, nm in enumerate(('scap', 'hum', 'fem', 'tib')):
            W[:, B(nm + side_name)] += lw[:, j]
    return W


# ---------------- ears ----------------
def ear_mesh(Ph):
    poly = np.array(P['ear_near'], float)
    mask = poly_mask(P['ear_near'], (Ph.H, Ph.W))
    ys, xs = np.nonzero(mask)
    rim = ordered_rim(mask, 6.0)
    inner = hex_points(xs.min(), ys.min(), xs.max(), ys.max(), 10.0)
    dm = ndimage.distance_transform_edt(mask)
    inner = inner[bilinear(dm, inner[:, 0], inner[:, 1]) > 2.5]
    pts = np.vstack([rim, inner])
    tri = Delaunay(pts).simplices
    cen = pts[tri].mean(1)
    tri = tri[bilinear(mask.astype(np.float32), cen[:, 0], cen[:, 1]) > 0.5]
    base = np.array(P['ear_base'], float)
    tip = poly[np.argmax(np.hypot(*(poly - base).T))]
    axis = (tip - base) / np.linalg.norm(tip - base)
    across = np.array([-axis[1], axis[0]])
    al = (pts - base) @ axis
    ac = (pts - base) @ across
    width = np.abs(ac).max()
    cup = (1 - (ac / max(width, 1)) ** 2) * np.clip(al / np.linalg.norm(tip - base), 0, 1) ** 0.6 * 9.0   # px, inwards
    rim_d = bilinear(dm, pts[:, 0], pts[:, 1])
    thick = np.clip(rim_d, 0, 3) * 0.7 + 0.6                      # px either side
    z, y = Ph.to_m(pts[:, 0], pts[:, 1])
    bz, by = Ph.to_m(*base)
    uv_in = Ph.uv(pts[:, 0], pts[:, 1])
    back = pts + np.array([110, 120])
    uv_out = Ph.uv(back[:, 0], back[:, 1])
    out = []
    ebone = {'L': B('earL'), 'R': B('earR')}
    for side, sx in (('L', 1), ('R', -1)):
        bx = BONES[ebone[side]][2][0]
        # the ear stands out from the head: tilted outward about the axis along the head (z) through its base
        tilt = np.radians(52)
        lx_in = -(cup + thick) * Ph.S                               # inner face (towards the head = -x local)
        lx_out = -(cup - thick) * Ph.S
        def place(lx):
            yy, zz = y - by, z - bz
            xx = lx * np.cos(tilt) + yy * np.sin(tilt)
            yy2 = -lx * np.sin(tilt) + yy * np.cos(tilt)
            return np.stack([bx + sx * xx, by + yy2, zz + bz], -1)
        pin, pout = place(lx_in), place(lx_out)
        pos = np.vstack([pout, pin])                                # outer face first (the photographed inside of the ear faces out)
        n = len(pts)
        f_out = tri.copy()
        f_in = tri[:, ::-1] + n
        faces = np.vstack([f_out, f_in])
        # close the rim
        rr = np.arange(len(rim))
        rn = (rr + 1) % len(rim)
        faces = np.vstack([faces, np.stack([rr, rr + n, rn], -1), np.stack([rn, rr + n, rn + n], -1)])
        tri3 = pos[faces]
        fnn = np.cross(tri3[:, 1] - tri3[:, 0], tri3[:, 2] - tri3[:, 0])
        nrm = np.zeros_like(pos)
        for i in range(3):
            np.add.at(nrm, faces[:, i], fnn)
        nrm /= np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-12)
        # make the outer (photographed) face point outward (+x on the left ear)
        if (nrm[:n, 0] * sx).mean() < 0:
            faces = faces[:, ::-1]; nrm = -nrm
        uv = np.vstack([uv_in, uv_out])
        W = np.zeros((len(pos), len(BONES))); W[:, ebone[side]] = 1
        out.append(dict(pos=pos, nrm=nrm, uv=uv, faces=faces, W=W, fur=np.ones(len(pos))))
    return out


# ---------------- the hard parts (vertex colours) ----------------
EDGE = 2.4


def decimate(raw):
    os.makedirs(CACHE, exist_ok=True)
    out, todo = {}, []
    for key, (v, f, target) in raw.items():
        h = hashlib.sha1(np.ascontiguousarray(v, np.float32).tobytes() + np.ascontiguousarray(f, np.int32).tobytes() + str(target).encode()).hexdigest()[:20]
        path = os.path.join(CACHE, h + '.npz')
        if os.path.exists(path):
            with np.load(path) as d:
                out[key] = (d['v'], d['f'])
        else:
            todo.append((key, path))
    if todo:
        src, dst = os.path.join(CACHE, '_in.npz'), os.path.join(CACHE, '_out.npz')
        pack = dict(count=len(todo))
        for i, (key, _) in enumerate(todo):
            pack[f'v{i}'], pack[f'f{i}'], pack[f't{i}'] = raw[key][0].astype(np.float32), raw[key][1].astype(np.int32), raw[key][2]
        np.savez(src, **pack)
        r = subprocess.run([BLENDER, '-b', '--factory-startup', '-P', os.path.join(HERE, 'decimate_blender.py'), '--', src, dst], capture_output=True, text=True)
        if r.returncode or not os.path.exists(dst):
            raise RuntimeError('Blender could not reduce the faces:\n' + r.stdout[-2000:] + r.stderr[-2000:])
        with np.load(dst) as d:
            for i, (key, path) in enumerate(todo):
                np.savez(path, v=d[f'v{i}'], f=d[f'f{i}'])
                out[key] = (d[f'v{i}'], d[f'f{i}'])
        os.remove(src); os.remove(dst)
    return out


def solid(s, cell, target=None):
    v, _, f = SD.mesh(s, cell)
    if target is None:
        target = max(60, int(SD.area(v, f) / (0.433 * (cell * EDGE) ** 2)))
    return (v, f, target)


def hooves(Ph):
    """one cloven hoof and its two dewclaws, around the origin = the fetlock (fore: kind 'fore')"""
    res = {}
    for kind in ('fore', 'hind'):
        L = P[kind]
        fz, fy = Ph.to_m(*L['fetlock'])
        tz, ty = Ph.to_m(*L['toe'])
        hz, hy = Ph.to_m(*L['heel'])
        cz, cy = Ph.to_m(*L['coronet'])
        dz, dy = Ph.to_m(*L['dew'])
        length = tz - hz                                  # toe to heel (m)
        half_w = 0.052 if kind == 'fore' else 0.048
        mid_z = (tz + hz) / 2
        toes = []
        for sx in (1, -1):
            # one toe: a long rounded shell, flat sole, pointed and turned in at the tip
            toe = SD.ell(half_w * 0.48, (cy - ty) * 0.8, length * 0.5).move(sx * half_w * 0.5, ty + (cy - ty) * 0.18, mid_z + 0.002)
            toe = SD.inter(toe, SD.half([0, -1, 0], -(ty - 0.002)), k=0.006)
            toe = SD.inter(toe, SD.half([-sx, 0, 0], -0.0035), k=0.004)          # the cleft between the toes
            tip = SD.capsule((sx * half_w * 0.45, ty + 0.012, mid_z + length * 0.25), (sx * 0.007, ty + 0.006, tz - 0.002), 0.02, 0.004)
            tip = SD.inter(tip, SD.half([0, -1, 0], -(ty - 0.002)), SD.half([-sx, 0, 0], -0.0035))
            toes.append(SD.union(toe, tip, k=0.012))
        hoof = SD.union(*toes)
        # dewclaws: two small hooflets behind the fetlock
        dews = []
        for sx in (1, -1):
            dc = SD.capsule((sx * 0.024, dy + 0.012, dz + 0.012), (sx * 0.03, dy - 0.012, dz - 0.01), 0.011, 0.006)
            dews.append(dc)
        dew = SD.union(*dews)
        res[kind] = dict(hoof=hoof, dew=dew, origin=np.array([0, fy, fz]))
    return res


def tine(pts, r0, r1, k=0.0):
    """a tapering round tine along a smooth curve through points"""
    from scipy.interpolate import CubicSpline
    pts = np.array(pts, float)
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]
    n = max(2, int(d[-1] / 0.035))
    t = np.linspace(0, d[-1], n + 1)
    q = CubicSpline(d, pts)(t) if len(pts) > 2 else pts[0] + (pts[1] - pts[0]) * (t / d[-1])[:, None]
    r = r0 + (r1 - r0) * t / d[-1]
    return SD.union(*[SD.capsule(q[i], q[i + 1], r[i], r[i + 1]) for i in range(n)])


def palm(centre, along, up, length, height, thick):
    """a flat palm: an elongated, thin plate (along = its length, up = its height, both unit, in the plate)"""
    a = np.array(along, float); a /= np.linalg.norm(a)
    u = np.array(up, float); u -= a * (u @ a); u /= np.linalg.norm(u)
    n = np.cross(a, u)
    R = np.stack([n, u, a], 1)                     # local x = thickness, y = height, z = length
    return SD.ell(thick, height, length).rotm(R).move(*centre)


def branch(pts, r0, r1):
    """a tine that leaves the beam: thick where it joins, a fine rounded point"""
    return tine(pts, r0, r1)


def antler_left():
    """the left antler in the head's frame at the pedicel (x out to the side, y up, z forward), metres.
    One long smooth beam: out, up and back, then round and forward (a C open to the front, a lyre from the front).
    Tines are plain tapering branches that curve up out of the beam; no palms (flat palms with points on them look like hands)."""
    beam = [(0, 0, 0), (0.045, 0.075, -0.055), (0.115, 0.185, -0.135), (0.195, 0.315, -0.195), (0.262, 0.455, -0.205), (0.300, 0.590, -0.150),
            (0.305, 0.700, -0.045), (0.283, 0.775, 0.075)]
    parts = [tine(beam, 0.0235, 0.0055)]
    # bez tine: low on the beam, forward and up, forked once
    parts.append(branch([(0.055, 0.092, -0.066), (0.082, 0.128, 0.02), (0.098, 0.190, 0.10), (0.098, 0.262, 0.145)], 0.0145, 0.0035))
    parts.append(branch([(0.093, 0.163, 0.072), (0.108, 0.186, 0.135), (0.108, 0.222, 0.190)], 0.0095, 0.003))
    # back tine, half way up
    parts.append(branch([(0.235, 0.395, -0.205), (0.262, 0.440, -0.268), (0.276, 0.505, -0.305)], 0.0115, 0.003))
    # the crown: three tines rising from the back of the upper beam, each shorter towards the tip
    parts.append(branch([(0.290, 0.550, -0.172), (0.322, 0.640, -0.190), (0.335, 0.740, -0.178)], 0.0125, 0.003))
    parts.append(branch([(0.306, 0.655, -0.095), (0.330, 0.745, -0.092), (0.334, 0.830, -0.062)], 0.0110, 0.003))
    parts.append(branch([(0.298, 0.735, 0.005), (0.312, 0.805, 0.020), (0.308, 0.868, 0.055)], 0.0090, 0.0028))
    parts.append(SD.torus(0.0245, 0.0075, 'y').rx(-15).move(0.003, 0.010, -0.003))          # burr
    return SD.union(*parts, k=0.016)


def shovel():
    """the brow tine over the face (one side only, as on most reindeer): it runs forward low and turns up into two points"""
    return SD.union(tine([(0.008, 0.018, 0.012), (-0.006, 0.030, 0.075), (-0.024, 0.052, 0.140), (-0.034, 0.105, 0.180)], 0.0130, 0.0032),
                    tine([(-0.020, 0.046, 0.125), (-0.033, 0.058, 0.185), (-0.040, 0.088, 0.232)], 0.0085, 0.003), k=0.012)


def collar_bells(Ph, field):
    """a red leather collar round the base of the neck with five bells; built round the actual neck surface"""
    sp = P['spine']
    c_px = np.array([528.0, 318.0])
    axis_px = np.array(sp['mid'], float) - np.array(sp['nb'], float)
    axis_px /= np.linalg.norm(axis_px)
    perp = np.array([-axis_px[1], axis_px[0]])
    if perp[1] < 0:
        perp = -perp                                     # pointing down (towards the throat) in the photo
    # where the neck surface is, round the collar line (march out until outside the body)
    cz_, cy_ = Ph.to_m(*c_px)
    ring = CO.wrap(field, [0.0, float(cy_), float(cz_)], [0.0, -perp[1], -perp[0]], [1.0, 0, 0], np.linspace(0, 2 * np.pi, 56, endpoint=False))
    centre = ring.mean(0)
    out_dir = ring - centre
    out_dir /= np.linalg.norm(out_dir, axis=1, keepdims=True)
    ring = ring + out_dir * 0.004
    ring = ndimage.gaussian_filter1d(ring, 1.5, axis=0, mode='wrap')
    axis3 = np.array([0.0, -axis_px[1], -axis_px[0]]); axis3 /= np.linalg.norm(axis3)
    strap = CO.strap(ring, centre, 0.019, 0.006, axis=axis3)
    bells = []
    low = np.argsort(-((ring - centre) @ np.array([0, -1, 0.35])))[:1][0]
    picks = [(low + k) % len(ring) for k in (-7, -3, 0, 3, 7)]
    bell_pos, hangers = [], []
    for i in picks:
        p = ring[i]
        hangers.append(p)
        out = (p - centre); out /= np.linalg.norm(out)
        bp = p + out * 0.026 + np.array([0, -0.016, 0])
        bell_pos.append(bp)
        b = SD.sphere(0.021).move(*bp)
        slot = SD.box(0.025, 0.0025, 0.009).move(*(bp + np.array([0, -0.008, 0])))
        bells.append(SD.cut(b, slot, k=0.002))
        bells.append(SD.capsule(p, bp, 0.004, 0.004))
    return strap, SD.union(*bells), np.array(bell_pos), ring, np.array(hangers)


# ---------------- glb ----------------
class Writer:
    def __init__(self):
        self.buf = bytearray(); self.views = []; self.acc = []; self.meshes = []; self.images = []

    def view(self, data, target=None):
        while len(self.buf) % 4:
            self.buf.append(0)
        v = dict(buffer=0, byteOffset=len(self.buf), byteLength=len(data))
        if target:
            v['target'] = target
        self.buf.extend(data); self.views.append(v)
        return len(self.views) - 1

    def accessor(self, arr, kind, comp, target=34962, minmax=False, normalized=False):
        dt = {5126: np.float32, 5123: np.uint16, 5125: np.uint32, 5121: np.uint8, 5120: np.int8}[comp]
        a = np.ascontiguousarray(arr, dt)
        d = dict(bufferView=self.view(a.tobytes(), target), componentType=comp, count=int(a.shape[0]), type=kind)
        if normalized:
            d['normalized'] = True
        if minmax:
            d['min'] = [float(x) for x in a.min(0)]; d['max'] = [float(x) for x in a.max(0)]
        self.acc.append(d)
        return len(self.acc) - 1

    def mesh(self, name, M, material, uv=True):
        attrs = dict(POSITION=self.accessor(M['pos'], 'VEC3', 5126, minmax=True), _NRM=self.accessor(np.round(np.c_[M['nrm'], np.zeros(len(M['nrm']))] * 127), 'VEC4', 5120, normalized=True),
                     _JOINTS=self.accessor(M['joints'], 'VEC4', 5121), _WEIGHTS=self.accessor(weights8(M['weights']), 'VEC4', 5121, normalized=True),
                     _LOOK=self.accessor(np.round(np.c_[M['head'], M.get('fur', M['head'] * 0), np.zeros(len(M['head'])), np.zeros(len(M['head']))] * 127), 'VEC4', 5120, normalized=True))
        if uv:
            attrs['TEXCOORD_0'] = self.accessor(np.round(np.clip(M['uv'], 0, 1) * 65535), 'VEC2', 5123, normalized=True)
        else:
            col = np.concatenate([np.clip(M['col'], 0, 1), np.ones((len(M['col']), 1))], 1)
            attrs['COLOR_0'] = self.accessor(np.round(col * 255), 'VEC4', 5121, normalized=True)
            attrs['_MAT'] = self.accessor(np.round(np.clip(M['mat'], 0, 1) * 255), 'VEC4', 5121, normalized=True)
        comp = 5123 if len(M['pos']) < 65536 else 5125
        ind = self.accessor(M['faces'].reshape(-1), 'SCALAR', comp, 34963)
        self.meshes.append(dict(name=name, primitives=[dict(attributes=attrs, indices=ind, material=material)]))
        return len(self.meshes) - 1

    def write(self, path, atlas, extras):
        png = io.BytesIO(); atlas.save(png, 'WEBP', quality=88, method=6)
        img = self.view(png.getvalue())
        nodes = [dict(name='reindeer', children=list(range(1, 1 + len(self.meshes))), extras=dict(deer=extras))]
        nodes += [dict(name=m['name'], mesh=i) for i, m in enumerate(self.meshes)]
        gltf = dict(asset=dict(version='2.0', generator='deergen.py'), extensionsUsed=['EXT_texture_webp'], extensionsRequired=['EXT_texture_webp'],
                    scene=0, scenes=[dict(nodes=[0])], nodes=nodes, meshes=self.meshes,
                    materials=[dict(name='coat', pbrMetallicRoughness=dict(baseColorTexture=dict(index=0), roughnessFactor=0.9, metallicFactor=0.0)),
                               dict(name='hard', pbrMetallicRoughness=dict(roughnessFactor=0.5, metallicFactor=0.0))],
                    textures=[dict(sampler=0, extensions=dict(EXT_texture_webp=dict(source=0)))],
                    samplers=[dict(magFilter=9729, minFilter=9987, wrapS=33071, wrapT=33071)],
                    images=[dict(bufferView=img, mimeType='image/webp')],
                    accessors=self.acc, bufferViews=self.views, buffers=[dict(byteLength=0)])
        buf = self.buf
        while len(buf) % 4:
            buf.append(0)
        gltf['buffers'][0]['byteLength'] = len(buf)
        js = json.dumps(gltf, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
        js += b' ' * (-len(js) % 4)
        with open(path, 'wb') as f:
            f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(buf)))
            f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js)
            f.write(struct.pack('<II', len(buf), 0x004E4942)); f.write(bytes(buf))


def weights8(w):
    """four weights in bytes that still add up to 255"""
    q = np.floor(w * 255 + 0.5)
    q[np.arange(len(q)), np.argmax(q, 1)] += 255 - q.sum(1)
    return q


def merge(parts):
    pos, nrm, faces, W, extra = [], [], [], [], {}
    base = 0
    for p in parts:
        pos.append(p['pos']); nrm.append(p['nrm']); faces.append(p['faces'] + base); W.append(p['W'])
        for k in ('uv', 'fur', 'col', 'mat'):
            if k in p:
                extra.setdefault(k, []).append(p[k])
        base += len(p['pos'])
    out = dict(pos=np.vstack(pos), nrm=np.vstack(nrm), faces=np.vstack(faces))
    Wall = np.vstack(W)
    # what the wearer's own first-person view leaves out: the head, the jaw, the ears (not the antlers: they are kept,
    # so a wearer looking up sees their own antlers)
    out['head'] = Wall[:, [B('head'), B('jaw'), B('earL'), B('earR')]].sum(1) * np.concatenate([np.full(len(p['pos']), 0.0 if p.get('keep') else 1.0) for p in parts])
    out['joints'], out['weights'] = top4(Wall)
    for k, v in extra.items():
        out[k] = np.vstack(v) if v[0].ndim > 1 else np.concatenate(v)
    return out


def analysis(Ph, legs_cols, body):
    img = Image.fromarray((Ph.src * 255).astype(np.uint8)).convert('RGB')
    over = Image.new('RGBA', img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(over)
    edge = Ph.body & ~ndimage.binary_erosion(Ph.body, iterations=2)
    ys, xs = np.nonzero(edge)
    for x, y in zip(xs[::3], ys[::3]):
        d.point((int(x), int(y)), fill=(255, 0, 255, 255))
    for b in BONES:
        if b[2][0] < -0.01:
            continue
        px, py = Ph.to_px(b[2][2], b[2][1])
        d.ellipse([px - 5, py - 5, px + 5, py + 5], outline=(255, 255, 0, 255), width=2)
        d.text((px + 6, py - 6), b[0], fill=(255, 255, 0, 255))
        if b[1]:
            q = [x for x in BONES if x[0] == b[1]][0][2]
            qx, qy = Ph.to_px(q[2], q[1])
            d.line([(qx, qy), (px, py)], fill=(255, 200, 0, 200), width=2)
    for cols in legs_cols:
        for c, perp, _, lo, hi_, _ in cols[::2]:
            a, b = c - perp * lo, c + perp * hi_
            d.line([tuple(a), tuple(b)], fill=(0, 255, 255, 160), width=1)
    d.line([P['neck_line'][0], P['neck_line'][1]], fill=(255, 80, 80, 255), width=2)
    for p in (P['gape'], P['chin']):
        d.line([tuple(q) for q in p], fill=(80, 160, 255, 255), width=2)
    # the gain profile along the bottom
    gx, gv = Ph.gain_x, Ph.gain_v
    for i in range(0, len(gx) - 1, 2):
        d.line([(gx[i], 1010 - gv[i] * 60), (gx[i + 1], 1010 - gv[i + 1] * 60)], fill=(255, 255, 255, 255), width=2)
    img = Image.alpha_composite(img.convert('RGBA'), over).convert('RGB')
    img.save(os.path.join(LOG, 'deer_analysis.png'))


def main():
    Ph = Photo()
    skeleton(Ph)
    # the collar first: each bell hangs on a bone of its own (it swings: src/deer/bells.ts)
    strap, bells, bell_pos, collar_ring, hangers = collar_bells(Ph, CO.Field(Ph, poly_mask))
    for i, h in enumerate(hangers):
        bone('bell%d' % i, 'neck', h)
    field, skin = coat_mesh(Ph)
    cloth, girth, seat, y_back, trunk_w = saddle(Ph, field)
    ears = ear_mesh(Ph)
    coat = merge([skin, cloth] + ears)
    # ---- hard parts ----
    H = hooves(Ph)
    raw = {}
    for kind in ('fore', 'hind'):
        raw[kind + '_hoof'] = solid(H[kind]['hoof'], 0.0028, 340)
        raw[kind + '_dew'] = solid(H[kind]['dew'], 0.0022, 90)
    antL = antler_left()
    raw['antler'] = solid(antL, 0.005, 1300)
    sh = shovel()
    raw['shovel'] = solid(sh, 0.004, 420)
    raw['bells'] = solid(bells, 0.0025, 900)
    raw['saddle'] = solid(seat, 0.006, 700)
    red = decimate(raw)
    hard = []
    def add(key, s, cell, colour, mat, bone_w, xform=None, mirror=False, colfn=None, keep=False):
        v, n, f = SD.finish(s, *red[key], cell)
        if xform is not None:
            v, n = xform(v, n)
        col = colfn(v, n) if colfn else np.tile(SD.srgb(colour), (len(v), 1))
        W = np.zeros((len(v), len(BONES)))
        for b_, w_ in bone_w.items():
            W[:, B(b_)] = w_
        hard.append(dict(pos=v, nrm=n, faces=f, W=W, col=col, mat=np.tile(mat, (len(v), 1)), keep=keep))
        print('  hard part', key, len(f), 'x2' if mirror else '')
        if mirror:
            m = np.array([-1, 1, 1])
            hard.append(dict(pos=v * m, nrm=n * m, faces=f[:, ::-1], W=mirror_w(W), col=col, mat=np.tile(mat, (len(v), 1)), keep=keep))
    def mirror_w(W):
        W2 = np.zeros_like(W)
        for i, b in enumerate(BONES):
            nm = b[0]
            j = B(nm[:-1] + ('R' if nm.endswith('L') else 'L')) if nm.endswith(('L', 'R')) and nm not in ('tail',) else i
            W2[:, j] += W[:, i]
        return W2
    # hooves: built around the photo's (z, y); move them out to the track
    def at_track(x):
        return lambda v, n: (v + np.array([x, 0, 0]), n)
    hoof_col = lambda v, n: (np.tile(SD.srgb('#2a2826'), (len(v), 1)) * (0.75 + 0.45 * np.clip((v[:, 1] - v[:, 1].min()) / 0.05, 0, 1) + 0.12 * np.sin(v[:, 1] * 900))[:, None])
    for kind, bn in (('fore', 'fhoof'), ('hind', 'hhoof')):
        add(kind + '_hoof', H[kind]['hoof'], 0.0028, '#18181b', [0.62, 0.0, 0.0, 0.0], {bn + 'L': 1}, at_track(HALF_TRACK[kind]), mirror=True, colfn=hoof_col)
        add(kind + '_dew', H[kind]['dew'], 0.0022, '#1c1b1d', [0.38, 0.0, 0.0, 0.0], {bn + 'L': 1}, at_track(HALF_TRACK[kind]), mirror=True)
    # antlers on the head: the pedicel on top of the skull, behind the eyes
    ped_px = (318, 88)
    pz, py_ = Ph.to_m(*ped_px)
    ped = np.array([0.045, float(py_) - 0.006, float(pz) - 0.0])
    def antler_xform(v, n):
        return v + ped, n
    def antler_col(v, n):
        # dark at the burr and the beam's base, paler up the beam, ivory at the points; long streaks
        h = np.linalg.norm(v - ped, axis=1)
        tipness = np.clip((h - 0.08) / 0.55, 0, 1)
        base = SD.srgb('#5b412b'); midc = SD.srgb('#9a7a55'); tip = SD.srgb('#e6dbc3')
        c = np.where(tipness[:, None] < 0.5, base + (midc - base) * (tipness[:, None] * 2), midc + (tip - midc) * ((tipness[:, None] - 0.5) * 2))
        streak = 0.85 + 0.15 * np.sin(v[:, 0] * 900 + v[:, 2] * 700 + np.sin(v[:, 1] * 40) * 3)
        return c * streak[:, None]
    add('antler', antL, 0.005, '#9a7a55', [0.55, 0.0, 0.0, 0.0], {'head': 1}, antler_xform, mirror=True, colfn=antler_col, keep=True)
    add('shovel', sh, 0.004, '#9a7a55', [0.55, 0.0, 0.0, 0.0], {'head': 1}, antler_xform, colfn=antler_col, keep=True)
    # eyes: glossy, a little out from the face
    ex, ey, er = P['eye']
    ez, eyy = Ph.to_m(ex, ey)
    eye_x = float(Ph.thick(ex, ey) * Ph.S) - 0.010
    eye = SD.ell(0.010, 0.0115, 0.0135)
    raw_eye = {'eye': solid(eye, 0.0015, 120)}
    red.update(decimate(raw_eye))
    add('eye', eye, 0.0015, '#140d0a', [0.08, 0.0, 0.0, 0.0], {'head': 1}, lambda v, n: (v + np.array([eye_x, eyy, ez]), n), mirror=True)
    def plain(M, colour, mat):
        hard.append(dict(pos=M['pos'], nrm=M['nrm'], faces=M['faces'], W=M['W'], col=np.tile(SD.srgb(colour), (len(M['pos']), 1)), mat=np.tile(mat, (len(M['pos']), 1)), keep=False))
    W = np.zeros((len(strap[0]), len(BONES))); W[:, B('neck')] = 0.75; W[:, B('chest')] = 0.25
    plain(dict(pos=strap[0], nrm=strap[1], faces=strap[2], W=W), '#9c1a1c', [0.5, 0.0, 0.0, 0.0])
    plain(girth, '#5a2f1a', [0.6, 0.0, 0.0, 0.0])
    v, n, f = SD.finish(seat, *red['saddle'], 0.006)
    keep = v[f].mean(1)[:, 1] > y_back - 0.012                         # what is buried in the back is never seen
    f = f[keep]; used = np.unique(f); idx = np.full(len(v), -1); idx[used] = np.arange(len(used)); v, n, f = v[used], n[used], idx[f]
    edge = np.clip(1 - np.abs(n[:, 1]) ** 0.5, 0, 1)[:, None]
    hard.append(dict(pos=v, nrm=n, faces=f, W=trunk_w(v), col=SD.srgb('#6d3b1f') * (1 - edge * 0.45), mat=np.tile([0.42, 0.0, 0.0, 0.0], (len(v), 1)), keep=False))
    # each bell (and its link) on its own bone, pivoting where it hangs from the collar
    v, n, f = SD.finish(bells, *red['bells'], 0.0025)
    d = np.stack([seg_dist3(v, hangers[i], bell_pos[i]) for i in range(len(hangers))], 1)
    W = np.zeros((len(v), len(BONES)))
    W[np.arange(len(v)), [B('bell%d' % i) for i in np.argmin(d, 1)]] = 1
    hard.append(dict(pos=v, nrm=n, faces=f, W=W, col=np.tile(SD.srgb('#d9a93c'), (len(v), 1)), mat=np.tile([0.25, 0.85, 0.125, 0.0], (len(v), 1)), keep=False))
    hardm = merge(hard)
    # ---- write ----
    w = Writer()
    w.mesh('coat', coat, 0, uv=True)
    w.mesh('hard', hardm, 1, uv=False)
    fo, hi = P['fore'], P['hind']
    def m3(p, x=0.0):
        z, y = Ph.to_m(*p)
        return [round(float(x), 5), round(float(y), 5), round(float(z), 5)]
    extras = dict(
        scale=Ph.S,
        bones=[dict(name=n, parent=p, pivot=[round(v, 5) for v in piv]) for n, p, piv in BONES],
        fore=dict(toe=m3(fo['toe'], HALF_TRACK['fore']), heel=m3(fo['heel'], HALF_TRACK['fore']), fetlock=m3(fo['fetlock'], HALF_TRACK['fore'])),
        hind=dict(toe=m3(hi['toe'], HALF_TRACK['hind']), heel=m3(hi['heel'], HALF_TRACK['hind']), fetlock=m3(hi['fetlock'], HALF_TRACK['hind'])),
        nose=m3(P['nose']), eye=[round(eye_x, 5)] + m3((ex, ey))[1:], bells=[[round(float(x), 4) for x in b] for b in bell_pos], hangers=[[round(float(x), 4) for x in b] for b in hangers],
        withers=m3(P['withers']), tailTip=m3(P['tail']['tip']), saddle=[0.0, round(y_back + 0.056, 4), 0.035],
        side=[Ph.X0 * Ph.S, Ph.Y0 * Ph.S], back=dict(v0=SIDE_V, u1=BACK_U, x=BACK_X, du=BACK_X0 / (Ph.tex_box[2] - Ph.tex_box[0])),
    )
    w.write(OUT, Ph.atlas(cloth_image()), extras)
    analysis(Ph, [], None)
    print(json.dumps(dict(coat_verts=len(coat['pos']), coat_tris=len(coat['faces']), hard_verts=len(hardm['pos']), hard_tris=len(hardm['faces']),
                          bytes=os.path.getsize(OUT), scale_mm_per_px=round(Ph.S * 1000, 3),
                          body_half_width_mm=round(float(skin['pos'][:, 0].max()) * 1000, 1),
                          length_m=round(float(skin['pos'][:, 2].max() - skin['pos'][:, 2].min()), 3),
                          top_m=round(float(np.vstack([coat['pos'], hardm['pos']])[:, 1].max()), 3))))


if __name__ == '__main__':
    main()
