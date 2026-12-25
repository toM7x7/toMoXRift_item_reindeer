"""胴・首・頭と 4 本の脚を 1 枚の面にする（deergen.py が呼ぶ）。

形は写真の輪郭を膨らませた高さの場どうしの和。胴は x^2 = g(z, y)、脚は (|x| - xc)^2 = b(z, y)^2。
どちらも 1 次の距離に直してから、なめらかにつなぐ（脚の付け根に段が出ない）。
面は marching cubes で取り出し、Blender で間引いてから式の面へ戻す。
口は間引いたあとで、口の線に沿って三角形を割る（あごがきれいに開く）。
"""
import numpy as np
from scipy import ndimage, sparse
from scipy.sparse.linalg import spsolve
from skimage import measure

import sdf as SD

# near legs in the photo (pixels): the part inside the body is drawn by hand, below it the photo's own outline is used
LEG_POLY = dict(
    fore=[(545, 480), (535, 420), (560, 360), (620, 310), (690, 300), (718, 360), (703, 440), (680, 510), (672, 560), (672, 946),
          (560, 946), (574, 700), (573, 640), (566, 585), (553, 530)],
    hind=[(1110, 520), (1095, 455), (1120, 380), (1170, 315), (1250, 285), (1318, 310), (1335, 380), (1312, 425), (1300, 470), (1310, 946),
          (1190, 946), (1205, 700), (1186, 640), (1166, 600), (1150, 572)],
)
# down the leg (photo y): half thickness from side to side (m), and where its middle is (m from the midline)
LEG_T = dict(
    fore=[(300, .045, .095), (380, .070, .118), (470, .073, .130), (540, .058, .135), (600, .047, .135), (660, .042, .135), (735, .038, .135),
          (780, .029, .135), (850, .027, .135), (895, .032, .135), (946, .038, .135)],
    hind=[(285, .045, .095), (370, .082, .118), (450, .086, .126), (530, .070, .135), (590, .053, .140), (645, .042, .140), (700, .034, .140),
          (780, .029, .140), (860, .031, .140), (895, .034, .140), (946, .038, .140)],
)
# the midline of the underside between the hind legs: everything below this line is not trunk (the legs hang beside it)
GROIN = [(1030, 566), (1075, 546), (1130, 524), (1185, 496), (1235, 462), (1280, 425), (1322, 408)]


def poisson(mask):
    """laplace(h) = -4 inside the mask, 0 outside (every second pixel); returns h at half resolution"""
    hh, ww = mask.shape[0] // 2, mask.shape[1] // 2
    small = mask[:hh * 2, :ww * 2].reshape(hh, 2, ww, 2).mean((1, 3)) > 0.5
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
    return h, small


def signed(g, inside):
    """carry g on outside its outline, falling as it rises inside (so its zero is a clean crossing)"""
    d, (iy, ix) = ndimage.distance_transform_edt(~inside, return_indices=True)
    slope = np.where(inside, g, 0)
    edge = ndimage.maximum_filter(slope, 5)[iy, ix] / 2.5
    out = np.where(inside, g, -d * np.maximum(edge, 1e-6))
    return ndimage.gaussian_filter(out, 1.0)


class Field:
    """the whole coat as one signed distance (first order), metres"""

    def __init__(self, Ph, mask_fn):
        self.Ph = Ph
        S = Ph.S
        # trunk, neck and head: g = half thickness squared (m^2)
        x0, y0 = Ph.box[:2]
        gx = x0 + np.arange(Ph._h.shape[1]) * 2 + 1.0
        gain = np.interp(gx, Ph.gain_x, Ph.gain_v)
        g = Ph._h * gain[None, :] ** 2 * S * S
        g = signed(g, Ph._h > 0)
        self.trunk = self._grid(g, x0, y0)
        self.legs = {}
        shape = (Ph.H, Ph.W)
        for kind in ('fore', 'hind'):
            m = mask_fn(LEG_POLY[kind], shape) & Ph.animal
            lab, n = ndimage.label(m)
            m = lab == (1 + int(np.argmax(ndimage.sum(m, lab, range(1, n + 1)))))
            m = ndimage.gaussian_filter(m.astype(np.float32), 2.0) > 0.5
            ys, xs = np.nonzero(m)
            bx, by, ex, ey = int(xs.min()) - 60, int(ys.min()) - 60, int(xs.max()) + 60, int(ys.max()) + 60
            bx, by = max(bx, 0), max(by, 0)
            h, small = poisson(m[by:min(ey, Ph.H), bx:min(ex, Ph.W)])
            row = by + np.arange(h.shape[0]) * 2 + 1.0
            T = np.array(LEG_T[kind])
            want = np.interp(row, T[:, 0], T[:, 1])
            top = np.sqrt(ndimage.gaussian_filter1d(h.max(1), 3) + 1e-9)
            k = np.clip(want / np.maximum(top, 2.0), 0, 0.01)
            k = ndimage.gaussian_filter1d(k, 5)
            self.legs[kind] = (self._grid(signed(h * k[:, None] ** 2, small), bx, by), T)

    def _grid(self, g, x0, y0):
        gy, gx = np.gradient(g, 2.0 * self.Ph.S)
        return g, gx, gy, x0, y0

    @staticmethod
    def _at(G, px, py):
        g, gx, gy, x0, y0 = G
        c = [(py - y0) / 2 - 0.25, (px - x0) / 2 - 0.25]
        a = ndimage.map_coordinates(g, c, order=1, mode='nearest')
        # beyond the grid it keeps falling
        h, w = g.shape
        off = np.hypot(np.maximum(0, np.maximum(-c[0], c[0] - h + 1)), np.maximum(0, np.maximum(-c[1], c[1] - w + 1)))
        return a - off * 4e-4, ndimage.map_coordinates(gx, c, order=1, mode='nearest'), ndimage.map_coordinates(gy, c, order=1, mode='nearest')

    def parts(self, p):
        """distance to the trunk, the foreleg and the hind leg on this side"""
        px, py = self.Ph.to_px(p[:, 2], p[:, 1])
        out = []
        g, a, b = self._at(self.trunk, px, py)
        x = p[:, 0]
        out.append((x * x - g) / np.maximum(np.sqrt(4 * x * x + a * a + b * b), 0.012))
        ax = np.abs(x)
        for kind in ('fore', 'hind'):
            G, T = self.legs[kind]
            g, a, b = self._at(G, px, py)
            q = ax - np.interp(py, T[:, 0], T[:, 2])
            out.append((q * q - g) / np.maximum(np.sqrt(4 * q * q + a * a + b * b), 0.008))
        return out

    def __call__(self, p):
        t, f, h = self.parts(p)
        return SD.smin(SD.smin(t, f, 0.035), h, 0.045)


def split_along(v, f, value, near):
    """cut the triangles where `value` crosses 0 (only edges whose both ends are `near`)"""
    v = [tuple(x) for x in v]
    mid = {}

    def cutpoint(a, b):
        key = (min(a, b), max(a, b))
        if key not in mid:
            t = value[a] / (value[a] - value[b])
            mid[key] = len(v)
            v.append(tuple(np.array(v[a]) * (1 - t) + np.array(v[b]) * t))
        return mid[key]
    out = []
    for tri in f:
        c = [near[tri[i]] and near[tri[(i + 1) % 3]] and (value[tri[i]] > 0) != (value[tri[(i + 1) % 3]] > 0) for i in range(3)]
        n = sum(c)
        if n == 0:
            out.append(tuple(tri))
        elif n == 1:
            i = c.index(True)
            a, b, d = tri[i], tri[(i + 1) % 3], tri[(i + 2) % 3]
            m = cutpoint(a, b)
            out += [(a, m, d), (m, b, d)]
        else:
            i = c.index(False)                      # a-b is whole, d is alone
            a, b, d = tri[i], tri[(i + 1) % 3], tri[(i + 2) % 3]
            m1, m2 = cutpoint(b, d), cutpoint(d, a)
            out += [(a, b, m1), (a, m1, m2), (m2, m1, d)]
    return np.array(v), np.array(out, np.int64)


def extract(field, lo, hi, cell):
    s = SD.Sdf(field, lo, hi)
    v, _, f = SD.mesh(s, cell)
    # keep the one big piece
    n = len(v)
    A = sparse.coo_matrix((np.ones(len(f) * 2), (np.r_[f[:, 0], f[:, 1]], np.r_[f[:, 1], f[:, 2]])), shape=(n, n))
    k, lab = sparse.csgraph.connected_components(A, directed=False)
    keep = lab == np.argmax(np.bincount(lab))
    f = f[keep[f[:, 0]]]
    idx = -np.ones(n, np.int64); idx[keep] = np.arange(int(keep.sum()))
    return s, v[keep], idx[f]


def smooth_weights(W, f, rounds=2):
    n = len(W)
    A = sparse.coo_matrix((np.ones(len(f) * 6), (np.r_[f[:, 0], f[:, 1], f[:, 2], f[:, 1], f[:, 2], f[:, 0]],
                                                 np.r_[f[:, 1], f[:, 2], f[:, 0], f[:, 0], f[:, 1], f[:, 2]])), shape=(n, n)).tocsr()
    d = np.asarray(A.sum(1)).ravel()
    for _ in range(rounds):
        W = W * 0.5 + (A @ W) / np.maximum(d, 1)[:, None] * 0.5
    return W


def wrap(field, centre, u, w, n, start=0.0):
    """points where rays from `centre`, turning in the plane (u, w), leave the shape; angles in radians n"""
    pts = []
    for a in n:
        d = np.asarray(u) * np.cos(a) + np.asarray(w) * np.sin(a)
        r = np.linspace(start, 0.6, 400)
        q = np.asarray(centre)[None] + d[None] * r[:, None]
        val = field(q)
        out = np.flatnonzero(val > 0)
        i = out[0] if len(out) else len(r) - 1
        if i > 0:
            t = val[i - 1] / (val[i - 1] - val[i])
            pts.append(q[i - 1] + (q[i] - q[i - 1]) * t)
        else:
            pts.append(q[0])
    return np.array(pts)


def strap(ring, centre, half, thick, lift=0.002, axis=None, closed=True):
    """a flat band along a ring of points: its outside and its two edges (no inside)"""
    n = len(ring)
    V, N = [], []
    for i in range(n):
        a, b = ring[(i - 1) % n if closed else max(i - 1, 0)], ring[(i + 1) % n if closed else min(i + 1, n - 1)]
        t = (b - a) / np.linalg.norm(b - a)
        o = ring[i] - centre
        if axis is not None:
            o = o - axis * (o @ axis)
        o = o - t * (o @ t); o /= np.linalg.norm(o)
        w = np.cross(o, t)
        base, top = ring[i] - o * 0.006, ring[i] + o * (lift + thick)
        for p, m in ((base - w * half, -w), (top - w * half, -w), (top - w * (half - 0.003), o), (top + w * (half - 0.003), o), (top + w * half, w), (base + w * half, w)):
            V.append(p); N.append(m)
    V, N = np.array(V), np.array(N)
    F = []
    for i in range(n if closed else n - 1):
        j = (i + 1) % n
        for k in (0, 1, 2, 3, 4):
            a, b, c, d = i * 6 + k, i * 6 + k + 1, j * 6 + k, j * 6 + k + 1
            F += [[a, b, c], [b, d, c]]
    F = np.array(F)
    fn = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
    F = np.where((np.einsum('ij,ij->i', fn, N[F].mean(1)) < 0)[:, None], F[:, ::-1], F)
    return V, N, F
