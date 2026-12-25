"""距離関数（SDF）で形を作り、面を取り出して GLB に書く小さな道具。

fish-kit / 文鳥と同じ考え方で、形は「式」から作る。
  - 形: 球・だ円体・丸い箱・カプセル・円柱・板を、なめらかな和（smin）や差で組み合わせる
  - 面: marching cubes で取り出し、頂点を式の表面へ寄せる
  - 法線: 三角形からではなく式の勾配から（粗い面でも段が出ない）
  - 影: 式を法線方向に少しずつ進めて、くぼみの暗さ（AO）を頂点色に焼く
色の境目は、色ごとに別の立体として作る（1つの立体は1色）。実物のおもちゃの「色ごとの成形部品」と同じで、境目がにじまない。
"""
import io
import json
import struct

import numpy as np
from skimage import measure

INF = 1e6


def smin(a, b, k):
    if k <= 0:
        return np.minimum(a, b)
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0.0, 1.0)
    return b + (a - b) * h - k * h * (1.0 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


def rot_x(deg):
    c, s = np.cos(np.radians(deg)), np.sin(np.radians(deg))
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def rot_y(deg):
    c, s = np.cos(np.radians(deg)), np.sin(np.radians(deg))
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def rot_z(deg):
    c, s = np.cos(np.radians(deg)), np.sin(np.radians(deg))
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])


def quat_of(R):
    """rotation matrix -> (x, y, z, w)"""
    t = np.trace(R)
    if t > 0:
        s = np.sqrt(t + 1.0) * 2
        q = [(R[2, 1] - R[1, 2]) / s, (R[0, 2] - R[2, 0]) / s, (R[1, 0] - R[0, 1]) / s, 0.25 * s]
    elif R[0, 0] > R[1, 1] and R[0, 0] > R[2, 2]:
        s = np.sqrt(1.0 + R[0, 0] - R[1, 1] - R[2, 2]) * 2
        q = [0.25 * s, (R[0, 1] + R[1, 0]) / s, (R[0, 2] + R[2, 0]) / s, (R[2, 1] - R[1, 2]) / s]
    elif R[1, 1] > R[2, 2]:
        s = np.sqrt(1.0 + R[1, 1] - R[0, 0] - R[2, 2]) * 2
        q = [(R[0, 1] + R[1, 0]) / s, 0.25 * s, (R[1, 2] + R[2, 1]) / s, (R[0, 2] - R[2, 0]) / s]
    else:
        s = np.sqrt(1.0 + R[2, 2] - R[0, 0] - R[1, 1]) * 2
        q = [(R[0, 2] + R[2, 0]) / s, (R[1, 2] + R[2, 1]) / s, 0.25 * s, (R[1, 0] - R[0, 1]) / s]
    q = np.array(q)
    return q / np.linalg.norm(q)


class Sdf:
    """f(P[N,3]) -> d[N]。lo/hi は面を取り出す範囲"""

    def __init__(self, f, lo, hi):
        self.f = f
        self.lo = np.asarray(lo, float)
        self.hi = np.asarray(hi, float)

    def __call__(self, p):
        return self.f(p)

    def __or__(self, o):
        return union(self, o)

    def __sub__(self, o):
        return cut(self, o)

    def __and__(self, o):
        return inter(self, o)

    def move(self, x=0.0, y=0.0, z=0.0):
        t = np.array([x, y, z], float)
        f = self.f
        return Sdf(lambda p: f(p - t), self.lo + t, self.hi + t)

    def at(self, p):
        return self.move(*p)

    def rotm(self, R):
        f = self.f
        c = np.array([[x, y, z] for x in (self.lo[0], self.hi[0]) for y in (self.lo[1], self.hi[1]) for z in (self.lo[2], self.hi[2])]) @ R.T
        return Sdf(lambda p: f(p @ R), np.clip(c.min(0), -INF, INF), np.clip(c.max(0), -INF, INF))

    def rx(self, deg):
        return self.rotm(rot_x(deg))

    def ry(self, deg):
        return self.rotm(rot_y(deg))

    def rz(self, deg):
        return self.rotm(rot_z(deg))

    def about(self, pivot, R):
        """rotate about a point"""
        pv = np.asarray(pivot, float)
        return self.move(*(-pv)).rotm(R).move(*pv)

    def scale(self, sx, sy=None, sz=None):
        s = np.array([sx, sx if sy is None else sy, sx if sz is None else sz], float)
        f = self.f
        m = s.min()
        return Sdf(lambda p: f(p / s) * m, self.lo * s, self.hi * s)

    def grow(self, r):
        f = self.f
        return Sdf(lambda p: f(p) - r, self.lo - r, self.hi + r)

    def shell(self, t):
        f = self.f
        return Sdf(lambda p: np.abs(f(p)) - t, self.lo - t, self.hi + t)

    def mirror(self):
        """the shape (living in x > 0) and its mirror image"""
        f = self.f
        w = max(abs(self.lo[0]), abs(self.hi[0]))
        return Sdf(lambda p: f(np.column_stack([np.abs(p[:, 0]), p[:, 1], p[:, 2]])), [-w, self.lo[1], self.lo[2]], [w, self.hi[1], self.hi[2]])

    def flipx(self):
        f = self.f
        return Sdf(lambda p: f(p * np.array([-1.0, 1.0, 1.0])), [-self.hi[0], self.lo[1], self.lo[2]], [-self.lo[0], self.hi[1], self.hi[2]])


def union(*s, k=0.0):
    s = [x for x in s if x is not None]

    def f(p):
        d = s[0](p)
        for x in s[1:]:
            d = smin(d, x(p), k)
        return d
    pad = k * 0.3
    return Sdf(f, np.min([x.lo for x in s], 0) - pad, np.max([x.hi for x in s], 0) + pad)


def cut(a, *bs, k=0.0):
    def f(p):
        d = a(p)
        for b in bs:
            d = smax(d, -b(p), k)
        return d
    return Sdf(f, a.lo, a.hi)


def inter(a, *bs, k=0.0):
    def f(p):
        d = a(p)
        for b in bs:
            d = smax(d, b(p), k)
        return d
    lo, hi = a.lo.copy(), a.hi.copy()
    for b in bs:
        lo, hi = np.maximum(lo, b.lo), np.minimum(hi, b.hi)
    return Sdf(f, lo, hi)


# ---------------- primitives (centred on the origin unless they take points) ----------------

def sphere(r):
    return Sdf(lambda p: np.linalg.norm(p, axis=1) - r, [-r] * 3, [r] * 3)


def ell(rx, ry, rz):
    r = np.array([rx, ry, rz], float)

    def f(p):
        k0 = np.linalg.norm(p / r, axis=1)
        k1 = np.linalg.norm(p / (r * r), axis=1)
        return np.where(k1 > 1e-9, k0 * (k0 - 1.0) / np.maximum(k1, 1e-9), -r.min())
    return Sdf(f, -r, r)


def box(hx, hy, hz, r=0.0):
    h = np.array([hx, hy, hz], float)

    def f(p):
        q = np.abs(p) - (h - r)
        return np.linalg.norm(np.maximum(q, 0.0), axis=1) + np.minimum(q.max(1), 0.0) - r
    return Sdf(f, -h, h)


def capsule(a, b, ra, rb=None):
    """a round cone from a (radius ra) to b (radius rb)"""
    a, b = np.asarray(a, float), np.asarray(b, float)
    rb = ra if rb is None else rb
    ba = b - a
    l2 = ba @ ba
    rr = ra - rb
    a2 = l2 - rr * rr
    il2 = 1.0 / l2

    def f(p):
        pa = p - a
        y = pa @ ba
        z = y - l2
        x = pa * l2 - np.outer(y, ba)
        x2 = np.einsum('ij,ij->i', x, x)
        y2 = y * y * l2
        z2 = z * z * l2
        k = np.sign(rr) * rr * rr * x2
        d = (np.sqrt(x2 * a2 * il2) + y * rr) * il2 - ra
        d = np.where(np.sign(z) * a2 * z2 > k, np.sqrt(x2 + z2) * il2 - rb, d)
        d = np.where(np.sign(y) * a2 * y2 < k, np.sqrt(x2 + y2) * il2 - ra, d)
        return d
    m = max(ra, rb)
    return Sdf(f, np.minimum(a, b) - m, np.maximum(a, b) + m)


def cyl(r, h, axis='y', rr=0.0):
    """a capped cylinder of radius r and half-height h along an axis, with edges rounded by rr"""
    i = 'xyz'.index(axis)
    o = [j for j in range(3) if j != i]

    def f(p):
        d0 = np.hypot(p[:, o[0]], p[:, o[1]]) - r + rr
        d1 = np.abs(p[:, i]) - h + rr
        return np.minimum(np.maximum(d0, d1), 0.0) + np.hypot(np.maximum(d0, 0.0), np.maximum(d1, 0.0)) - rr
    e = np.array([r, r, r], float)
    e[i] = h
    return Sdf(f, -e, e)


def torus(R, r, axis='y'):
    i = 'xyz'.index(axis)
    o = [j for j in range(3) if j != i]

    def f(p):
        return np.hypot(np.hypot(p[:, o[0]], p[:, o[1]]) - R, p[:, i]) - r
    e = np.array([R + r] * 3, float)
    e[i] = r
    return Sdf(f, -e, e)


def half(n, h=0.0):
    """the half-space n.p <= h (only for cutting and intersecting)"""
    n = np.asarray(n, float)
    n = n / np.linalg.norm(n)
    return Sdf(lambda p: p @ n - h, [-INF] * 3, [INF] * 3)


def prism(pts, h, r=0.0):
    """a polygon in the XY plane (counter-clockwise or not), extruded to z = +-h, rounded by r"""
    v = np.asarray(pts, float)
    n = len(v)

    def f(p):
        x, y = p[:, 0], p[:, 1]
        d = (x - v[0, 0]) ** 2 + (y - v[0, 1]) ** 2
        s = np.ones(len(p))
        j = n - 1
        for i in range(n):
            ex, ey = v[j, 0] - v[i, 0], v[j, 1] - v[i, 1]
            wx, wy = x - v[i, 0], y - v[i, 1]
            t = np.clip((wx * ex + wy * ey) / (ex * ex + ey * ey), 0.0, 1.0)
            bx, by = wx - ex * t, wy - ey * t
            d = np.minimum(d, bx * bx + by * by)
            c0, c1, c2 = y >= v[i, 1], y < v[j, 1], ex * wy > ey * wx
            s = np.where((c0 & c1 & c2) | (~c0 & ~c1 & ~c2), -s, s)
            j = i
        d2 = s * np.sqrt(d) + r
        dz = np.abs(p[:, 2]) - h + r
        return np.minimum(np.maximum(d2, dz), 0.0) + np.hypot(np.maximum(d2, 0.0), np.maximum(dz, 0.0)) - r
    return Sdf(f, [v[:, 0].min(), v[:, 1].min(), -h], [v[:, 0].max(), v[:, 1].max(), h])


# ---------------- meshing ----------------

def grad(s, p, e):
    g = np.empty_like(p)
    for i in range(3):
        o = np.zeros(3)
        o[i] = e
        g[:, i] = s(p + o) - s(p - o)
    return g / (2 * e)


def project(s, v, cell, rounds=4):
    """move points onto the surface s = 0"""
    e = cell * 0.25
    for _ in range(rounds):
        d = s(v)
        g = grad(s, v, e)
        g2 = np.einsum('ij,ij->i', g, g)
        stp = g * (d / np.maximum(g2, 1e-9))[:, None]
        ln = np.linalg.norm(stp, axis=1)
        stp *= np.minimum(1.0, cell * 0.7 / np.maximum(ln, 1e-12))[:, None]
        v = v - stp
    return v


def finish(s, v, f, cell):
    """a mesh near the surface (after its faces were reduced) -> vertices on the surface, normals from the field, clean faces"""
    v = project(s, np.asarray(v, np.float64), cell)
    nrm = grad(s, v, cell * 0.25)
    nrm /= np.maximum(np.linalg.norm(nrm, axis=1), 1e-9)[:, None]
    a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    fn = np.cross(b - a, c - a)
    keep = np.linalg.norm(fn, axis=1) > 1e-12
    f, fn = f[keep], fn[keep]
    fnn = fn / np.linalg.norm(fn, axis=1)[:, None]
    mean = (nrm[f[:, 0]] + nrm[f[:, 1]] + nrm[f[:, 2]])
    if (np.einsum('ij,ij->i', fnn, mean) < 0).mean() > 0.5:
        f = f[:, ::-1]
    used = np.unique(f)
    remap = np.full(len(v), -1, np.int64)
    remap[used] = np.arange(len(used))
    return v[used], nrm[used], remap[f]


def area(v, f):
    return 0.5 * np.linalg.norm(np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]), axis=1).sum()


def mesh(s, cell):
    """-> vertices, normals, faces of the surface s = 0"""
    pad = cell * 2.5
    lo, hi = s.lo - pad, s.hi + pad
    n = np.maximum(np.ceil((hi - lo) / cell).astype(int) + 1, 4)
    ax = [lo[i] + cell * np.arange(n[i]) for i in range(3)]
    vol = np.empty(n, np.float32)
    step = max(1, int(600000 // (n[1] * n[2])))
    for i in range(0, n[0], step):
        g = np.stack(np.meshgrid(ax[0][i:i + step], ax[1], ax[2], indexing='ij'), -1).reshape(-1, 3)
        vol[i:i + step] = s(g).reshape(-1, n[1], n[2])
    if vol.min() >= 0 or vol.max() <= 0:
        raise ValueError('no surface in the box')
    v, f, _, _ = measure.marching_cubes(vol, 0.0, spacing=(cell,) * 3, allow_degenerate=False)
    v = v.astype(np.float64) + lo
    e = cell * 0.25
    for _ in range(4):
        d = s(v)
        g = grad(s, v, e)
        g2 = np.einsum('ij,ij->i', g, g)
        stp = g * (d / np.maximum(g2, 1e-9))[:, None]
        ln = np.linalg.norm(stp, axis=1)
        stp *= np.minimum(1.0, cell * 0.7 / np.maximum(ln, 1e-12))[:, None]
        v -= stp
    nrm = grad(s, v, e)
    nrm /= np.maximum(np.linalg.norm(nrm, axis=1), 1e-9)[:, None]
    # drop collapsed triangles, then make the winding agree with the normals
    a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    fn = np.cross(b - a, c - a)
    keep = np.linalg.norm(fn, axis=1) > 1e-12
    f, fn = f[keep], fn[keep]
    if (np.einsum('ij,ij->i', fn, nrm[f[:, 0]]) < 0).mean() > 0.5:
        f = f[:, ::-1]
    return v, nrm, f.astype(np.int64)


def occlusion(s, v, n, reach=0.07):
    """how much of the sky a point sees, 0..1, by stepping the field along the normal"""
    occ = np.zeros(len(v))
    w = 1.0
    tot = 0.0
    for h in (reach * 0.15, reach * 0.35, reach * 0.65, reach):
        occ += w * np.clip(h - s(v + n * h), 0.0, h) / h
        tot += w
        w *= 0.7
    return 1.0 - occ / tot


def srgb(hexcol):
    c = np.array([int(hexcol[i:i + 2], 16) / 255.0 for i in (1, 3, 5)])
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


# ---------------- glb ----------------

class Glb:
    def __init__(self):
        self.buf = bytearray()
        self.views, self.accessors, self.meshes, self.nodes = [], [], [], []

    def _view(self, data, target=None):
        while len(self.buf) % 4:
            self.buf.append(0)
        v = dict(buffer=0, byteOffset=len(self.buf), byteLength=len(data))
        if target:
            v['target'] = target
        self.buf.extend(data)
        self.views.append(v)
        return len(self.views) - 1

    def _acc(self, arr, kind, comp, target=34962, minmax=False, normalized=False):
        dt = {5126: np.float32, 5123: np.uint16, 5125: np.uint32, 5121: np.uint8, 5120: np.int8}[comp]
        a = np.ascontiguousarray(arr, dt)
        d = dict(bufferView=self._view(a.tobytes(), target), componentType=comp, count=int(a.shape[0]), type=kind)
        if normalized:
            d['normalized'] = True
        if minmax:
            d['min'] = [float(x) for x in a.min(0)]
            d['max'] = [float(x) for x in a.max(0)]
        self.accessors.append(d)
        return len(self.accessors) - 1

    def add_mesh(self, name, pos, nrm, col, mat, faces):
        """col: linear rgb 0..1 [N,3]; mat: [N,4] 0..1 (roughness, metalness, light group / 8, fur)"""
        col4 = np.concatenate([np.clip(col, 0, 1), np.ones((len(col), 1))], 1)
        attrs = dict(
            POSITION=self._acc(pos, 'VEC3', 5126, minmax=True),
            NORMAL=self._acc(nrm, 'VEC3', 5126),
            COLOR_0=self._acc(np.round(col4 * 255), 'VEC4', 5121, normalized=True),
            _MAT=self._acc(np.round(np.clip(mat, 0, 1) * 255), 'VEC4', 5121, normalized=True),
        )
        comp = 5123 if len(pos) < 65536 else 5125
        ind = self._acc(faces.reshape(-1), 'SCALAR', comp, 34963)
        self.meshes.append(dict(name=name, primitives=[dict(attributes=attrs, indices=ind, material=0)]))
        return len(self.meshes) - 1

    def add_node(self, name, mesh=None, t=None, q=None, children=None, extras=None):
        n = dict(name=name)
        if mesh is not None:
            n['mesh'] = mesh
        if t is not None:
            n['translation'] = [float(x) for x in t]
        if q is not None:
            n['rotation'] = [float(x) for x in q]
        if children:
            n['children'] = children
        if extras:
            n['extras'] = extras
        self.nodes.append(n)
        return len(self.nodes) - 1

    def write(self, path, root, generator):
        gltf = dict(
            asset=dict(version='2.0', generator=generator),
            scene=0, scenes=[dict(nodes=[root])], nodes=self.nodes, meshes=self.meshes,
            materials=[dict(name='body', pbrMetallicRoughness=dict(roughnessFactor=0.7, metallicFactor=0.0))],
            accessors=self.accessors, bufferViews=self.views, buffers=[dict(byteLength=0)],
        )
        buf = self.buf
        while len(buf) % 4:
            buf.append(0)
        gltf['buffers'][0]['byteLength'] = len(buf)
        js = json.dumps(gltf, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
        js += b' ' * (-len(js) % 4)
        with open(path, 'wb') as f:
            f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(buf)))
            f.write(struct.pack('<II', len(js), 0x4E4F534A))
            f.write(js)
            f.write(struct.pack('<II', len(buf), 0x004E4942))
            f.write(bytes(buf))
