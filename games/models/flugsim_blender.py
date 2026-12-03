# Blender-Generator für games/flugsim.html: baut drei Flugzeuge prozedural (bmesh) und
# exportiert sie nach games/models/flugsim_models.js.
# Aufruf in Blender:  FLUGSIM_DIR = r"...\games\models"; exec(open(FLUGSIM_DIR + r"\flugsim_blender.py").read())
# Blender-Achsen: +Y = Nase, +X = rechte Tragfläche, +Z = oben, Ursprung = Schwerpunkt, Meter.
# Export (three.js): x = X, y = Z, z = -Y  (Nase zeigt nach -Z).
import bpy, bmesh, json, math, os
from math import sin, cos, pi, sqrt, radians, tan, atan
from mathutils import Vector

OUT_DIR = globals().get('FLUGSIM_DIR') or os.path.dirname(bpy.data.filepath)

# name: (sRGB hex, metalness, roughness, opacity, emissive strength)
MATS = {
    'white': ('#f1f2f4', 0.15, 0.32, 1, 0), 'red': ('#c21f2b', 0.15, 0.32, 1, 0),
    'blue': ('#1c4f9e', 0.15, 0.32, 1, 0), 'navy': ('#14244a', 0.15, 0.32, 1, 0),
    'yellow': ('#f0b70e', 0.15, 0.35, 1, 0), 'grey': ('#8b919b', 0.3, 0.5, 1, 0),
    'metal': ('#c9ced6', 0.9, 0.28, 1, 0), 'dark': ('#1b1d21', 0.2, 0.7, 1, 0),
    'tire': ('#131313', 0.0, 0.9, 1, 0), 'glass': ('#182838', 0.7, 0.06, 1, 0),
    'canopy': ('#a6cbe0', 0.3, 0.04, 0.32, 0), 'interior': ('#2b2d32', 0.0, 0.9, 1, 0),
    'skin': ('#d7a17c', 0.0, 0.7, 1, 0), 'helmet': ('#e9e9ec', 0.1, 0.4, 1, 0),
    'lred': ('#ff2a2a', 0, 0.4, 1, 3), 'lgreen': ('#2aff55', 0, 0.4, 1, 3), 'lwhite': ('#ffffff', 0, 0.4, 1, 3),
}
BACK = Vector((0, -1, 0))


def lin(h):
    def f(c):
        c = int(c, 16) / 255.0
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (f(h[1:3]), f(h[3:5]), f(h[5:7]), 1.0)


def get_mat(name):
    full = 'fs_' + name
    m = bpy.data.materials.get(full) or bpy.data.materials.new(full)
    col, met, rough, op, em = MATS[name]
    try:
        m.use_nodes = True
    except Exception:
        pass
    b = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None) if m.node_tree else None
    if b:
        for key, val in (('Base Color', lin(col)), ('Metallic', met), ('Roughness', rough), ('Alpha', op),
                         ('Emission Color', lin(col)), ('Emission Strength', em)):
            if key in b.inputs:
                b.inputs[key].default_value = val
    m.diffuse_color = lin(col)[:3] + (op,)
    return m


class Part:
    def __init__(self, name, pivot=(0, 0, 0), axis=None, extra=None):
        self.name, self.pivot, self.axis, self.extra = name, Vector(pivot), axis, extra or {}
        self.bm, self.mats = bmesh.new(), []

    def face(self, verts, mat):
        if mat is None:
            return
        if mat not in self.mats:
            self.mats.append(mat)
        try:
            f = self.bm.faces.new(verts)
        except ValueError:
            return
        f.material_index = self.mats.index(mat)
        f.smooth = True


class Aircraft:
    def __init__(self, key, offset):
        self.key, self.offset, self.parts, self.meta = key, Vector(offset), [], {}

    def part(self, name, pivot=(0, 0, 0), axis=None, **extra):
        p = Part(name, pivot, axis, extra)
        self.parts.append(p)
        return p


# ---------- Geometrie-Helfer ----------
def hermite(ks, y):
    n = len(ks)
    if y >= ks[0][0]:
        return list(ks[0][1:])
    if y <= ks[-1][0]:
        return list(ks[-1][1:])
    i = next(j for j in range(n - 1) if ks[j][0] >= y >= ks[j + 1][0])

    def tang(j, k):
        if j == 0:
            return (ks[1][k] - ks[0][k]) / (ks[1][0] - ks[0][0])
        if j == n - 1:
            return (ks[-1][k] - ks[-2][k]) / (ks[-1][0] - ks[-2][0])
        d0, d1 = ks[j][k] - ks[j - 1][k], ks[j + 1][k] - ks[j][k]
        if d0 * d1 <= 0:
            return 0.0
        return (ks[j + 1][k] - ks[j - 1][k]) / (ks[j + 1][0] - ks[j - 1][0])
    hh = ks[i + 1][0] - ks[i][0]
    t = (y - ks[i][0]) / hh
    out = []
    for k in range(1, 5):
        p0, p1, m0, m1 = ks[i][k], ks[i + 1][k], tang(i, k) * hh, tang(i + 1, k) * hh
        out.append((2 * t**3 - 3 * t**2 + 1) * p0 + (t**3 - 2 * t**2 + t) * m0 + (-2 * t**3 + 3 * t**2) * p1 + (t**3 - t**2) * m1)
    return out


def sections(keys, step, cuts=()):
    """keys: (y, z-centre, width, height, superellipse exponent), nose to tail."""
    must = set(k[0] for k in keys) | set(cuts)
    ys = set(must)
    y = keys[0][0]
    while y > keys[-1][0]:
        ys.add(round(y, 4))
        y -= step
    out = []
    for y in sorted(ys, reverse=True):
        if out and abs(out[-1] - y) < 0.05:
            if y in must:
                if out[-1] in must:
                    out.append(y)
                else:
                    out[-1] = y
            continue
        out.append(y)
    return [(y,) + tuple(hermite(keys, y)) for y in out]


def ring_pts(y, zc, w, h, n, segs, xc=0.0):
    e = 2.0 / n
    out = []
    for i in range(segs):
        a = 2 * pi * i / segs
        s, c = sin(a), cos(a)
        out.append(Vector((xc + 0.5 * w * math.copysign(abs(s) ** e, s), y, zc + 0.5 * h * math.copysign(abs(c) ** e, c))))
    return out


def loft(p, secs, mf, cap0=None, cap1=None, segs=32, xc=0.0):
    """mf(y_mid, angle from top in degrees 0..180) -> material name or None (hole)."""
    rings = [[p.bm.verts.new(c) for c in ring_pts(y, zc, w, h, n, segs, xc)] for (y, zc, w, h, n) in secs]
    for j in range(len(rings) - 1):
        ym = (secs[j][0] + secs[j + 1][0]) / 2
        for i in range(segs):
            a = (i + 0.5) * 360.0 / segs
            a = 360 - a if a > 180 else a
            k = (i + 1) % segs
            p.face([rings[j][i], rings[j][k], rings[j + 1][k], rings[j + 1][i]], mf(ym, a) if callable(mf) else mf)
    if cap0:
        p.face(rings[0], cap0)
    if cap1:
        p.face(rings[-1][::-1], cap1)


def revolve(p, center, axis, prof, mat, segs=16, cap0=None, cap1=None):
    """prof: (distance along axis, radius)."""
    a, c = Vector(axis).normalized(), Vector(center)
    u = a.orthogonal().normalized()
    v = a.cross(u)
    rings = [[p.bm.verts.new(c + a * d + (u * cos(2 * pi * i / segs) + v * sin(2 * pi * i / segs)) * r) for i in range(segs)] for d, r in prof]
    for j in range(len(rings) - 1):
        for i in range(segs):
            k = (i + 1) % segs
            p.face([rings[j][i], rings[j][k], rings[j + 1][k], rings[j + 1][i]], mat(j) if callable(mat) else mat)
    if cap0 and prof[0][1] > 1e-5:
        p.face(rings[0], cap0)
    if cap1 and prof[-1][1] > 1e-5:
        p.face(rings[-1][::-1], cap1)


def tube(p, p0, p1, r0, r1, mat, segs=10):
    p0, p1 = Vector(p0), Vector(p1)
    revolve(p, p0, p1 - p0, [(0, r0), ((p1 - p0).length, r1)], mat, segs, mat, mat)


def sphere(p, c, r, mat, segs=12, n=7, axis=(0, 1, 0)):
    revolve(p, c, axis, [(-r * cos(pi * k / n), r * sin(pi * k / n)) for k in range(n + 1)], mat, segs)


def wheel(p, c, r, w, axis=(1, 0, 0)):
    c = Vector(c)
    revolve(p, c, axis, [(-.5 * w, .5 * r), (-.5 * w, .86 * r), (-.3 * w, r), (.3 * w, r), (.5 * w, .86 * r), (.5 * w, .5 * r)],
            'tire', 18, 'metal', 'metal')


def st(le, c, t=0.12, m=0.0, up=(0, 0, 1)):
    return dict(le=Vector(le), c=c, t=t, m=m, up=Vector(up).normalized())


def mir(s):
    return dict(le=Vector((-s['le'].x, s['le'].y, s['le'].z)), c=s['c'], t=s['t'], m=s['m'], up=Vector((-s['up'].x, s['up'].y, s['up'].z)))


def airfoil(x, t, m, pc=0.4):
    yt = 5 * t * (0.2969 * sqrt(x) - 0.1260 * x - 0.3516 * x * x + 0.2843 * x**3 - 0.1015 * x**4)
    yc = 0.0 if m == 0 else (m / pc**2 * (2 * pc * x - x * x) if x < pc else m / (1 - pc)**2 * ((1 - 2 * pc) + 2 * pc * x - x * x))
    return yc + yt, yc - yt


def section(s, c0, c1, n=9):
    xs = [c0 + (c1 - c0) * (0.5 - 0.5 * cos(pi * k / n)) for k in range(n + 1)]
    up = [(x, airfoil(x, s['t'], s['m'])[0]) for x in xs]
    lo = [(x, airfoil(x, s['t'], s['m'])[1]) for x in xs]
    pts = up + lo[::-1]
    if c0 == 0:
        pts = pts[1:]
    return [s['le'] + BACK * (x * s['c']) + s['up'] * (z * s['c']) for x, z in pts]


def wing_piece(p, A, B, c0, c1, mat, capA=True, capB=True):
    ra = [p.bm.verts.new(c) for c in section(A, c0, c1)]
    rb = [p.bm.verts.new(c) for c in section(B, c0, c1)]
    n = len(ra)
    for i in range(n):
        k = (i + 1) % n
        p.face([ra[i], ra[k], rb[k], rb[i]], mat)
    if capA:
        p.face(ra, mat)
    if capB:
        p.face(rb[::-1], mat)


def hinge(A, B, c0):
    """Pivot + axis; positive rotation moves the trailing edge towards -up (down / left)."""
    pa, pb = A['le'] + BACK * (c0 * A['c']), B['le'] + BACK * (c0 * B['c'])
    ax = (pb - pa).normalized()
    if ax.cross(BACK).dot((A['up'] + B['up'])) > 0:
        ax = -ax
    return (pa + pb) / 2, ax


def wing_run(ac, main, W, segs, sign=1, ch=0.72, mat='white', cmat=None):
    """segs: (x0, x1, kind, target) – kind 'full' or 'ctl'; target = part name or Part."""
    for x0, x1, kind, target in segs:
        S0, S1 = W(x0), W(x1)
        if sign < 0:
            S0, S1 = mir(S0), mir(S1)
        if kind == 'full':
            wing_piece(main, S0, S1, 0, 1, target or mat, capA=x0 != 0)
            continue
        wing_piece(main, S0, S1, 0, ch, mat)
        if isinstance(target, str):
            piv, ax = hinge(S0, S1, ch)
            target = ac.part(target, piv, tuple(ax))
        wing_piece(target, S0, S1, ch, 1, cmat or mat)


def tip_cap(p, S, dx, mat, up_shift=0.0):
    le = S['le'] + Vector((dx, -0.25 * S['c'], up_shift))
    wing_piece(p, S, dict(le=le, c=S['c'] * 0.5, t=S['t'] * 0.6, m=S['m'], up=S['up']), 0, 1, mat, capA=False)


def propeller(ac, hub, nblades, R, cmax, spinner):
    hub = Vector(hub)
    p = ac.part('prop', hub, (0, 1, 0))
    revolve(p, hub, (0, 1, 0), spinner, 'metal', 16, 'dark')
    tab = [(.14, .55), (.3, .85), (.5, 1.0), (.75, .88), (.93, .55), (1.0, .28)]
    for b in range(nblades):
        ph = 2 * pi * b / nblades + pi / 2
        er, et, ea = Vector((cos(ph), 0, sin(ph))), Vector((-sin(ph), 0, cos(ph))), Vector((0, 1, 0))
        rings = []
        for s, cf in tab:
            r, c = s * R, cf * cmax
            be = atan(0.42 / s)
            cd, td = et * cos(be) + ea * sin(be), -et * sin(be) + ea * cos(be)
            rings.append([p.bm.verts.new(hub + ea * 0.06 + er * r + cd * (0.5 * c * cos(2 * pi * i / 8)) + td * (0.07 * c * sin(2 * pi * i / 8))) for i in range(8)])
        for j in range(len(rings) - 1):
            for i in range(8):
                k = (i + 1) % 8
                p.face([rings[j][i], rings[j][k], rings[j + 1][k], rings[j + 1][i]], 'yellow' if j == len(rings) - 2 else 'dark')
        p.face(rings[-1], 'yellow')
    return p


def pilot(p, x, y, z):
    """z = shoulder height."""
    loft(p, [(y + .1, z - .28, .30, .56, 2.4), (y - .12, z - .28, .42, .56, 2.4), (y - .2, z - .28, .36, .5, 2.4)], 'navy', 'navy', 'navy', 12, xc=x)
    sphere(p, (x, y - .03, z + .19), .125, 'helmet', 12, 7)
    sphere(p, (x, y + .07, z + .16), .075, 'skin', 8, 5)


# ---------- Flugzeug 1: Hochdecker-Schulflugzeug ----------
def build_lerche():
    A = Aircraft('lerche', (0, 0, 0))
    body = A.part('body')
    keys = [(2.15, -0.05, 0.80, 0.72, 2.3), (1.9, -0.05, 0.96, 0.86, 2.4), (1.25, -0.03, 1.05, 0.94, 2.6),
            (0.95, -0.04, 1.08, 0.92, 2.6), (0.25, 0.12, 1.10, 1.32, 2.8), (-1.0, 0.12, 1.06, 1.30, 2.8),
            (-1.7, 0.10, 0.90, 1.00, 2.6), (-3.0, 0.12, 0.55, 0.70, 2.2), (-4.6, 0.20, 0.25, 0.45, 2.0), (-5.75, 0.30, 0.06, 0.25, 2.0)]

    def mf(y, a):
        if 0.25 < y < 0.95 and a < 78:
            return 'glass'
        if -1.0 < y < 0.25 and 45 < a < 78 and not (-0.45 < y < -0.37):
            return 'glass'
        if -1.62 < y < -1.1 and 45 < a < 78:
            return 'glass'
        if y < 1.9 and 80 < a < 100:
            return 'red'
        if y < -4.2:
            return 'red'
        return 'white'
    loft(body, sections(keys, 0.22, (0.95, 0.25, -0.37, -0.45, -1.0, -1.1, -1.62, 1.9, -4.2)), mf, 'dark', 'white')
    # Tragfläche (NACA 2412, Rechteck innen, Trapez außen)
    dih = tan(radians(1.7))

    def W(x):
        f = max(0.0, (x - 2.5) / 3.0)
        return st((x, 0.45 - 0.10 * f, 0.80 + dih * x), 1.63 - 0.50 * f, 0.12, 0.02)
    for sg, side in ((1, 'r'), (-1, 'l')):
        wing_run(A, body, W, [(0, 0.6, 'full', None), (0.6, 2.5, 'ctl', 'flap_' + side), (2.5, 5.1, 'ctl', 'aileron_' + side), (5.1, 5.5, 'full', 'red')], sg)
        T = W(5.5) if sg > 0 else mir(W(5.5))
        tip_cap(body, T, 0.12 * sg, 'red')
        tube(body, (0.5 * sg, 0.05, -0.42), (2.3 * sg, 0.0, 0.74), 0.035, 0.03, 'white', 8)
        sphere(body, (5.6 * sg, 0.25, 0.97), 0.035, 'lgreen' if sg > 0 else 'lred', 8, 5)
        # Hauptfahrwerk: Federstahlbein, Radverkleidung, Rad
        tube(body, (0.42 * sg, -0.42, -0.48), (1.25 * sg, -0.45, -1.02), 0.045, 0.035, 'white', 8)
        wheel(body, (1.27 * sg, -0.45, -1.04), 0.21, 0.15)
        loft(body, [(-0.03, -0.97, .02, .02, 2), (-0.2, -0.97, .2, .3, 2.2), (-0.45, -0.96, .22, .36, 2.2), (-0.75, -0.95, .16, .22, 2.2), (-0.95, -0.94, .02, .02, 2)],
             'red', segs=12, xc=1.27 * sg)
    # Leitwerk
    elev = A.part('elevator', (0, -5.27, 0.30), (1, 0, 0))

    def H(x):
        f = x / 1.72
        return st((x, -4.55 - 0.27 * f, 0.30), 1.2 - 0.45 * f, 0.09)
    for sg in (1, -1):
        wing_run(A, body, H, [(0, 0.12, 'full', None), (0.12, 1.72, 'ctl', elev)], sg, ch=0.6)
        tip_cap(body, H(1.72) if sg > 0 else mir(H(1.72)), 0.06 * sg, 'white')

    def F(z):
        f = (z - 0.36) / 1.5
        return st((0, -4.35 - 1.0 * f, z), 1.45 - 0.75 * f, 0.09, 0, (1, 0, 0))
    wing_piece(body, F(0.36), F(1.86), 0, 0.62, 'white')
    pv, ax = hinge(F(0.36), F(1.86), 0.62)
    wing_piece(A.part('rudder', pv, tuple(ax)), F(0.36), F(1.86), 0.62, 1, 'red')
    sphere(body, (0, -5.55, 1.90), 0.04, 'lred', 8, 5)
    sphere(body, (0, -5.80, 0.30), 0.03, 'lwhite', 8, 5)
    # Bugfahrwerk, Auspuff, Pitot, Antennen, Landescheinwerfer
    tube(body, (0, 1.42, -0.45), (0, 1.45, -1.0), 0.04, 0.03, 'metal', 8)
    wheel(body, (0, 1.45, -1.06), 0.19, 0.13)
    tube(body, (0.22, 1.5, -0.42), (0.24, 1.42, -0.62), 0.035, 0.035, 'metal', 8)
    tube(body, (-2.9, 0.3, 0.78), (-2.9, 0.62, 0.70), 0.012, 0.012, 'metal', 6)
    tube(body, (0, -0.4, 0.78), (0, -0.55, 1.08), 0.012, 0.008, 'white', 6)
    tube(body, (0, -2.2, 0.48), (0, -2.3, 0.72), 0.012, 0.008, 'white', 6)
    sphere(body, (0, 2.14, -0.30), 0.06, 'lwhite', 8, 5)
    propeller(A, (0, 2.17, -0.05), 2, 0.95, 0.15, [(-0.02, .17), (0.08, .165), (0.2, .13), (0.3, .08), (0.36, .0)])
    A.meta = dict(gear=[dict(p=(0, 1.45, -1.25), steer=1, brake=0), dict(p=(-1.27, -0.45, -1.25), steer=0, brake=1), dict(p=(1.27, -0.45, -1.25), steer=0, brake=1)],
                  hull=[(0, 2.5, -0.05), (0, 2.17, -0.9), (0, -5.7, 0.3), (-5.6, 0.2, 0.95), (5.6, 0.2, 0.95), (0, -5.5, 1.9), (0, 0, -0.55)],
                  eye=(-0.26, -0.1, 0.56), prop=(0, 2.17, -0.05))
    return A


# ---------- Flugzeug 2: Kunstflug-Tiefdecker (Spornrad) ----------
def build_wirbel():
    A = Aircraft('wirbel', (14, 0, 0))
    body = A.part('body')
    keys = [(2.0, 0.0, 0.78, 0.78, 2.1), (1.3, 0.0, 0.95, 0.95, 2.2), (0.6, 0.02, 0.90, 1.0, 2.3), (-0.6, 0.02, 0.85, 1.0, 2.3),
            (-1.6, 0.05, 0.70, 0.85, 2.2), (-3.0, 0.12, 0.40, 0.55, 2.1), (-4.5, 0.2, 0.08, 0.30, 2.0)]

    def mf(y, a):
        if -1.5 < y < 0.4 and a < 34:
            return None
        if a > 100 or (55 < a < 68 and y < 1.6):
            return 'white'
        return 'red'
    secs = sections(keys, 0.22, (0.4, -1.5, 1.6))
    loft(body, secs, mf, 'dark', 'red')
    # Cockpitwanne (innen, doppelseitig gerendert) + Pilot + Haube
    tub = [(y, zc, w * .95, h * .95, n) for (y, zc, w, h, n) in secs if -1.5 <= y <= 0.4]
    loft(body, tub, lambda y, a: 'interior' if a > 34 else None, 'interior', 'interior')
    pilot(body, 0, -0.7, 0.42)
    can = A.part('canopy')
    loft(can, sections([(0.75, 0.33, 0.04, 0.04, 2), (0.45, 0.38, 0.5, 0.42, 2), (-0.3, 0.45, 0.74, 0.74, 2), (-1.1, 0.45, 0.70, 0.68, 2),
                        (-1.6, 0.40, 0.45, 0.42, 2), (-1.85, 0.36, 0.04, 0.04, 2)], 0.15), 'canopy', segs=20)

    def W(x):
        f = x / 4.0
        return st((x, 0.75 - 0.30 * f, -0.15), 1.85 - 1.0 * f, 0.14 - 0.02 * f)
    for sg, side in ((1, 'r'), (-1, 'l')):
        wing_run(A, body, W, [(0, 0.9, 'full', None), (0.9, 3.85, 'ctl', 'aileron_' + side), (3.85, 4.0, 'full', 'red')], sg, ch=0.68, cmat='red')
        tip_cap(body, W(4.0) if sg > 0 else mir(W(4.0)), 0.08 * sg, 'red')
        sphere(body, (4.06 * sg, 0.4, -0.15), 0.03, 'lgreen' if sg > 0 else 'lred', 8, 5)
        tube(body, (0.3 * sg, 0.72, -0.4), (0.93 * sg, 0.75, -0.93), 0.045, 0.035, 'white', 8)
        wheel(body, (0.95 * sg, 0.75, -0.95), 0.20, 0.14)
        loft(body, [(1.15, -0.88, .02, .02, 2), (0.98, -0.88, .2, .28, 2.2), (0.75, -0.87, .22, .34, 2.2), (0.45, -0.86, .15, .2, 2.2), (0.27, -0.85, .02, .02, 2)],
             'red', segs=12, xc=0.95 * sg)
    elev = A.part('elevator', (0, -4.25, 0.20), (1, 0, 0))

    def H(x):
        f = x / 1.3
        return st((x, -3.75 - 0.2 * f, 0.20), 1.0 - 0.4 * f, 0.09)
    for sg in (1, -1):
        wing_run(A, body, H, [(0, 0.1, 'full', None), (0.1, 1.3, 'ctl', elev)], sg, ch=0.5, cmat='white')
        tip_cap(body, H(1.3) if sg > 0 else mir(H(1.3)), 0.05 * sg, 'red')

    def F(z):
        f = (z - 0.28) / 1.2
        return st((0, -3.65 - 0.55 * f, z), 1.25 - 0.65 * f, 0.09, 0, (1, 0, 0))
    wing_piece(body, F(0.28), F(1.48), 0, 0.5, 'red')
    pv, ax = hinge(F(0.28), F(1.48), 0.5)
    wing_piece(A.part('rudder', pv, tuple(ax)), F(0.28), F(1.48), 0.5, 1, 'white')
    sphere(body, (0, -4.62, 0.22), 0.03, 'lwhite', 8, 5)
    tube(body, (0, -4.05, 0.02), (0, -4.25, -0.25), 0.02, 0.015, 'metal', 6)
    wheel(body, (0, -4.25, -0.25), 0.07, 0.05)
    tube(body, (0.25, 1.4, -0.4), (0.27, 1.2, -0.56), 0.04, 0.04, 'metal', 8)
    tube(body, (-0.25, 1.4, -0.4), (-0.27, 1.2, -0.56), 0.04, 0.04, 'metal', 8)
    propeller(A, (0, 2.02, 0.0), 3, 1.0, 0.17, [(-0.02, .2), (0.1, .19), (0.25, .14), (0.36, .08), (0.43, .0)])
    A.meta = dict(gear=[dict(p=(0, -4.25, -0.32), steer=1, brake=0), dict(p=(-0.95, 0.75, -1.15), steer=0, brake=1), dict(p=(0.95, 0.75, -1.15), steer=0, brake=1)],
                  hull=[(0, 2.4, 0), (0, 2.02, -0.85), (-4.08, 0.3, -0.15), (4.08, 0.3, -0.15), (0, -4.4, 1.5), (0, 0, -0.5), (0, -0.7, 0.85)],
                  eye=(0, -0.72, 0.66), prop=(0, 2.02, 0))
    return A


# ---------- Flugzeug 3: zweistrahliger Business-Jet (T-Leitwerk, Einziehfahrwerk) ----------
def build_zephyr():
    A = Aircraft('zephyr', (32, 0, 0))
    body = A.part('body')
    keys = [(6.3, -0.28, 0.05, 0.05, 2), (6.1, -0.27, 0.42, 0.38, 2), (5.6, -0.2, 0.85, 0.78, 2), (4.75, -0.12, 1.30, 1.06, 2), (3.7, 0.0, 1.56, 1.62, 2),
            (2.5, 0, 1.6, 1.66, 2), (-2.6, 0, 1.6, 1.66, 2), (-4.5, 0.15, 1.3, 1.35, 2), (-6.2, 0.42, 0.6, 0.7, 2), (-7.2, 0.55, 0.1, 0.16, 2)]
    wy = [-2.6 + 0.85 * (k + f) for k in range(6) for f in (0.25, 0.7)]

    def mf(y, a):
        if 3.7 < y < 4.75 and 8 < a < 64:
            return 'glass'
        if -2.6 < y < 2.5 and 60 < a < 80 and 0.25 < ((y + 2.6) / 0.85) % 1 < 0.7:
            return 'glass'
        if 90 < a < 101 and y < 5.4:
            return 'blue'
        if y > 5.9:
            return 'dark'
        return 'white'
    loft(body, sections(keys, 0.3, [3.7, 4.75, 5.4, 5.9] + wy), mf, 'dark', 'white')
    dih = tan(radians(4))

    def W(x):
        f = x / 7.5
        return st((x, 0.8 - 0.75 * f, -0.55 + dih * x), 2.6 - 1.6 * f, 0.13 - 0.03 * f, 0.015)
    for sg, side in ((1, 'r'), (-1, 'l')):
        wing_run(A, body, W, [(0, 0.85, 'full', None), (0.85, 4.6, 'ctl', 'flap_' + side), (4.6, 7.1, 'ctl', 'aileron_' + side), (7.1, 7.5, 'full', None)], sg)
        T = W(7.5)
        wl = st((7.72, T['le'].y - 0.6, T['le'].z + 0.95), 0.5, 0.09, 0, (-1, 0, 0.22))
        wing_piece(body, T if sg > 0 else mir(T), wl if sg > 0 else mir(wl), 0, 1, 'blue', capA=False)
        sphere(body, (7.55 * sg, 0.02, T['le'].z), 0.035, 'lgreen' if sg > 0 else 'lred', 8, 5)
        # Triebwerksgondel + Pylon
        revolve(body, (1.5 * sg, -2.9, 0.55), (0, -1, 0), [(0, .37), (0.04, .43), (0.25, .48), (1.0, .5), (2.0, .45), (2.7, .32), (2.62, .27)],
                lambda j: 'metal' if j in (0, 5) else ('blue' if j == 1 else 'white'), 20, 'dark', 'dark')
        revolve(body, (1.5 * sg, -3.02, 0.55), (0, 1, 0), [(0, .16), (0.12, .1), (0.2, 0)], 'grey', 12)
        P0, P1 = st((0.6, -3.3, 0.5), 1.7, 0.1), st((1.15, -3.4, 0.55), 1.5, 0.1)
        wing_piece(body, P0 if sg > 0 else mir(P0), P1 if sg > 0 else mir(P1), 0, 1, 'white')
        g = A.part('gear_' + side, (1.45 * sg, -0.6, -0.6), (0, sg, 0), retract=1.5)
        tube(g, (1.45 * sg, -0.6, -0.6), (1.45 * sg, -0.6, -1.47), 0.055, 0.045, 'metal', 8)
        wheel(g, (1.58 * sg, -0.6, -1.47), 0.28, 0.17)
    gn = A.part('gear_nose', (0, 5.0, -0.7), (1, 0, 0), retract=1.6)
    tube(gn, (0, 5.0, -0.7), (0, 5.0, -1.55), 0.045, 0.04, 'metal', 8)
    wheel(gn, (-0.09, 5.0, -1.55), 0.20, 0.1)
    wheel(gn, (0.09, 5.0, -1.55), 0.20, 0.1)

    def F(z):
        f = (z - 0.6) / 2.4
        return st((0, -4.3 - 1.7 * f, z), 2.6 - 1.0 * f, 0.1, 0, (1, 0, 0))
    wing_piece(body, F(0.6), F(3.0), 0, 0.68, 'navy')
    pv, ax = hinge(F(0.6), F(3.0), 0.68)
    wing_piece(A.part('rudder', pv, tuple(ax)), F(0.6), F(3.0), 0.68, 1, 'navy')
    elev = A.part('elevator', (0, -6.83, 3.0), (1, 0, 0))

    def H(x):
        f = x / 3.0
        return st((x, -5.9 - 0.465 * f, 3.0), 1.5 - 0.75 * f, 0.09)
    for sg in (1, -1):
        wing_run(A, body, H, [(0, 0.15, 'full', None), (0.15, 3.0, 'ctl', elev)], sg, ch=0.62)
        tip_cap(body, H(3.0) if sg > 0 else mir(H(3.0)), 0.07 * sg, 'white')
    revolve(body, (0, -5.6, 3.02), (0, -1, 0), [(0, 0), (0.25, .1), (1.3, .12), (2.0, 0)], 'navy', 10)
    sphere(body, (0, -7.6, 3.02), 0.04, 'lwhite', 8, 5)
    sphere(body, (0, 0.5, 0.86), 0.05, 'lred', 8, 5)
    sphere(body, (0, 5.9, -0.62), 0.05, 'lwhite', 8, 5)
    tube(body, (0, 1.6, 0.82), (0, 1.35, 1.1), 0.015, 0.01, 'white', 6)
    A.meta = dict(gear=[dict(p=(0, 5.0, -1.75), steer=1, brake=0), dict(p=(-1.58, -0.6, -1.75), steer=0, brake=1), dict(p=(1.58, -0.6, -1.75), steer=0, brake=1)],
                  hull=[(0, 6.3, -0.28), (0, -7.2, 0.55), (-7.6, 0, 0.0), (7.6, 0, 0.0), (0, -7.5, 3.1), (0, 0, -0.85), (-1.5, -4, 0.05), (1.5, -4, 0.05)],
                  eye=(-0.36, 4.05, 0.42), engines=[(-1.5, -5.6, 0.55), (1.5, -5.6, 0.55)])
    return A


# ---------- Flugzeug 4: zweistrahliges Verkehrsflugzeug (Pfeilflügel, Triebwerke unter der Fläche) ----------
def build_kondor():
    A = Aircraft('kondor', (70, 0, 0))
    body = A.part('body')
    keys = [(17.6, -0.45, 0.1, 0.1, 2), (17.2, -0.4, 0.9, 0.85, 2), (16.3, -0.25, 2.1, 1.95, 2), (15.0, -0.08, 3.2, 3.1, 2), (13.2, 0, 3.9, 3.9, 2),
            (12, 0, 3.95, 3.95, 2), (-8, 0, 3.95, 3.95, 2), (-13, 0.25, 3.4, 3.45, 2), (-17, 0.75, 1.9, 2.2, 2), (-19.6, 1.05, 0.5, 0.8, 2), (-20, 1.1, 0.1, 0.2, 2)]
    wy = [-12.6 + 0.8 * (k + f) for k in range(30) for f in (0.3, 0.7)]

    def mf(y, a):
        if 14.5 < y < 15.7 and 8 < a < 64:
            return 'glass'
        if -12.6 < y < 11.4 and 68 < a < 80 and 0.3 < ((y + 12.6) / 0.8) % 1 < 0.7:
            return 'glass'
        if y > 17.2:
            return 'dark'
        if 90 < a < 101 and y < 16.3:
            return 'blue'
        if a > 135:
            return 'grey'
        return 'white'
    loft(body, sections(keys, 0.7, [14.5, 15.7, 16.3, 17.2] + wy), mf, 'dark', 'white')
    dih = tan(radians(5))

    def W(x):
        c = 6.3 - 2.4 * x / 6 if x <= 6 else 3.9 - 2.4 * (x - 6) / 11
        return st((x, 4.3 - 0.51 * x, -1.1 + dih * x), c, 0.13 - 0.03 * x / 17, 0.015)
    for sg, side in ((1, 'r'), (-1, 'l')):
        wing_run(A, body, W, [(0, 2.0, 'full', None), (2.0, 6, 'ctl', 'flap_' + side), (6, 12, 'ctl', 'flap2_' + side), (12, 12.5, 'full', None),
                              (12.5, 16.2, 'ctl', 'aileron_' + side), (16.2, 17, 'full', None)], sg, ch=0.75)
        T = W(17)
        wl = st((17.35, T['le'].y - 1.3, T['le'].z + 2.3), 0.7, 0.08, 0, (-1, 0, 0.15))
        wing_piece(body, T if sg > 0 else mir(T), wl if sg > 0 else mir(wl), 0, 1, 'blue', capA=False)
        sphere(body, (17.05 * sg, T['le'].y, T['le'].z), 0.07, 'lgreen' if sg > 0 else 'lred', 8, 5)
        # Triebwerk: Gondel, Fan-Spinner, Kerndüse, Pylon
        ec = (5.75 * sg, 5.3, -2.45)
        revolve(body, ec, (0, -1, 0), [(0, .95), (0.08, 1.08), (0.6, 1.16), (2.0, 1.12), (3.0, .95), (3.3, .9), (3.3, .6), (4.1, .45), (4.7, .0)],
                lambda j: 'metal' if j in (0, 5, 6, 7) else ('blue' if j == 1 else 'white'), 24, 'dark')
        revolve(body, (ec[0], 5.15, ec[2]), (0, 1, 0), [(0, .38), (0.25, .22), (0.42, 0)], 'grey', 12)
        P0, P1 = st((5.75, 4.6, -1.5), 3.0, 0.07, 0, (1, 0, 0)), st((5.75, 2.6, -0.72), 2.4, 0.07, 0, (1, 0, 0))
        wing_piece(body, P0 if sg > 0 else mir(P0), P1 if sg > 0 else mir(P1), 0, 1, 'white')
        g = A.part('gear_' + side, (3.8 * sg, -2.8, -1.2), (0, sg, 0), retract=1.5)
        tube(g, (3.8 * sg, -2.8, -1.2), (3.8 * sg, -2.8, -3.65), 0.13, 0.11, 'metal', 10)
        wheel(g, (3.45 * sg, -2.8, -3.65), 0.55, 0.4)
        wheel(g, (4.15 * sg, -2.8, -3.65), 0.55, 0.4)
    gn = A.part('gear_nose', (0, 13.5, -1.8), (1, 0, 0), retract=1.6)
    tube(gn, (0, 13.5, -1.8), (0, 13.5, -3.82), 0.1, 0.08, 'metal', 10)
    wheel(gn, (-0.22, 13.5, -3.82), 0.38, 0.22)
    wheel(gn, (0.22, 13.5, -3.82), 0.38, 0.22)

    def F(z):
        f = (z - 1.7) / 5.9
        return st((0, -12.6 - 4.7 * f, z), 5.8 - 3.9 * f, 0.1, 0, (1, 0, 0))
    wing_piece(body, F(1.7), F(7.6), 0, 0.68, 'blue')
    pv, ax = hinge(F(1.7), F(7.6), 0.68)
    wing_piece(A.part('rudder', pv, tuple(ax)), F(1.7), F(7.6), 0.68, 1, 'blue')
    dh = tan(radians(6))

    def H(x):
        f = x / 6.2
        return st((x, -14.8 - 0.62 * x, 0.8 + dh * x), 4.2 - 2.8 * f, 0.09)
    for sg, side in ((1, 'r'), (-1, 'l')):
        wing_run(A, body, H, [(0, 0.9, 'full', None), (0.9, 6.2, 'ctl', 'elevator_' + side)], sg, ch=0.68)
        tip_cap(body, H(6.2) if sg > 0 else mir(H(6.2)), 0.12 * sg, 'white')
    sphere(body, (0, -20.05, 1.1), 0.08, 'lwhite', 8, 5)
    sphere(body, (0, 2.0, 2.0), 0.1, 'lred', 8, 5)
    sphere(body, (0, 0.0, -2.0), 0.1, 'lred', 8, 5)
    sphere(body, (0, 13.5, -2.6), 0.09, 'lwhite', 8, 5)
    tube(body, (0, 9, 1.95), (0, 8.6, 2.45), 0.03, 0.02, 'white', 6)
    A.meta = dict(gear=[dict(p=(0, 13.5, -4.2), steer=1, brake=0), dict(p=(-3.8, -2.8, -4.2), steer=0, brake=1), dict(p=(3.8, -2.8, -4.2), steer=0, brake=1)],
                  hull=[(0, 17.6, -0.45), (0, -19.8, 0.9), (0, -15, -1.1), (-17.2, -4.5, 0.5), (17.2, -4.5, 0.5), (0, -17.5, 7.7), (0, 0, -2.0),
                        (-5.75, 3.5, -3.6), (5.75, 3.5, -3.6)],
                  eye=(-0.5, 15.25, 0.8), engines=[(-5.75, 1.2, -2.45), (5.75, 1.2, -2.45)])
    return A


# ---------- Szene + Export ----------
def to_scene(A, coll):
    for p in A.parts:
        bm = p.bm
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        for v in bm.verts:
            v.co -= p.pivot
        for e in bm.edges:
            if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > radians(38):
                e.smooth = False
        me = bpy.data.meshes.new(A.key + '.' + p.name)
        bm.to_mesh(me)
        bm.free()
        for m in p.mats:
            me.materials.append(get_mat(m))
        ob = bpy.data.objects.new(A.key + '.' + p.name, me)
        ob.location = p.pivot + A.offset
        ob['pivot'] = list(p.pivot)
        if p.axis:
            ob['axis'] = list(p.axis)
        for k, v in p.extra.items():
            ob[k] = v
        coll.objects.link(ob)
        p.ob = ob


def c3(v):
    return [round(v[0], 3), round(v[2], 3), round(-v[1], 3)]


def export(A):
    objs = []
    for p in A.parts:
        me = p.ob.data
        me.calc_loop_triangles()
        cn = me.corner_normals
        groups = {}
        for tri in me.loop_triangles:
            if tri.area < 1e-8:
                continue
            g = groups.setdefault(me.materials[tri.material_index].name[3:], dict(map={}, v=[], n=[], f=[]))
            for li in tri.loops:
                vi = me.loops[li].vertex_index
                no = cn[li].vector
                key = (vi, round(no.x, 2), round(no.y, 2), round(no.z, 2))
                idx = g['map'].get(key)
                if idx is None:
                    idx = g['map'][key] = len(g['v']) // 3
                    g['v'] += c3(me.vertices[vi].co)
                    g['n'] += [round(no.x, 2), round(no.z, 2), round(-no.y, 2)]
                g['f'].append(idx)
        o = dict(n=p.name, p=c3(p.pivot), parts=[dict(m=k, v=g['v'], nr=g['n'], f=g['f']) for k, g in groups.items()])
        if p.axis:
            o['a'] = c3(p.axis)
        o.update(p.extra)
        objs.append(o)
    meta = {}
    for k, v in A.meta.items():
        if k == 'gear':
            meta[k] = [dict(p=c3(g['p']), steer=g['steer'], brake=g['brake']) for g in v]
        elif isinstance(v, list):
            meta[k] = [c3(q) for q in v]
        else:
            meta[k] = c3(v)
    return dict(objects=objs, meta=meta)


def main():
    sc = bpy.data.scenes.get('Flugsim') or bpy.data.scenes.new('Flugsim')
    bpy.context.window.scene = sc
    for ob in list(sc.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    for c in list(sc.collection.children):
        sc.collection.children.unlink(c)
        bpy.data.collections.remove(c)
    data = {}
    for build in (build_lerche, build_wirbel, build_zephyr, build_kondor):
        A = build()
        coll = bpy.data.collections.new('fs_' + A.key)
        sc.collection.children.link(coll)
        to_scene(A, coll)
        data[A.key] = export(A)
        print(A.key, 'objects', len(A.parts), 'tris', sum(len(pt['f']) // 3 for o in data[A.key]['objects'] for pt in o['parts']))
    sun = bpy.data.objects.new('fs_sun', bpy.data.lights.new('fs_sun', 'SUN'))
    sun.data.energy = 4
    sun.rotation_euler = (radians(50), 0, radians(30))
    sc.collection.objects.link(sun)
    if sc.world is None:
        sc.world = bpy.data.worlds.new('fs_world')
    mats = {k: dict(c=v[0], m=v[1], r=v[2], o=v[3], e=v[4]) for k, v in MATS.items()}
    path = os.path.join(OUT_DIR, 'flugsim_models.js')
    with open(path, 'w', encoding='utf-8') as fh:
        fh.write('// Generated from games/models/flugsim.blend by games/models/flugsim_blender.py (Blender, bmesh): Lerche S-160, Wirbel X-300, Zephyr J-525, Kondor A-180.\n')
        fh.write('// v: xyz (Y-up, metres, nose = -Z, origin = part pivot), nr: normals, f: triangle indices, p: pivot (origin = centre of gravity), a: hinge axis.\n')
        fh.write('window.FLUGSIM_MODELS = ' + json.dumps(dict(materials=mats, aircraft=data), separators=(',', ':')) + ';\n')
    print('wrote', path, os.path.getsize(path), 'bytes')
    try:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT_DIR, 'flugsim.blend'), copy=True)
    except Exception as ex:
        print('blend not saved:', ex)


main()
