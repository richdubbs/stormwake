"""
MANTA body: the flowing wing/deck shell (split along the two fold hinges), the planing hull under it, the head lobes
and mouth intake, the folding wingtips with their glow lines, and the deck details.
"""
import math

import bmesh
import numpy as np
from mathutils import Vector

import manta_geo as g

X_TIP = 1.70
# planform, starboard half: leading and trailing edge as y(x)
LE = g.fair([(0, 3.40), (0.28, 3.37), (0.50, 3.08), (0.62, 2.46), (0.80, 1.96), (1.05, 1.48), (1.30, 0.92),
             (1.52, 0.22), (1.65, -0.48), (1.70, -1.42)], sigma=0.026)
TE = g.fair([(0, -3.40), (0.42, -3.42), (0.63, -3.32), (0.74, -2.90), (0.88, -2.28), (1.06, -1.52),
             (1.24, -1.05), (1.42, -0.88), (1.58, -0.97), (1.70, -1.48)], sigma=0.026)

ZW = g.fair([(0, 0.58), (0.4, 0.575), (0.7, 0.555), (0.95, 0.525), (1.15, 0.475), (1.35, 0.40), (1.55, 0.31),
             (1.70, 0.235)], sigma=0.07)
ZL = g.fair([(-3.45, 0.0), (-1.0, 0.012), (1.0, 0.0), (2.5, -0.035), (3.4, -0.09), (4.05, -0.13)], sigma=0.2)
TH = g.fair([(0, 0.088), (0.5, 0.086), (0.9, 0.062), (1.2, 0.044), (1.5, 0.031), (1.70, 0.02)], sigma=0.06)
HUMP = g.fair([(-3.45, 0.065), (-3.0, 0.10), (-2.3, 0.16), (-1.5, 0.21), (-0.8, 0.19), (0.0, 0.11), (1.0, 0.095),
               (1.8, 0.09), (2.7, 0.05), (3.45, 0.0)], sigma=0.16)
HUMP_W = g.fair([(-3.45, 0.40), (-2.5, 0.52), (-1.2, 0.62), (0.0, 0.70), (2.0, 0.52), (3.45, 0.34)], sigma=0.2)
RIDGE_X = g.fair([(-3.45, 0.64), (-2.2, 0.71), (-1.0, 0.72), (0.5, 0.65), (2.0, 0.53), (3.45, 0.36)], sigma=0.2)
RIDGE_A = g.fair([(-3.45, 0.02), (-3.1, 0.045), (-2.0, 0.062), (0.5, 0.058), (2.0, 0.045), (2.7, 0.03),
                  (3.3, 0.0), (3.45, 0.0)], sigma=0.12)

# fold hinge (starboard), in plan: x as a function of y. Kept fore-and-aft so the tips can also reach out sideways
# as they rise without the hinge line itself moving.
HINGE_Y0, HINGE_X0 = -1.55, 0.99
HINGE_Y1, HINGE_X1 = 1.00, 0.99
HINGE_SLOPE = (HINGE_X1 - HINGE_X0) / (HINGE_Y1 - HINGE_Y0)
FOLD = math.radians(80)
GAP = 0.009


def hinge_x(y):
    return HINGE_X0 + (y - HINGE_Y0) * HINGE_SLOPE


def _outline(fn):
    xs = [X_TIP * (1 - (1 - i / 260) ** 1.6) for i in range(261)]
    return np.array([(x, fn(x)) for x in xs])


_LEP = _outline(LE)
_TEP = _outline(TE)


def _dist(poly, px, py):
    a = poly[:-1]
    d = poly[1:] - a
    ap = np.array([px, py]) - a
    t = np.clip((ap * d).sum(1) / np.maximum((d * d).sum(1), 1e-12), 0, 1)
    q = ap - d * t[:, None]
    return float(np.sqrt((q * q).sum(1).min()))


_cache = {}


def edge(x, y):
    """0 at the planform edge, 1 well inside: the rounded nose of the wing section."""
    key = (round(abs(x), 4), round(y, 4))
    v = _cache.get(key)
    if v is None:
        ax = abs(x)
        if ax >= X_TIP - 1e-5 or y >= LE(ax) - 1e-5 or y <= TE(ax) + 1e-5:
            v = 0.0
        else:
            v = 1.0
            for poly, r in ((_LEP, 0.15), (_TEP, 0.075)):
                t = min(1.0, _dist(poly, ax, y) / r)
                v = min(v, math.sqrt(max(0.0, 1 - (1 - t) ** 2)))
        _cache[key] = v
    return v


def zmid(x, y):
    ax = abs(x)
    return ZW(ax) + ZL(y) * (1 - g.smoothstep(0.8, 1.5, ax))


def crown(x, y):
    ax = abs(x)
    t = ax / HUMP_W(y)
    hump = HUMP(y) * (1 - t * t) ** 2 if t < 1 else 0.0
    d = (ax - RIDGE_X(y)) / (0.075 if ax > RIDGE_X(y) else 0.115)
    ridge = RIDGE_A(y) * math.exp(-d * d)
    return hump + ridge


def ztop(x, y):
    return zmid(x, y) + (TH(abs(x)) + crown(x, y)) * edge(x, y)


def zbot(x, y):
    return zmid(x, y) - TH(abs(x)) * edge(x, y)


def deck_z(x, y):
    """Deck height well inside the planform (no edge rounding), for fittings."""
    return zmid(x, y) + TH(abs(x)) + crown(x, y)


def deck_normal(x, y, e=0.01):
    dzx = (ztop(x + e, y) - ztop(x - e, y)) / (2 * e)
    dzy = (ztop(x, y + e) - ztop(x, y - e)) / (2 * e)
    return Vector((-dzx, -dzy, 1)).normalized()


def on_deck(x, y, lift=0.0):
    return Vector((x, y, ztop(x, y))) + deck_normal(x, y) * lift


# ───────────────────────────── shell ─────────────────────────────

CANOPY_W = g.fair([(-0.62, 0.0), (-0.45, 0.17), (-0.15, 0.32), (0.3, 0.385), (0.8, 0.34), (1.2, 0.23),
                   (1.5, 0.10), (1.62, 0.0)], sigma=0.04)
CANOPY_Y0, CANOPY_Y1 = -0.62, 1.62
# deck intakes (starboard), narrow at the mouth and widening aft: (inner x, outer x) at the aft and forward ends
IN_Y0, IN_Y1 = -2.42, -1.22
IN_AFT, IN_FWD = (0.25, 0.575), (0.385, 0.455)


def intake_x(y):
    t = (y - IN_Y0) / (IN_Y1 - IN_Y0)
    return IN_AFT[0] + (IN_FWD[0] - IN_AFT[0]) * t, IN_AFT[1] + (IN_FWD[1] - IN_AFT[1]) * t


def _shell_bm():
    nx, ny = 34, 80
    xs = []
    for i in range(nx + 1):
        u = i / nx
        xs.append(X_TIP * (0.6 * u + 0.4 * math.sin(u * math.pi / 2)))
    bm = bmesh.new()
    top, bot = {}, {}
    for i in range(-nx, nx + 1):
        x = xs[abs(i)] * (1 if i >= 0 else -1)
        ax = abs(x)
        for j in range(ny + 1):
            v = j / ny
            s = 0.55 * v + 0.45 * (0.5 - 0.5 * math.cos(math.pi * v))
            y = TE(ax) + (LE(ax) - TE(ax)) * s
            rim = j == 0 or j == ny or abs(i) == nx
            t = bm.verts.new((x, y, zmid(x, y) if rim else ztop(x, y)))
            top[i, j] = t
            bot[i, j] = t if rim else bm.verts.new((x, y, zbot(x, y)))
    for i in range(-nx, nx):
        for j in range(ny):
            f = bm.faces.new((top[i, j], top[i + 1, j], top[i + 1, j + 1], top[i, j + 1]))
            f.material_index = 0
            q = (bot[i, j], bot[i, j + 1], bot[i + 1, j + 1], bot[i + 1, j])
            if len(set(q)) >= 3:
                try:
                    f = bm.faces.new(tuple(dict.fromkeys(q)))
                    f.material_index = 1
                except ValueError:
                    pass
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0003)
    bm.normal_update()
    return bm


def _hinge_plane(side, offset):
    no = Vector((1.0, -HINGE_SLOPE, 0.0)).normalized()
    co = Vector((HINGE_X0, HINGE_Y0, 0.0)) + no * offset
    if side < 0:
        co.x, no.x = -co.x, -no.x
    return co, no


def _cut(bm, co, no, keep_outer):
    geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
    bmesh.ops.bisect_plane(bm, geom=geom, plane_co=co, plane_no=no, dist=1e-5,
                           clear_outer=not keep_outer, clear_inner=keep_outer)
    boundary = [e for e in bm.edges if e.is_boundary]
    if boundary:
        res = bmesh.ops.triangle_fill(bm, edges=boundary, use_beauty=True, use_dissolve=False)
        want = no * (-1 if keep_outer else 1)
        bm.normal_update()
        for f in [e for e in res["geom"] if isinstance(e, bmesh.types.BMFace)]:
            f.material_index = 2
            if f.normal.dot(want) < 0:
                f.normal_flip()


def _smooth_normals(bm):
    """Vertex normals from the skin faces only (not the cut caps), keyed by position."""
    bm.normal_update()
    out = {}
    for v in bm.verts:
        n = Vector((0, 0, 0))
        for f in v.link_faces:
            if f.material_index != 2:
                n += f.normal * f.calc_area()
        if n.length > 1e-12:
            out[tuple(round(c, 4) for c in v.co)] = n.normalized()
    return out


def _emit(bm, index, name, normals=None, angle=40.0):
    part = bm.copy()
    bmesh.ops.delete(part, geom=[f for f in part.faces if f.material_index != index], context="FACES")
    if not part.faces:
        part.free()
        return None
    ob = g.from_bm(name, part, angle)
    if normals is not None:
        me = ob.data
        ns = []
        for v in me.vertices:
            ns.append(normals.get(tuple(round(c, 4) for c in v.co), v.normal.copy()))
        for e in me.edges:
            e.use_edge_sharp = False
        me.normals_split_custom_set_from_vertices(ns)
    return ob


def _bisect_region(bm, box, planes):
    x0, x1, y0, y1 = box
    for co, no in planes:
        faces = []
        for f in bm.faces:
            if f.material_index != 0:
                continue
            c = f.calc_center_median()
            if x0 - 0.15 < c.x < x1 + 0.15 and y0 - 0.2 < c.y < y1 + 0.2:
                faces.append(f)
        edges = list({e for f in faces for e in f.edges})
        verts = list({v for f in faces for v in f.verts})
        bmesh.ops.bisect_plane(bm, geom=verts + edges + faces, plane_co=co, plane_no=no, dist=1e-5)


def shell():
    full = _shell_bm()
    # fixed centre body
    mid = full.copy()
    for side in (1, -1):
        co, no = _hinge_plane(side, -GAP)
        _cut(mid, co, no, keep_outer=False)
    normals = _smooth_normals(mid)
    # openings: the cockpit and the two deck intakes (top skin only)
    for sx in (1, -1):
        a, b = sorted((sx * IN_AFT[0], sx * IN_AFT[1]))
        planes = [(Vector((0, IN_Y0, 0)), Vector((0, 1, 0))), (Vector((0, IN_Y1, 0)), Vector((0, 1, 0)))]
        for k in (0, 1):
            d = Vector((sx * (IN_FWD[k] - IN_AFT[k]), IN_Y1 - IN_Y0, 0))
            planes.append((Vector((sx * IN_AFT[k], IN_Y0, 0)), Vector((d.y, -d.x, 0)).normalized()))
        _bisect_region(mid, (a, b, IN_Y0, IN_Y1), planes)
    mid.normal_update()
    dead = []
    for f in mid.faces:
        if f.material_index != 0:
            continue
        c = f.calc_center_median()
        if IN_Y0 < c.y < IN_Y1 and intake_x(c.y)[0] < abs(c.x) < intake_x(c.y)[1]:
            dead.append(f)
        elif CANOPY_Y0 + 0.1 < c.y < CANOPY_Y1 - 0.14 and abs(c.x) < CANOPY_W(c.y) - 0.035:
            dead.append(f)
    # new vertices from the bisect sit on the old skin: give them interpolated normals
    for f in mid.faces:
        for v in f.verts:
            key = tuple(round(c, 4) for c in v.co)
            if key not in normals and f.material_index == 0:
                normals[key] = deck_normal(v.co.x, v.co.y)
    # the underside inside the hull is never seen
    for f in mid.faces:
        if f.material_index == 1:
            c = f.calc_center_median()
            if -3.1 < c.y < 2.7 and abs(c.x) < H_XS(c.y) - 0.15:
                dead.append(f)
    bmesh.ops.delete(mid, geom=dead, context="FACES")
    _emit(mid, 0, "paint__LIVERY__root", normals)
    _emit(mid, 1, "paint__SECONDARY__root", normals)
    _emit(mid, 2, "trim__MATTE__root")
    mid.free()
    # wingtips
    for side, part in ((1, "wingR"), (-1, "wingL")):
        tip = full.copy()
        co, no = _hinge_plane(side, GAP)
        _cut(tip, co, no, keep_outer=True)
        normals = _smooth_normals(tip)
        _emit(tip, 0, f"paint__LIVERY__{part}", normals)
        # white belly: the outer face of each fin in Overdrive, so it stands out from the hull behind it
        _emit(tip, 1, f"paint__ACCENT__{part}", normals)
        _emit(tip, 2, f"trim__GUNMETAL__{part}")
        tip.free()
    full.free()


def hinge_line():
    """The 3D fold axis (starboard): on the top skin, so a folding tip never swings into the fixed wing."""
    z0, z1 = ztop(HINGE_X0, HINGE_Y0), ztop(HINGE_X1, HINGE_Y1)
    lift = 0.0
    for i in range(41):
        y = -2.5 + 4.2 * i / 40
        line = z0 + (z1 - z0) * (y - HINGE_Y0) / (HINGE_Y1 - HINGE_Y0)
        x = hinge_x(y)
        if y < LE(x) and y > TE(x):
            lift = max(lift, ztop(x, y) - line)
    return Vector((HINGE_X0, HINGE_Y0, z0 + lift)), Vector((HINGE_X1, HINGE_Y1, z1 + lift))


def _crossing(fn, lo, hi):
    """x where the outline y = fn(x) crosses the hinge."""
    def side(x):
        return x - hinge_x(fn(x))
    a, b = lo, hi
    for _ in range(50):
        m = (a + b) / 2
        if side(m) * side(a) <= 0:
            b = m
        else:
            a = m
    return (a + b) / 2


def hinge_gear():
    p0, p1 = hinge_line()
    y_front = LE(_crossing(LE, 0.8, 1.69))
    y_rear = TE(_crossing(TE, 0.66, 1.2))
    d = p1 - p0

    def at(y):
        return p0 + d * ((y - p0.y) / d.y)

    for side in (1, -1):
        def pt(y, dz=0.0, dx=0.0):
            p = at(y)
            return Vector((side * (p.x + dx), p.y, p.z + dz))
        # three knuckle barrels on the axis (round about it, so they stay put while the tip swings)
        run = y_front - y_rear
        for ya, yb in [(y_rear + run * f, y_rear + run * f + 0.24) for f in (0.14, 0.45, 0.74)]:
            g.tube("trim__GUNMETAL__root", [pt(ya, -0.016), pt((ya + yb) / 2, -0.016), pt(yb, -0.016)], 0.022, sides=8)
            for yy in (ya, yb):
                g.tube("trim__CHROME__root", [pt(yy - 0.01, -0.016), pt(yy + 0.01, -0.016)], 0.027, sides=8)
        # glow channel on the fixed wing's cut face, revealed when the tip folds up
        path = []
        for i in range(25):
            y = y_rear + 0.28 + (y_front - 0.32 - y_rear - 0.28) * i / 24
            x = hinge_x(y) - GAP - 0.002
            path.append(Vector((side * x, y, zmid(x, y) - 0.004)))
        g.tube("emissive__RAMP__root__0.5_3", path, 0.014, sides=5)


# ───────────────────────────── glow edges ─────────────────────────────

def _edge_run(fn, xa, xb, n, lift=0.0):
    pts = []
    for i in range(n):
        x = xa + (xb - xa) * i / (n - 1)
        y = fn(x)
        pts.append(Vector((x, y, zmid(x, y) + lift)))
    return pts


def edges():
    xl = _crossing(LE, 0.8, 1.69)
    xt = _crossing(TE, 0.66, 1.2)
    for side, part in ((1, "wingR"), (-1, "wingL")):
        def m(pts):
            return [Vector((side * p.x, p.y, p.z)) for p in pts]
        # leading edge: body, then wingtip
        g.tube("emissive__RAMP__root__0.9_3", m(_edge_run(LE, 0.56, xl - 0.02, 40)), 0.019, sides=6)
        g.tube(f"emissive__RAMP__{part}__0.9_3", m(_edge_run(LE, xl + 0.035, 1.693, 52)),
               lambda t: 0.019 - 0.011 * t * t, sides=6)
        # trailing edge
        g.tube("emissive__RAMP__root__0.6_3", m(_edge_run(TE, 0.66, xt - 0.015, 20)), 0.012, sides=5)
        g.tube(f"emissive__RAMP__{part}__0.6_3", m(_edge_run(TE, xt + 0.03, 1.69, 36)), 0.012, sides=5)
        # a second line under the tip: the outer face of the fin in Overdrive
        under = []
        for i in range(30):
            x = xl - 0.02 + (1.60 - xl + 0.02) * i / 29
            y = LE(x) - 0.30 + 0.06 * i / 29
            x2 = max(x, hinge_x(y) + 0.09)
            under.append(Vector((side * x2, y, zbot(x2, y) - 0.004)))
        under = [p for p in under if p.y > TE(abs(p.x)) + 0.05]
        if len(under) > 3:
            g.tube(f"emissive__RAMP__{part}__0.4_3", under, 0.011, sides=5)
        # navigation light on the tip
        g.ellipsoid(f"emissive__RAMP__{part}__1.6_3", (side * 1.688, LE(1.69) - 0.06, zmid(1.69, LE(1.69) - 0.06)), (0.016, 0.07, 0.016), u=8, v=6)
    # mouth upper lip
    lip = _edge_run(LE, -0.47, 0.47, 28)
    lip = [Vector((p.x, LE(abs(p.x)), zmid(p.x, p.y))) for p in lip]
    g.tube("trim__TITANIUM__root", lip, 0.024, sides=7)


# ───────────────────────────── planing hull ─────────────────────────────

H_ZK = g.fair([(-3.43, -0.24), (-2.8, -0.29), (-1.5, -0.335), (0.0, -0.345), (1.2, -0.30), (2.0, -0.21),
               (2.6, -0.09), (3.0, 0.045), (3.2, 0.14), (3.37, 0.255)], sigma=0.07)
H_XC = g.fair([(-3.43, 0.64), (-3.0, 0.685), (-2.4, 0.745), (-1.2, 0.78), (0.0, 0.775), (1.2, 0.715),
               (2.0, 0.61), (2.6, 0.47), (3.0, 0.31), (3.2, 0.20), (3.37, 0.06)], sigma=0.07)
H_ZC = g.fair([(-3.43, -0.045), (-1.5, -0.05), (0.0, -0.04), (1.2, -0.005), (2.0, 0.04), (2.6, 0.095),
               (3.0, 0.16), (3.2, 0.215), (3.37, 0.285)], sigma=0.07)
H_XS = g.fair([(-3.43, 0.665), (-3.0, 0.72), (-2.4, 0.80), (-1.2, 0.845), (0.0, 0.84), (1.2, 0.78),
               (2.0, 0.68), (2.6, 0.55), (3.0, 0.42), (3.2, 0.30), (3.37, 0.11)], sigma=0.07)
H_ZS = g.fair([(-3.43, 0.47), (-2.8, 0.515), (-1.5, 0.52), (0.0, 0.515), (1.2, 0.50), (2.0, 0.49), (2.6, 0.45),
               (3.0, 0.345), (3.2, 0.305), (3.37, 0.30)], sigma=0.07)


def hull_ys(n=54):
    return [-3.43 + 6.80 * (0.7 * i / (n - 1) + 0.3 * math.sin(i / (n - 1) * math.pi / 2)) for i in range(n)]


def _flank(side, ys, rings):
    """Topside skin with a recessed jet intake slot cut along the grid: shallow at the front, deep at the back."""
    n = len(rings[0])
    win = [i for i, y in enumerate(ys) if -2.45 <= y <= -1.05]
    i0, i1 = win[0], win[-1]
    k0, k1 = 1, 3
    verts = [p for r in rings for p in r]
    faces = []
    for i in range(len(rings) - 1):
        for k in range(n - 1):
            if i0 <= i < i1 and k0 <= k < k1:
                continue
            faces.append((i * n + k, i * n + k + 1, (i + 1) * n + k + 1, (i + 1) * n + k))
    g.make("paint__LIVERY__root", verts, faces, angle=45, ref=lambda c: (side, 0.0, 0.12))

    def inner(i, k):
        x, y, z = rings[i][k]
        t = (ys[i1] - ys[i]) / (ys[i1] - ys[i0])
        return (x - side * 0.11 * g.smoothstep(0.0, 0.75, t), y, z)

    floor = [[inner(i, k) for k in range(k0, k1 + 1)] for i in range(i0, i1 + 1)]
    g.loft("trim__MATTE__root", floor, wrap=False, ref=lambda c: (side, 0, 0))
    for k, up in ((k0, 1), (k1, -1)):
        g.loft("trim__GUNMETAL__root", [[rings[i][k], inner(i, k)] for i in range(i0, i1 + 1)], wrap=False,
               ref=lambda c, w=up: (0, 0, w))
    g.loft("trim__GUNMETAL__root", [[rings[i0][k], inner(i0, k)] for k in range(k0, k1 + 1)], wrap=False,
           ref=lambda c: (0, 1, 0))
    rim = [rings[i][k0] for i in range(i0, i1 + 1)] + [rings[i1][k] for k in range(k0 + 1, k1 + 1)]
    rim += [rings[i][k1] for i in range(i1 - 1, i0 - 1, -1)] + [rings[i0][k] for k in range(k1 - 1, k0 - 1, -1)]
    rim = [Vector((p[0] + side * 0.004, p[1], p[2])) for p in rim]
    g.tube("trim__CHROME__root", rim + [rim[1]], 0.009, sides=5, cap=False)
    # slanted guide vanes and the glow deep in the throat
    for i in (i0 + 2, i0 + 5):
        a, b_ = Vector(inner(i, k0)), Vector(inner(i, k1))
        lean = Vector((side * 0.04, 0, 0))
        g.tube("trim__GUNMETAL__root", [a + lean + Vector((0, 0.09, 0)), b_ + lean + Vector((0, -0.06, 0))], 0.012, sides=4)
    a, b_ = Vector(inner(i0, k0)), Vector(inner(i0, k1))
    off = Vector((side * 0.025, 0.02, 0))
    g.tube("emissive__RAMP__root__0.6_3", [a.lerp(b_, 0.15) + off, a.lerp(b_, 0.85) + off], 0.018, sides=5)


def hull():
    ys = hull_ys()
    for side in (1, -1):
        top, low, bottom, cap = [], [], [], []
        for y in ys:
            xs, zs, xc, zc, zk = H_XS(y), H_ZS(y), H_XC(y), H_ZC(y), H_ZK(y)
            ring = []
            # the grid rows close up toward the front of the flank intake, giving its slot a pointed duct shape
            u = g.smoothstep(-2.3, -1.05, y) * (1 - g.smoothstep(-1.0, -0.35, y))
            lo, hi = 1 / 6 + 0.15 * u, 0.52 - 0.15 * u
            rows = [0.0, lo, (lo + hi) / 2, hi] + [hi + (1 - hi) * k / 3 for k in (1, 2, 3)]
            for t in rows:  # flared topside with a soft hollow above the chine
                x = xc + (xs - xc) * t - 0.035 * math.sin(math.pi * t) * min(1, xc * 2)
                ring.append((side * x, y, zc + (zs - zc) * t))
            top.append(ring)
            flat = max(0.0, min(0.075, xc * 0.18))
            low.append([(side * xc, y, zc), (side * (xc - flat), y, zc - 0.012)])
            br = []
            for k in range(7):
                t = k / 6
                x = (xc - flat) * (1 - t)
                z = (zc - 0.012) + (zk - (zc - 0.012)) * t - 0.025 * math.sin(math.pi * t)
                br.append((side * x, y, z))
            bottom.append(br)
            cap.append([(side * xs, y, zs), (side * max(0.0, xs - 0.14), y, zs + 0.015)])
        _flank(side, ys, top)
        g.loft("trim__CHROME__root", low, wrap=False, ref=lambda c: (0, 0, -1))
        g.loft("trim__CARBON__root", bottom, wrap=False, ref=lambda c, s=side: (s * 0.35, 0.0, -1.0), angle=45)
        g.loft("paint__LIVERY__root", cap, wrap=False, ref=lambda c: (0, 0, 1))
        # spray rail along the chine and two running strakes under it
        rail = [Vector((side * (H_XC(y) + 0.004), y, H_ZC(y) + 0.012)) for y in ys[:-2]]
        g.tube("paint__ACCENT__root", rail, 0.026, sides=6, squash=0.75)
        for frac in (0.34, 0.66):
            pts = []
            for y in ys[:-6]:
                xc, zc, zk = H_XC(y), H_ZC(y), H_ZK(y)
                pts.append(Vector((side * xc * (1 - frac), y, zc + (zk - zc) * frac - 0.02)))
            g.tube("trim__TITANIUM__root", pts, 0.014, sides=4)
        # glow line along the flank
        flank = []
        for i in range(44):
            y = -3.25 + 5.55 * i / 43
            t = 0.60
            x = H_XC(y) + (H_XS(y) - H_XC(y)) * t - 0.035 * math.sin(math.pi * t)
            flank.append(Vector((side * (x + 0.006), y, H_ZC(y) + (H_ZS(y) - H_ZC(y)) * t)))
        g.tube("emissive__RAMP__root__0.5_3", flank, lambda u: 0.012 * min(1.0, 0.2 + 5 * min(u, 1 - u)), sides=5)
    # stem band
    stem = [Vector((0, y, H_ZK(y))) for y in [2.2 + 1.17 * i / 14 for i in range(15)]]
    stem.append(Vector((0, 3.39, 0.30)))
    g.tube("trim__TITANIUM__root", stem, 0.022, sides=6)


# ───────────────────────────── head lobes and mouth intake ─────────────────────────────

def horns():
    spine = g.catmull([(0.47, 2.45, 0.505), (0.545, 2.98, 0.50), (0.545, 3.45, 0.478), (0.48, 3.80, 0.458),
                       (0.36, 3.98, 0.445)], per=9)
    rx = g.pchip([(0, 0.12), (0.25, 0.165), (0.55, 0.138), (0.82, 0.092), (0.95, 0.055), (1.0, 0.018)])
    rz = g.pchip([(0, 0.07), (0.25, 0.086), (0.55, 0.068), (0.82, 0.045), (0.95, 0.03), (1.0, 0.012)])
    for side in (1, -1):
        rings = []
        n = len(spine)
        for i, p in enumerate(spine):
            u = i / (n - 1)
            t = (spine[min(n - 1, i + 1)] - spine[max(0, i - 1)]).normalized()
            s = t.cross(Vector((0, 0, 1))).normalized()
            v = s.cross(t).normalized()
            ring = []
            for k in range(18):
                a = math.tau * k / 18
                c, sn = math.cos(a), math.sin(a)
                q = p + s * (math.copysign(abs(c) ** 0.9, c) * rx(u)) + v * (math.copysign(abs(sn) ** 1.12, sn) * rz(u))
                ring.append((side * q.x, q.y, q.z))
            rings.append(ring)
        g.loft("paint__LIVERY__root", rings, wrap=True, cap0=True, cap1=True, closed=True, angle=50)
        glow = []
        for i, p in enumerate(spine[8:], 8):
            u = i / (n - 1)
            t = (spine[min(n - 1, i + 1)] - spine[i - 1]).normalized()
            s = t.cross(Vector((0, 0, 1))).normalized()
            q = p + s * (rx(u) * 0.985)
            glow.append(Vector((side * q.x, q.y, q.z)))
        g.tube("emissive__RAMP__root__0.9_3", glow, lambda u: 0.017 - 0.009 * u, sides=5)
        g.ellipsoid("emissive__RAMP__root__1.6_3", (side * 0.362, 3.978, 0.445), (0.022, 0.03, 0.019), u=8, v=6)


def mouth():
    # throat wall and floor
    g.make("trim__MATTE__root", [(-0.46, 2.98, 0.22), (0.46, 2.98, 0.22), (0.46, 2.98, 0.52), (-0.46, 2.98, 0.52)],
           [(0, 1, 2, 3)], ref=lambda c: (0, 1, 0))
    floor = []
    for i in range(8):
        y = 2.96 + 0.41 * i / 7
        x = H_XS(y)
        floor.append([(-x, y, H_ZS(y) + 0.002), (-x * 0.5, y, H_ZS(y) + 0.008), (0, y, H_ZS(y) + 0.01),
                      (x * 0.5, y, H_ZS(y) + 0.008), (x, y, H_ZS(y) + 0.002)])
    g.loft("trim__GUNMETAL__root", floor, wrap=False, ref=lambda c: (0, 0, 1))
    for x in (-0.30, -0.15, 0.0, 0.15, 0.30):
        g.box("trim__GUNMETAL__root", (x, 3.12, 0.40), (0.016, 0.17, 0.19), bevel=0.006)
    for z in (0.355, 0.43):
        g.box("emissive__RAMP__root__0.5_3", (0, 3.0, z), (0.80, 0.02, 0.028), bevel=0.006)
    # tow eye
    g.tube("trim__CHROME__root", [Vector((0.045 * math.cos(a), 3.37 + 0.05 * math.sin(a), 0.235))
                                  for a in [math.pi * i / 10 for i in range(11)]], 0.011, sides=5)


# ───────────────────────────── deck details ─────────────────────────────

def _ribbon(name, pts_xy, width=0.011, lift=0.0045, step=0.06):
    """A panel gap: a narrow dark strip lying on the deck along a plan-view polyline."""
    dense = []
    for (ax, ay), (bx, by) in zip(pts_xy, pts_xy[1:]):
        n = max(1, int(math.hypot(bx - ax, by - ay) / step))
        dense += [(ax + (bx - ax) * k / n, ay + (by - ay) * k / n) for k in range(n)]
    dense.append(pts_xy[-1])
    rings = []
    for i, (x, y) in enumerate(dense):
        a = dense[max(0, i - 1)]
        b = dense[min(len(dense) - 1, i + 1)]
        tx, ty = b[0] - a[0], b[1] - a[1]
        ln = math.hypot(tx, ty) or 1
        sx, sy = -ty / ln * width / 2, tx / ln * width / 2
        rings.append([tuple(on_deck(x + sx, y + sy, lift)), tuple(on_deck(x - sx, y - sy, lift))])
    g.loft(name, rings, wrap=False, ref=lambda c: (0, 0, 1))


def _band(name, s, xa, xb, n):
    """Strip just inside the leading edge, tapering toward the tip."""
    rings = []
    for i in range(n):
        x = xa + (xb - xa) * i / (n - 1)
        e = 0.012
        dy = (LE(min(X_TIP, x + e)) - LE(x - e)) / (2 * e)
        ln = math.hypot(1, dy)
        nx, ny = dy / ln, -1 / ln                        # inward plan normal of the leading edge
        w = 0.125 * (1 - g.smoothstep(1.05, 1.66, x)) + 0.02
        w *= g.smoothstep(0.69, 0.86, x) * 0.9 + 0.1
        ring = []
        for k in range(4):
            d = 0.055 + w * k / 3
            px, py = x + nx * d, LE(x) + ny * d
            ring.append(tuple(on_deck(s * px, py, 0.0045)))
        rings.append(ring)
    g.loft(name, rings, wrap=False, ref=lambda c: (0, 0, 1))


def panels():
    gap = "trim__MATTE__root"
    for s in (1, -1):
        # shoulder seam outboard of the highlight ridge
        _ribbon(gap, [(s * (RIDGE_X(y) + 0.03 + 0.095 * g.smoothstep(-2.9, -1.3, y)), y) for y in g.linspace(-3.04, 2.2, 40)])
        # engine hatch
        _ribbon(gap, [(s * 0.17, -0.82), (s * 0.20, -1.2), (s * 0.20, -2.45), (s * 0.13, -2.62), (0, -2.64)])
        # foredeck hatch
        _ribbon(gap, [(0, 2.92), (s * 0.19, 2.86), (s * 0.26, 2.62), (s * 0.30, 2.05), (s * 0.24, 1.93), (0, 1.90)])
        # wing seams
        _ribbon(gap, [(s * (RIDGE_X(0.95) + 0.13), 0.95), (s * (hinge_x(0.80) - 0.05), 0.80)])
        _ribbon(gap, [(s * (RIDGE_X(-1.2) + 0.125), -1.2), (s * (hinge_x(-1.34) - 0.045), -1.34)])
        _ribbon("paint__ACCENT__root", [(s * (RIDGE_X(y) + 0.004), y) for y in g.linspace(-2.9, 2.45, 44)],
                width=0.022, lift=0.004)
        part = "wingR" if s > 0 else "wingL"
        # the white shoulder band that outlines the wing, as on an oceanic manta
        xl = _crossing(LE, 0.8, 1.69)
        _band("paint__ACCENT__root", s, 0.70, xl - 0.03, 16)
        _band(f"paint__ACCENT__{part}", s, xl + 0.035, 1.64, 34)
        # gill vents near the front of each folding tip: dark slot with a glow in it
        for k in range(3):
            y = 0.62 - 0.24 * k
            a = (s * (hinge_x(y) + 0.075), y)
            c = (s * (hinge_x(y - 0.14) + 0.30 + 0.03 * k), y - 0.17)
            _ribbon(f"trim__CARBON__{part}", [a, c], width=0.085, lift=0.005)
            _ribbon(f"emissive__RAMP__{part}__0.35_3", [(a[0] * 1.012, a[1] - 0.004), (c[0] * 0.988, c[1] + 0.008)],
                    width=0.026, lift=0.008)
        # swept accent chevron toward the back of each tip
        for k, w in ((0, 0.07), (1, 0.03)):
            y = -0.02 - 0.22 * k
            _ribbon(f"paint__SECONDARY__{part}", [(s * (hinge_x(y) + 0.05), y), (s * (1.42 - 0.04 * k), y - 0.50)],
                    width=w, lift=0.0045)
        # a broad band on the underside, seen on the fin faces in Overdrive
        rings = []
        for i in range(14):
            t = i / 13
            y = 0.55 - 1.30 * t
            x = hinge_x(y) + 0.08 + 0.36 * t
            rings.append([(s * x, y + 0.09, zbot(x, y + 0.09) - 0.005), (s * x, y - 0.09, zbot(x, y - 0.09) - 0.005)])
        g.loft(f"paint__SECONDARY__{part}", rings, wrap=False, ref=lambda c: (0, 0, -1))
        # flush filler caps
        c = on_deck(s * 0.40, -0.92, 0.0)
        n = deck_normal(s * 0.40, -0.92)
        g.lathe("trim__CHROME__root", c, [(-0.02, 0.062), (0.012, 0.062), (0.02, 0.05)], segs=18, axis=n)
        g.lathe("trim__GUNMETAL__root", c, [(0.014, 0.05), (0.024, 0.03), (0.025, 0.001)], segs=18, axis=n)
    _ribbon(gap, [(x, 1.74 + 0.05 * math.cos(x * 2.5)) for x in g.linspace(-0.62, 0.62, 21)])


def build():
    shell()
    hinge_gear()
    edges()
    hull()
    horns()
    mouth()
    panels()
