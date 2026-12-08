"""
MANTA fittings: cockpit, canopy and pilot; recessed deck intakes with their Overdrive doors; the tail; the stern.
"""
import math

from mathutils import Matrix, Vector

import manta_body as b
import manta_geo as g

TAU = math.pi * 2

# ───────────────────────────── cockpit and canopy ─────────────────────────────

CANOPY_H = g.fair([(-0.62, 0.0), (-0.45, 0.13), (-0.15, 0.30), (0.2, 0.365), (0.55, 0.36), (0.9, 0.27),
                   (1.25, 0.14), (1.62, 0.0)], sigma=0.05)


def _loop(inset, n=64):
    """Plan outline of the canopy base, moved in by `inset`."""
    y0, y1 = b.CANOPY_Y0 + inset * 1.4, b.CANOPY_Y1 - inset * 2.2
    pts = []
    for i in range(n):
        a = TAU * i / n
        y = (y0 + y1) / 2 + (y1 - y0) / 2 * math.cos(a)
        w = max(0.0, b.CANOPY_W(y) - inset)
        pts.append((w * (1 if math.sin(a) >= 0 else -1) * min(1.0, abs(math.sin(a)) * 6), y))
    return pts


def cockpit():
    # coaming: a rounded lip that frames the opening
    rings = []
    for inset, lift in ((0.085, -0.01), (0.075, 0.012), (0.035, 0.03), (0.0, 0.028), (-0.025, 0.016), (-0.038, -0.004)):
        rings.append([(x, y, b.deck_z(x, y) + lift) for x, y in _loop(inset)])
    g.loft("trim__CARBON__root", rings, wrap=True, ref=lambda c: (c.x * 0.3, 0, 1), angle=50)
    # tub
    rings = []
    for inset, depth in ((0.08, -0.004), (0.10, 0.16), (0.13, 0.27), (0.20, 0.30)):
        rings.append([(x, y, b.deck_z(x, y) - depth) for x, y in _loop(inset)])
    g.loft("trim__MATTE__root", rings, wrap=True, cap1=True, ref=lambda c: (-c.x, (0.4 - c.y) * 0.25, 0.5), angle=45)

    # glass bubble
    rings = []
    n = 30
    for i in range(n + 1):
        t = i / n
        y = b.CANOPY_Y0 + (b.CANOPY_Y1 - b.CANOPY_Y0) * (0.5 - 0.5 * math.cos(math.pi * t)) * 0.5 \
            + (b.CANOPY_Y1 - b.CANOPY_Y0) * t * 0.5
        w = max(0.004, b.CANOPY_W(y) - 0.006)
        h = CANOPY_H(y)
        ring = []
        for k in range(27):
            a = math.pi * k / 26
            c = math.cos(a)
            x = w * math.copysign(abs(c) ** 0.85, c)
            ring.append((x, y, b.deck_z(x, y) + 0.024 + h * max(0.0, math.sin(a)) ** 0.82))
        rings.append(ring)
    g.loft("glass__NONE__root", rings, wrap=False,
           ref=lambda c: (c.x, (c.y - 0.45) * 0.35, c.z - 0.5), angle=60)

    def crest(x, y):
        w = max(0.004, b.CANOPY_W(y) - 0.006)
        s = math.sqrt(max(0.0, 1 - min(1.0, abs(x) / w) ** 2))
        return b.deck_z(x, y) + 0.024 + CANOPY_H(y) * s ** 0.82

    # frame hoops
    for y in (-0.16, 0.74):
        w = b.CANOPY_W(y) - 0.006
        pts = []
        for k in range(27):
            c = math.cos(math.pi * k / 26)
            x = w * math.copysign(abs(c) ** 0.85, c)
            pts.append(Vector((x, y, b.deck_z(x, y) + 0.026 + CANOPY_H(y) * max(0.0, math.sin(math.pi * k / 26)) ** 0.82)))
        g.tube("trim__CARBON__root", pts, 0.015, sides=6)
    spine = [Vector((0, y, crest(0, y) + 0.004)) for y in g.linspace(-0.6, -0.16, 10)]
    g.tube("paint__ACCENT__root", spine, 0.02, sides=6, squash=0.6)
    # canopy edge strip
    pts = [Vector((x * 1.04, y, b.deck_z(x * 1.04, y) + 0.027)) for x, y in _loop(0.0, 72)]
    g.tube("emissive__RAMP__root__0.45_2", pts + [pts[0]], 0.007, sides=4, cap=False)
    # mirrors
    for s in (1, -1):
        base = Vector((s * (b.CANOPY_W(0.95) + 0.02), 0.95, b.deck_z(b.CANOPY_W(0.95), 0.95) + 0.01))
        head = base + Vector((s * 0.11, -0.02, 0.10))
        g.tube("trim__CARBON__root", [base, base + Vector((s * 0.055, 0.0, 0.065)), head], 0.017, sides=6, squash=0.6)
        g.ellipsoid("trim__CARBON__root", head, (0.068, 0.032, 0.029), u=14, v=8)
        g.box("trim__CHROME__root", head + Vector((0, -0.031, 0)), (0.095, 0.006, 0.036), bevel=0.002)


def pilot():
    y0 = 0.02
    floor = b.deck_z(0, y0) - 0.29
    deck = b.deck_z(0, y0)
    # seat
    lean = Matrix.Rotation(math.radians(17), 4, "X")
    g.box("trim__CARBON__root", (0, y0 - 0.22, floor + 0.23), (0.37, 0.07, 0.44), bevel=0.03, rot=lean)
    for s in (1, -1):
        g.box("trim__CARBON__root", (s * 0.19, y0 - 0.17, floor + 0.19), (0.05, 0.15, 0.30), bevel=0.02, rot=lean)
    g.box("trim__CARBON__root", (0, y0 - 0.02, floor + 0.04), (0.34, 0.34, 0.07), bevel=0.025)

    # torso: superellipse sections from hips to shoulders, reclined
    def section(y, z, rx, ry):
        ring = []
        for k in range(18):
            a = TAU * k / 18
            c, s = math.cos(a), math.sin(a)
            ring.append((rx * math.copysign(abs(c) ** 0.7, c), y + ry * math.copysign(abs(s) ** 0.8, s), z))
        return ring

    g.loft("trim__SUIT__root", [section(y0 - 0.04, floor + 0.07, 0.115, 0.085), section(y0 - 0.08, floor + 0.16, 0.12, 0.09),
                                section(y0 - 0.11, floor + 0.27, 0.16, 0.095), section(y0 - 0.135, floor + 0.36, 0.19, 0.09),
                                section(y0 - 0.14, floor + 0.405, 0.14, 0.07), section(y0 - 0.135, floor + 0.43, 0.06, 0.055)],
           wrap=True, cap0=True, cap1=True, closed=True, angle=60)
    # harness
    for s in (1, -1):
        g.tube("paint__SECONDARY__root", [Vector((s * 0.085, y0 - 0.12, floor + 0.43)), Vector((s * 0.075, y0 - 0.015, floor + 0.33)),
                                          Vector((s * 0.035, y0 + 0.02, floor + 0.17))], 0.019, sides=5, squash=0.4)
        # legs
        g.tube("trim__SUIT__root", [Vector((s * 0.08, y0 - 0.02, floor + 0.11)), Vector((s * 0.115, y0 + 0.27, floor + 0.19)),
                                    Vector((s * 0.11, y0 + 0.5, floor + 0.07))], lambda t: 0.062 - 0.018 * t, sides=10)
        # arms to the wheel
        shoulder = Vector((s * 0.185, y0 - 0.12, floor + 0.36))
        elbow = Vector((s * 0.235, y0 + 0.055, floor + 0.245))
        hand = Vector((s * 0.115, y0 + 0.255, floor + 0.31))
        g.ellipsoid("trim__SUIT__root", shoulder, (0.06, 0.06, 0.055), u=12, v=8)
        g.tube("trim__SUIT__root", [shoulder, elbow], lambda t: 0.052 - 0.012 * t, sides=10)
        g.ellipsoid("trim__SUIT__root", elbow, (0.042, 0.042, 0.042), u=10, v=7)
        g.tube("trim__SUIT__root", [elbow, hand], lambda t: 0.040 - 0.01 * t, sides=10)
        g.ellipsoid("trim__MATTE__root", hand, (0.036, 0.045, 0.036), u=10, v=7)
    # wheel (a yoke), column and dash
    centre = Vector((0, y0 + 0.265, floor + 0.305))
    tilt = Vector((0, -0.34, 0.94))
    pts = []
    for k in range(25):
        a = TAU * k / 24
        pts.append(centre + Vector((0.12 * math.cos(a), 0, 0)) + tilt * (0.075 * max(-0.7, math.sin(a))))
    g.tube("trim__MATTE__root", pts, 0.016, sides=6, cap=False)
    g.tube("trim__GOLD__root", [centre + Vector((-0.11, 0, 0)), centre + Vector((0.11, 0, 0))], 0.012, sides=6)
    g.tube("trim__GUNMETAL__root", [centre, centre + Vector((0, 0.17, -0.07))], 0.022, sides=8)
    face = Matrix.Rotation(math.radians(24), 4, "X")
    g.box("trim__CARBON__root", (0, y0 + 0.47, floor + 0.28), (0.44, 0.10, 0.10), bevel=0.03, rot=face)
    for x, w in ((-0.12, 0.09), (0.0, 0.11), (0.12, 0.09)):
        g.box("emissive__DASH__root", (x, y0 + 0.415, floor + 0.30), (w, 0.012, 0.055), bevel=0.003, rot=face)

    # head: helmet with a mirror visor, chin and a crest stripe
    head = Vector((0, y0 - 0.10, deck + 0.145))
    g.tube("trim__MATTE__root", [Vector((0, y0 - 0.13, floor + 0.41)), head], 0.046, sides=10)
    g.ellipsoid("paint__HELMET__root", head, (0.122, 0.14, 0.128), u=26, v=18)
    g.ellipsoid("paint__HELMET__root", head + Vector((0, 0.055, -0.06)), (0.09, 0.095, 0.055), u=16, v=10)
    rows = []
    for e in g.linspace(-0.22, 0.30, 7):
        row = []
        for az in g.linspace(-1.05, 1.05, 19):
            row.append(tuple(head + Vector((0.126 * math.sin(az) * math.cos(e), 0.145 * math.cos(az) * math.cos(e),
                                            0.132 * math.sin(e)))))
        rows.append(row)
    g.loft("trim__VISOR__root", rows, wrap=False, ref=lambda c: tuple(c - head), angle=60)
    g.tube("paint__ACCENT__root", [head + Vector((0, 0.141 * math.cos(a), 0.130 * math.sin(a)))
                                   for a in g.linspace(0.45, 2.9, 16)], 0.012, sides=5)


# ───────────────────────────── deck intakes ─────────────────────────────

def _depth(t):
    """t: 0 at the mouth (front), 1 at the throat (aft)."""
    return 0.006 + 0.155 * g.smoothstep(0.0, 0.8, t)


def intakes():
    y0, y1 = b.IN_Y0, b.IN_Y1
    for s, part in ((1, "intR"), (-1, "intL")):
        n, m = 18, 8
        ys = g.linspace(y1, y0, n)  # front to back

        def across(y, k=m, grow=0.0):
            xi, xo = b.intake_x(y)
            return g.linspace(xi - grow, xo + grow, k)

        floor = [[(s * x, y, b.deck_z(x, y) - _depth(i / (n - 1))) for x in across(y)] for i, y in enumerate(ys)]
        g.loft("trim__MATTE__root", floor, wrap=False, ref=lambda c: (0, 0, 1))
        for k, want in ((0, 1), (1, -1)):
            wall = []
            for i, y in enumerate(ys):
                x = b.intake_x(y)[k]
                wall.append([(s * x, y, b.deck_z(x, y) + 0.001), (s * x, y, b.deck_z(x, y) - _depth(i / (n - 1)))])
            g.loft("trim__GUNMETAL__root", wall, wrap=False, ref=lambda c, w=want * s: (w, 0, 0))
        back = [[(s * x, y0, b.deck_z(x, y0) + 0.001), (s * x, y0, b.deck_z(x, y0) - _depth(1))] for x in across(y0)]
        g.loft("trim__GUNMETAL__root", back, wrap=False, ref=lambda c: (0, 1, 0))
        # lip around the opening
        def lip(x, y):
            return Vector((s * x, y, b.deck_z(x, y) + 0.003))
        rim = [lip(b.intake_x(y)[0], y) for y in g.linspace(y1, y0, 16)]
        rim += [lip(x, y0) for x in across(y0)[1:-1]]
        rim += [lip(b.intake_x(y)[1], y) for y in g.linspace(y0, y1, 16)]
        rim += [lip(x, y1) for x in across(y1)[::-1][1:-1]]
        g.tube("trim__CARBON__root", rim + [rim[0], rim[1]], 0.010, sides=6, cap=False)
        # throat glow and ramp vanes
        xi, xo = b.intake_x(y0)
        xm = (xi + xo) / 2
        for dz in (0.055, 0.105):
            g.box("emissive__RAMP__root__0.5_3", (s * xm, y0 + 0.016, b.deck_z(xm, y0) - dz), (xo - xi - 0.05, 0.016, 0.022), bevel=0.005)
        for frac in (0.27, 0.5, 0.73):
            vane = []
            for y in g.linspace(-1.68, -2.34, 7):
                a, c = b.intake_x(y)
                x = a + (c - a) * frac
                d = _depth((y1 - y) / (y1 - y0))
                vane.append([(s * x, y, b.deck_z(x, y) - d - 0.005), (s * x, y, b.deck_z(x, y) - d + 0.042)])
            for side in (1, -1):
                g.loft("trim__TITANIUM__root", vane, wrap=False, ref=lambda c, w=side: (w, 0, 0))
        # door: covers the throat at rest, its front edge lifts into a scoop in Overdrive
        top, under = [], []
        for y in g.linspace(y0 - 0.015, -1.80, 10):
            row_t, row_u = [], []
            for x in across(y, 8, 0.014):
                z = b.deck_z(x, y) + 0.028
                row_t.append((s * x, y, z))
                row_u.append((s * x, y, z - 0.016))
            top.append(row_t)
            under.append(row_u)
        g.loft(f"paint__LIVERY__{part}", top, wrap=False, ref=lambda c: (0, 0, 1))
        g.loft(f"trim__CARBON__{part}", under, wrap=False, ref=lambda c: (0, 0, -1))
        edge = top[0] + [r[-1] for r in top[1:]] + top[-1][::-1][1:] + [r[0] for r in top[::-1][1:]]
        lower = under[0] + [r[-1] for r in under[1:]] + under[-1][::-1][1:] + [r[0] for r in under[::-1][1:]]
        mid = Vector((s * sum(b.intake_x(-2.1)) / 2, -2.1, 0))
        g.loft(f"trim__TITANIUM__{part}", [edge, lower], wrap=False, ref=lambda c, mm=mid: (c.x - mm.x, c.y - mm.y, 0), angle=30)
        stripe = []
        for y in g.linspace(-2.34, -1.9, 8):
            x = sum(b.intake_x(y)) / 2
            stripe.append(Vector((s * x, y, b.deck_z(x, y) + 0.031)))
        g.tube(f"emissive__RAMP__{part}__0.4_3", stripe, 0.011, sides=5)


def intake_parts():
    xm = sum(b.intake_x(b.IN_Y0)) / 2
    z = b.deck_z(xm, b.IN_Y0) + 0.016
    return [dict(name=n, pivot=(s * xm, b.IN_Y0, z), axis=(1, 0, 0), angle=math.radians(16), window=(0.0, 0.5), ease="out")
            for n, s in (("intR", 1), ("intL", -1))]


# ───────────────────────────── tail ─────────────────────────────

TAIL_PIVOT = (0.0, -2.62, 0.795)


def tail():
    spine = g.catmull([(0, -2.25, 0.70), (0, -2.75, 0.815), (0, -3.15, 0.875), (0, -3.6, 0.91), (0, -4.01, 0.97)], per=9)
    r = g.pchip([(0, 0.12), (0.22, 0.092), (0.42, 0.05), (0.7, 0.024), (1.0, 0.008)])
    g.tube("paint__LIVERY__tail", spine, r, sides=12, squash=0.8, angle=50)
    glow = [p + Vector((0, 0, r(i / (len(spine) - 1)) * 0.8)) for i, p in enumerate(spine)][12:]
    g.tube("emissive__RAMP__tail__0.7_3", glow, lambda t: 0.012 - 0.006 * t, sides=5)
    # swept blade
    outline = [(-3.02, 0.885), (-3.38, 1.04), (-3.56, 1.085), (-3.50, 0.99), (-3.45, 0.91)]
    for sx in (1, -1):
        pts = [(sx * 0.008, y, z) for y, z in outline]
        g.make("paint__SECONDARY__tail", pts, [tuple(range(len(pts)))], ref=lambda c, w=sx: (w, 0, 0))
    rim = [(0.0, y, z) for y, z in outline]
    for a, c in zip(rim, rim[1:]):
        g.tube("trim__CARBON__tail", [Vector(a), Vector(c)], 0.010, sides=6)
    g.tube("emissive__RAMP__tail__0.6_3", [Vector(rim[0]) + Vector((0, 0, 0.017)), Vector(rim[1]) + Vector((0, 0, 0.017)),
                                             Vector(rim[2]) + Vector((0, 0, 0.017))], 0.009, sides=5)
    g.ellipsoid("emissive__RAMP__tail__1.6_3", (0, -4.01, 0.972), (0.016, 0.028, 0.016), u=8, v=6)


def tail_part():
    return dict(name="tail", pivot=TAIL_PIVOT, axis=(-1, 0, 0), angle=math.radians(9), window=(0.25, 0.85), ease="smooth")


# ───────────────────────────── stern ─────────────────────────────

NZ_X, NZ_Z, NZ_Y = 0.37, 0.14, -3.43
NZ_LEN = 0.40
NZ_SLIDE = 0.17
AFT = (0, -1, 0)


def transom():
    top = [(x, NZ_Y, 0.60 - 0.135 * g.smoothstep(0.46, 0.665, abs(x))) for x in g.linspace(-0.665, 0.665, 23)]
    zc, zk, xc = b.H_ZC(NZ_Y), b.H_ZK(NZ_Y), b.H_XC(NZ_Y)
    outline = top + [(xc, NZ_Y, zc), (xc * 0.66, NZ_Y, zc + (zk - zc) * 0.38 - 0.03), (xc * 0.33, NZ_Y, zc + (zk - zc) * 0.70 - 0.02),
                     (0, NZ_Y, zk), (-xc * 0.33, NZ_Y, zc + (zk - zc) * 0.70 - 0.02), (-xc * 0.66, NZ_Y, zc + (zk - zc) * 0.38 - 0.03),
                     (-xc, NZ_Y, zc)]
    g.make("trim__GUNMETAL__root", outline, [tuple(range(len(outline)))], ref=lambda c: AFT)
    g.tube("trim__TITANIUM__root", [Vector((x, y - 0.004, z)) for x, y, z in outline + [outline[0], outline[1]]], 0.024, sides=6, cap=False)
    # glowing slats between the nozzles
    for x in (-0.045, 0.0, 0.045):
        g.box("emissive__RAMP__root__0.4_3", (x, NZ_Y - 0.016, 0.13), (0.018, 0.016, 0.34 - abs(x) * 2), bevel=0.005)
    # transom platform / diffuser with fences
    g.box("trim__CARBON__root", (0, NZ_Y - 0.12, -0.215), (1.12, 0.28, 0.035), bevel=0.012, taper=(0.93, 1.0))
    for x in (-0.53, -0.18, 0.18, 0.53):
        g.box("trim__GUNMETAL__root", (x * 0.97, NZ_Y - 0.15, -0.255), (0.025, 0.24, 0.085), bevel=0.008, taper=(1.0, 0.6))
    # trim tabs and their rams
    for s in (1, -1):
        g.box("trim__TITANIUM__root", (s * 0.62, NZ_Y - 0.12, -0.12), (0.13, 0.24, 0.022), bevel=0.008)
        g.tube("trim__CHROME__root", [Vector((s * 0.62, NZ_Y + 0.02, 0.07)), Vector((s * 0.62, NZ_Y - 0.14, -0.11))], 0.02, sides=8)
        g.tube("trim__MATTE__root", [Vector((s * 0.62, NZ_Y + 0.03, 0.082)), Vector((s * 0.62, NZ_Y - 0.06, -0.02))], 0.031, sides=8)
        # corner stack louvres and tail lamps
        for k in range(3):
            g.box("trim__MATTE__root", (s * 0.62, NZ_Y - 0.012, 0.29 + 0.048 * k), (0.058, 0.022, 0.022), bevel=0.006)
        g.box("emissive__RAMP__root__1.2_2", (s * 0.545, NZ_Y - 0.016, 0.49), (0.09, 0.022, 0.026), bevel=0.008)


def nozzles():
    for s, noz, pet in ((1, "nozR", "petR"), (-1, "nozL", "petL")):
        c = Vector((s * NZ_X, NZ_Y, NZ_Z))
        # fixed flange with bolts
        g.lathe("trim__CARBON__root", c, [(0.0, 0.318), (0.035, 0.315), (0.055, 0.298), (0.056, 0.268), (0.03, 0.262)], segs=36)
        for k in range(14):
            a = TAU * (k + 0.5) / 14
            p = c + Vector((math.cos(a) * 0.291, -0.054, math.sin(a) * 0.291))
            g.lathe("trim__CHROME__root", p, [(0.0, 0.015), (0.015, 0.013), (0.017, 0.001)], segs=7)
        # sliding barrel
        g.lathe(f"trim__GUNMETAL__{noz}", c, [(-0.12, 0.238), (0.075, 0.245), (0.09, 0.262), (0.12, 0.262), (0.135, 0.24),
                                              (0.215, 0.238), (0.23, 0.258), (0.285, 0.262), (0.30, 0.248)], segs=36)
        g.lathe(f"trim__CHROME__{noz}", c, [(0.15, 0.239), (0.158, 0.253), (0.192, 0.253), (0.20, 0.239)], segs=36)
        g.lathe(f"trim__WARM_STEEL__{noz}", c, [(0.02, 0.15), (0.14, 0.19), (0.30, 0.222), (0.30, 0.252)], segs=36, inward=True)
        # throat: hot disc, fine turbine blades and a centre spike
        g.lathe(f"emissive__HOT__{noz}", c, [(0.028, 0.001), (0.028, 0.155)], segs=28)
        g.lathe(f"trim__GUNMETAL__{noz}", c, [(0.03, 0.075), (0.09, 0.062), (0.17, 0.028), (0.21, 0.001)], segs=20)
        for k in range(15):
            a = TAU * k / 15
            rot = Matrix.Rotation(-a, 4, "Y")
            g.box(f"trim__MATTE__{noz}", c + Vector((math.cos(a) * 0.113, -0.05, math.sin(a) * 0.113)),
                  (0.092, 0.03, 0.008), bevel=0.002, segments=1, rot=rot @ Matrix.Rotation(math.radians(32), 4, "X"))
        g.lathe(f"emissive__RAMP__{noz}__0.5_4", c, [(0.296, 0.222), (0.306, 0.226), (0.306, 0.238), (0.296, 0.242)], segs=36)
        # petals: open outward in Overdrive
        for k in range(12):
            a0 = TAU * k / 12 + 0.045
            a1 = TAU * (k + 1) / 12 - 0.045
            outer, inner = [], []
            for d, r in ((0.265, 0.272), (0.31, 0.267), (0.355, 0.256), (NZ_LEN, 0.244)):
                row_o, row_i = [], []
                taper = max(0.0, (d - 0.31) / (NZ_LEN - 0.31)) * 0.075
                for j in range(4):
                    a = a0 + taper + (a1 - a0 - 2 * taper) * j / 3
                    u = Vector((math.cos(a), 0, math.sin(a)))
                    row_o.append(tuple(c + u * r + Vector((0, -d, 0))))
                    row_i.append(tuple(c + u * (r - 0.015) + Vector((0, -d, 0))))
                outer.append(row_o)
                inner.append(row_i)
            am = (a0 + a1) / 2
            um = Vector((math.cos(am), 0, math.sin(am)))
            g.loft(f"trim__TITANIUM__{pet}", outer, wrap=False, ref=lambda p, u=um: tuple(u))
            g.loft(f"trim__WARM_STEEL__{pet}", inner, wrap=False, ref=lambda p, u=um: tuple(-u))
            g.loft(f"trim__CHROME__{pet}", [outer[-1], inner[-1]], wrap=False, ref=lambda p: AFT)
            for e in (0, -1):
                side = Vector((-math.sin(am), 0, math.cos(am))) * (1 if e else -1)
                g.loft(f"trim__MATTE__{pet}", [[r[e] for r in outer], [r[e] for r in inner]], wrap=False,
                       ref=lambda p, w=side: tuple(w))
        # rams: the cylinder is fixed, the rod travels with the barrel
        ang = math.radians(58 if s > 0 else 122)
        off = Vector((math.cos(ang) * 0.298, 0, math.sin(ang) * 0.298))
        p = c + off
        g.tube("trim__GUNMETAL__root", [p, p + Vector((0, -0.14, 0))], 0.033, sides=10)
        g.tube(f"trim__CHROME__{noz}", [p + Vector((0, 0.07, 0)), p + Vector((0, -0.25, 0))], 0.018, sides=8)
        g.tube(f"trim__TITANIUM__{noz}", [p + Vector((0, -0.25, 0)), c + off * 0.86 + Vector((0, -0.27, 0))], 0.024, sides=8)


def ducktail():
    """A small spoiler lip that finishes the aft deck above the transom, with a light line under it."""
    top, under = [], []
    for x in g.linspace(-0.62, 0.62, 29):
        edge_fall = g.smoothstep(0.44, 0.62, abs(x))
        row = [(x, -3.14, b.ztop(x, -3.14) - 0.004),
               (x, -3.27, b.ztop(x, -3.27) + 0.022 * (1 - edge_fall)),
               (x, -3.40, b.ztop(x, -3.30) + 0.052 * (1 - edge_fall)),
               (x, -3.47, b.ztop(x, -3.30) + 0.068 * (1 - edge_fall) - 0.02 * edge_fall)]
        top.append(row)
        under.append([row[-1], (x, -3.445, row[-1][2] - 0.028), (x, -3.36, row[-1][2] - 0.06), (x, -3.26, b.zmid(x, -3.26))])
    g.loft("paint__SECONDARY__root", top, wrap=False, ref=lambda c: (0, 0, 1))
    g.loft("trim__CARBON__root", under, wrap=False, ref=lambda c: (0, -1, -0.4))
    g.tube("emissive__RAMP__root__0.7_3", [Vector((p[1][0], p[1][1] - 0.004, p[1][2])) for p in under], 0.009, sides=5)
    # heat-exit louvres in the shadow under the lip
    for x in g.linspace(-0.45, 0.45, 8):
        top_z = b.ztop(x, -3.30) + 0.02
        g.box("trim__TITANIUM__root", (x, -3.385, (0.585 + top_z) / 2), (0.018, 0.075, max(0.04, top_z - 0.585)),
              bevel=0.006, rot=Matrix.Rotation(math.radians(14 if x < 0 else -14), 4, "Y"))


def stern_parts():
    out = []
    for s, noz, pet in ((1, "nozR", "petR"), (-1, "nozL", "petL")):
        out.append(dict(name=noz, pivot=(s * NZ_X, NZ_Y, NZ_Z), slide=(0, -NZ_SLIDE, 0), window=(0.12, 0.62), ease="smooth"))
        out.append(dict(name=pet, parent=noz, pivot=(s * NZ_X, NZ_Y - 0.28, NZ_Z), scale=(1.14, 1.0, 1.14),
                        window=(0.45, 0.95), ease="out"))
    return out


def nozzle_anchors():
    return [dict(pos=(s * NZ_X, NZ_Y - NZ_LEN + 0.03, NZ_Z), part=n, radius=0.235, length=3.4)
            for s, n in ((1, "nozR"), (-1, "nozL"))]


def build():
    cockpit()
    pilot()
    intakes()
    tail()
    transom()
    nozzles()
    ducktail()
