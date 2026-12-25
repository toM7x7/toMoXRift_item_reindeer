"""サンタのソリ: python making/scripts/sledgen.py -> public/sled.glb
座標（m）: 原点は滑り板のまん中の地面、+Z が前（トナカイの側）、+Y が上、+X が左。
横板の輪郭（z, y）1 本から、横板・底と前後の板・金の縁を作る。横板は上へ行くほど外へ開く（flare）。
"""
import json
import os
import sys

import numpy as np
from scipy.interpolate import CubicSpline

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import sdf as SD  # noqa: E402
import deergen as DG  # noqa: E402

OUT = os.path.join(HERE, '..', '..', 'public', 'sled.glb')
HALF, FLARE = 0.41, 0.13
TOP = [(-1.00, 1.20), (-0.86, 1.09), (-0.68, 0.94), (-0.42, 0.84), (-0.12, 0.79), (0.18, 0.77), (0.42, 0.81), (0.60, 0.93), (0.73, 1.07), (0.90, 1.13)]
UNDER = [(0.90, 1.13), (0.80, 0.90), (0.67, 0.62), (0.48, 0.40), (0.18, 0.31), (-0.20, 0.30), (-0.52, 0.34), (-0.76, 0.50), (-0.91, 0.80), (-1.00, 1.20)]
RUN = [(-1.02, 0.045), (-0.92, 0.018), (-0.40, 0.018), (0.30, 0.018), (0.78, 0.022), (1.02, 0.095), (1.17, 0.265), (1.20, 0.470), (1.10, 0.600), (0.985, 0.570), (0.975, 0.475), (1.045, 0.450)]
SEAT = [0.0, 0.80, -0.12]


def curve(pts, n):
    p = np.array(pts, float)
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    return CubicSpline(d, p)(np.linspace(0, d[-1], n))


def flare(v):
    v = v.copy()
    v[:, 0] += np.sign(v[:, 0]) * np.clip(v[:, 1] - 0.33, 0, None) * FLARE
    return v


def tube(pts, r, ring=8, taper=None):
    """a round bar along points [N,3]"""
    p = np.array(pts, float); n = len(p)
    t = np.gradient(p, axis=0); t /= np.linalg.norm(t, axis=1, keepdims=True)
    u = np.cross(t[0], [1, 0, 0]); u = u if np.linalg.norm(u) > 0.2 else np.cross(t[0], [0, 1, 0])
    V, N = [], []
    for i in range(n):
        u = u - t[i] * (u @ t[i]); u /= np.linalg.norm(u); w = np.cross(t[i], u)
        for k in range(ring):
            a = 2 * np.pi * k / ring
            o = u * np.cos(a) + w * np.sin(a)
            V.append(p[i] + o * (r if taper is None else r * taper[i])); N.append(o)
    F = []
    for i in range(n - 1):
        for k in range(ring):
            a, b, c, d = i * ring + k, i * ring + (k + 1) % ring, (i + 1) * ring + k, (i + 1) * ring + (k + 1) % ring
            F += [[a, b, c], [b, d, c]]
    for i, s in ((0, -1), (n - 1, 1)):
        V.append(p[i]); N.append(t[i] * s); c = len(V) - 1
        F += [[c, i * ring + k, i * ring + (k + 1) % ring] for k in range(ring)]
    return orient(np.array(V), np.array(N), np.array(F))


def orient(V, N, F):
    fn = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
    F = np.where((np.einsum('ij,ij->i', fn, N[F].mean(1)) < 0)[:, None], F[:, ::-1], F)
    return V, N, F


def ribbon(line, half, thick):
    """a bent board across the sled along a (z, y) line: both faces"""
    p = np.array(line, float); n = len(p)
    t = np.gradient(p, axis=0); t /= np.linalg.norm(t, axis=1, keepdims=True)
    o = np.stack([-t[:, 1], t[:, 0]], 1)
    V, N, F = [], [], []
    for s in (1, -1):
        b = len(V)
        for i in range(n):
            q = p[i] + o[i] * thick * 0.5 * s
            for x in (-1, 1):
                w = half + max(0, q[1] - 0.33) * FLARE
                V.append([x * w, q[1], q[0]]); N.append([0, o[i][1] * s, o[i][0] * s])
        for i in range(n - 1):
            a = b + i * 2
            F += [[a, a + 1, a + 2], [a + 1, a + 3, a + 2]]
    return orient(np.array(V), np.array(N), np.array(F))


def main():
    parts = []

    def add(v, n, f, colour, mat, shade=None):
        c = np.tile(SD.srgb(colour), (len(v), 1))
        if shade is not None:
            c = c * shade(v, n)[:, None]
        parts.append((v, n, f, c, np.tile(mat, (len(v), 1))))

    def both(v, n, f, *a, **k):
        add(v, n, f, *a, **k)
        m = np.array([-1, 1, 1]); add(v * m, n * m, f[:, ::-1], *a, **k)
    red, gold, wood, iron, velvet = '#a3161c', '#d8a53a', '#7a4a27', '#d8a53a', '#7d0f1c'
    PAINT, METAL, WOOD, CLOTH = [0.38, 0, 0, 0], [0.34, 0.55, 0, 0], [0.75, 0, 0, 0], [0.92, 0, 0, 0]
    top, under = curve(TOP, 26), curve(UNDER, 26)
    # side boards: the outline cut out of a flat board, then flared; two faces and no rim (the gold bar covers it)
    from scipy.spatial import Delaunay
    rim = np.vstack([top, under[1:-1]])
    lo, hi = np.interp(np.linspace(-1, 0.88, 26), under[::-1, 0], under[::-1, 1]), np.interp(np.linspace(-1, 0.88, 26), top[:, 0], top[:, 1])
    zs = np.linspace(-1, 0.88, 26)
    inner = np.array([(z, a + (b - a) * u) for z, a, b in zip(zs, lo, hi) for u in (0.33, 0.66) if b - a > 0.12])
    pts = np.vstack([rim, inner])
    tri = Delaunay(pts).simplices
    img = DG.poly_mask(np.c_[(rim[:, 0] + 1.2) * 400, (rim[:, 1]) * 400], (640, 960))
    cen = pts[tri].mean(1)
    tri = tri[img[np.clip((cen[:, 1] * 400).astype(int), 0, 639), np.clip(((cen[:, 0] + 1.2) * 400).astype(int), 0, 959)]]
    for off, sgn in ((0.012, 1), (-0.012, -1)):
        v = flare(np.c_[np.full(len(pts), HALF + off), pts[:, 1], pts[:, 0]])
        n = np.tile(np.array([1.0, -FLARE, 0.0]) / np.hypot(1, FLARE) * sgn, (len(v), 1))
        v, n, f = orient(v, n, tri)
        both(v, n, f, red, PAINT, shade=lambda v, n: 0.62 + 0.5 * np.clip((v[:, 1] - 0.3) / 0.7, 0, 1))
    # bottom, front and back in one bent board
    add(*ribbon(curve(UNDER, 30), HALF, 0.022), red, PAINT, shade=lambda v, n: np.where(n[:, 1] > 0.6, 0.55, 0.85))
    # gold bars along the edges
    edge = lambda line, r, ring=7: both(*tube(flare(np.c_[np.full(len(line), HALF), line[:, 1], line[:, 0]]), r, ring), gold, METAL)
    edge(curve(TOP, 30), 0.017)
    edge(curve(UNDER, 26), 0.012, 6)
    for z, y in (TOP[0], TOP[-1]):
        w = HALF + (y - 0.33) * FLARE
        add(*tube(np.c_[np.linspace(-w, w, 6), np.full(6, y), np.full(6, z)], 0.019), gold, METAL)
        both(*sphere([w, y, z], 0.034), gold, METAL)
    # a gold scroll on each side, and a star
    a = np.linspace(0, 1, 46)
    for cz, cy, s, big in ((0.36, 0.585, 1, 0.115), (-0.62, 0.70, -1, 0.135)):
        r = big * (1 - a * 0.86); th = np.pi * 0.95 + a * np.pi * 3.0
        spiral = np.c_[cz + s * r * np.cos(th), cy + r * np.sin(th)]
        tail = np.array([[cz - s * 0.46, cy - 0.02], [cz - s * 0.34, cy - 0.085], [cz - s * 0.20, cy - 0.055]])
        line = curve(np.vstack([tail, spiral[::5]]), 40)
        both(*tube(flare(np.c_[np.full(40, HALF + 0.016), line[:, 1], line[:, 0]]), 0.0095, 5, np.interp(a[:40] / a[39], [0, 0.25, 1], [0.35, 1, 0.8])), gold, METAL)
    # runners, their struts and the bar the traces are tied to
    run = curve(RUN, 44)
    both(*tube(np.c_[np.full(44, 0.38), run[:, 1], run[:, 0]], 0.018, 7), iron, METAL)
    for z, zt in ((-0.66, -0.56), (-0.20, -0.20), (0.40, 0.33)):
        yt = float(np.interp(zt, under[::-1, 0], under[::-1, 1]))
        both(*tube(np.array([[0.38, 0.02, z], [0.35, 0.14, (z + zt) / 2 - 0.02], [0.335, 0.25, zt], [0.32, yt + 0.01, zt]]), 0.014, 6), iron, METAL)
    add(*tube(np.c_[np.linspace(-0.40, 0.40, 8), np.full(8, 0.40), np.full(8, 1.205)], 0.016, 7), wood, WOOD)
    # bench: a wooden box under a velvet cushion and its back
    raw, solids = {}, {}
    def soft(name, s, cell, target):
        solids[name] = (s, cell); raw[name] = DG.solid(s, cell, target)
    sx, sy, sz = SEAT
    soft('box', SD.box(0.425, 0.19, 0.19, 0.01).move(0, sy - 0.285, sz - 0.03), 0.012, 60)
    soft('cushion', SD.box(0.435, 0.052, 0.225, 0.045).move(0, sy - 0.048, sz - 0.01), 0.012, 420)
    soft('back', SD.union(*[SD.capsule((x, sy + 0.02, sz - 0.235), (x, sy + 0.36, sz - 0.30), 0.052, 0.050) for x in np.linspace(-0.39, 0.39, 9)], k=0.012), 0.014, 900)
    # the sack behind the bench, with parcels looking out
    bag = SD.union(SD.ell(0.30, 0.30, 0.205).move(0, 0.80, -0.635), SD.ell(0.20, 0.17, 0.15).move(0.02, 1.08, -0.645), k=0.12)
    folds = SD.Sdf(lambda p: bag(p) + 0.008 * np.sin(np.arctan2(p[:, 0], p[:, 2] + 0.64) * 9 + p[:, 1] * 6) * np.clip((p[:, 1] - 0.75) / 0.3, 0, 1), bag.lo - 0.01, bag.hi + 0.01)
    mouth = SD.torus(0.135, 0.032, 'y').move(0.02, 1.235, -0.645)
    soft('bag', SD.union(folds, mouth, k=0.03), 0.014, 1100)
    red_ = DG.decimate(raw)
    look = dict(box=(wood, WOOD), cushion=(velvet, CLOTH), back=(velvet, CLOTH), bag=('#8a5f3a', CLOTH))
    for k, (s, cell) in solids.items():
        v, n, f = SD.finish(s, *red_[k], cell)
        sh = (lambda v, n: 0.72 + 0.4 * np.clip(n[:, 1] * 0.5 + 0.5, 0, 1)) if k != 'box' else None
        add(v, n, f, *look[k], shade=sh)
    for c, half, ang, col, rib in (((-0.045, 1.29, -0.665), (0.060, 0.085, 0.060), (12, 20, 8), '#1f6b43', '#f0e4c8'), ((0.085, 1.27, -0.62), (0.055, 0.060, 0.055), (-10, 40, -14), '#efe6d3', '#b3202a'),
                                   ((0.03, 1.30, -0.735), (0.05, 0.07, 0.05), (-14, 5, -4), '#b3202a', '#d8a53a')):
        R = SD.rot_y(ang[1]) @ SD.rot_x(ang[0]) @ SD.rot_z(ang[2])
        h = np.array(half)
        cube(add, h, R, c, col, CLOTH)
        cube(add, h * [0.18, 1.02, 1.02], R, c, rib, PAINT); cube(add, h * [1.02, 1.02, 0.18], R, c, rib, PAINT)
        for s in (-1, 1):
            q = [np.array([0, h[1], 0]), np.array([s * 0.03, h[1] + 0.03, 0.006]), np.array([s * 0.045, h[1] + 0.012, 0]), np.array([0, h[1] + 0.002, 0])]
            add(*tube(np.array([R @ x for x in q]) + c, 0.007, 5), rib, PAINT)
    # a lantern on the front corner
    w = HALF + (1.13 - 0.33) * FLARE
    # ---- write ----
    P_, N_, C_, M_, F_, base = [], [], [], [], [], 0
    for v, n, f, c, m in parts:
        P_.append(v); N_.append(n); C_.append(c); M_.append(m); F_.append(f + base); base += len(v)
    g = SD.Glb()
    me = g.add_mesh('sled', np.vstack(P_), np.vstack(N_), np.vstack(C_), np.vstack(M_), np.vstack(F_))
    root = g.add_node('sled', mesh=me, extras=dict(sled=dict(seat=SEAT, bar=[0.33, 0.40, 1.21], rein=[0.10, 1.14, 0.90], front=1.21, width=2 * w)))
    g.write(OUT, root, 'sledgen.py')
    print(json.dumps(dict(verts=base, tris=int(sum(len(x) for x in F_)), bytes=os.path.getsize(OUT))))


def sphere(c, r):
    n = 8
    V = [[np.sin(t) * np.cos(p), np.cos(t), np.sin(t) * np.sin(p)] for t in np.linspace(0, np.pi, 7) for p in np.linspace(0, 2 * np.pi, n, endpoint=False)]
    N = np.array(V); F = []
    for i in range(6):
        for k in range(n):
            a, b = i * n + k, i * n + (k + 1) % n
            F += [[a, b, a + n], [b, b + n, a + n]]
    return orient(N * r + np.array(c), N, np.array(F))


def cube(add, h, R, c, col, mat):
    V, N, F = [], [], []
    for ax in range(3):
        for s in (-1, 1):
            n = np.zeros(3); n[ax] = s
            u, w = np.eye(3)[(ax + 1) % 3], np.eye(3)[(ax + 2) % 3]
            b = len(V)
            for i, j in ((-1, -1), (1, -1), (-1, 1), (1, 1)):
                V.append(R @ ((n + u * i + w * j) * h) + c); N.append(R @ n)
            F += [[b, b + 1, b + 2], [b + 1, b + 3, b + 2]]
    add(*orient(np.array(V), np.array(N), np.array(F)), col, mat)


if __name__ == '__main__':
    main()
