"""
Geometry helpers for the MANTA (see manta.py). Everything is in the Blender frame: bow +Y, starboard +X, up +Z, metres.
"""
import bisect
import math
import re

import bmesh
import bpy
from mathutils import Matrix, Vector

TAU = math.pi * 2


# ───────────────────────────── curves ─────────────────────────────

def pchip(knots):
    """Monotone cubic through (t, v) knots."""
    xs = [k[0] for k in knots]
    ys = [k[1] for k in knots]
    n = len(xs)
    h = [xs[i + 1] - xs[i] for i in range(n - 1)]
    d = [(ys[i + 1] - ys[i]) / h[i] for i in range(n - 1)]
    m = [0.0] * n
    m[0], m[-1] = d[0], d[-1]
    for i in range(1, n - 1):
        if d[i - 1] * d[i] > 0:
            w1 = 2 * h[i] + h[i - 1]
            w2 = h[i] + 2 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])

    def f(x):
        if x <= xs[0]:
            return ys[0] + m[0] * (x - xs[0]) * 0.0
        if x >= xs[-1]:
            return ys[-1]
        i = bisect.bisect_right(xs, x) - 1
        t = (x - xs[i]) / h[i]
        t2, t3 = t * t, t * t * t
        return ((2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i]
                + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1])
    return f


def fair(knots, sigma=0.09, samples=900):
    """A faired line: the monotone cubic, softened with a gaussian so highlights run without kinks. Ends are kept."""
    knots = sorted(knots)
    f = pchip(knots)
    a, b = knots[0][0], knots[-1][0]
    step = (b - a) / samples
    raw = [f(a + i * step) for i in range(samples + 1)]
    r = max(1, int(sigma * 2.5 / step))
    w = [math.exp(-0.5 * (k * step / sigma) ** 2) for k in range(-r, r + 1)]
    total = sum(w)
    out = []
    for i in range(samples + 1):
        s = 0.0
        for k in range(-r, r + 1):
            j = i + k
            if j < 0:
                v = 2 * raw[0] - raw[min(samples, -j)]
            elif j > samples:
                v = 2 * raw[samples] - raw[max(0, 2 * samples - j)]
            else:
                v = raw[j]
            s += v * w[k + r]
        out.append(s / total)

    def g(x):
        if x <= a:
            return out[0]
        if x >= b:
            return out[-1]
        u = (x - a) / step
        i = min(samples - 1, int(u))
        return out[i] + (out[i + 1] - out[i]) * (u - i)
    return g


def catmull(points, per=10):
    """Centripetal-free Catmull-Rom through 3D points."""
    p = [Vector(q) for q in points]
    p = [p[0] * 2 - p[1]] + p + [p[-1] * 2 - p[-2]]
    out = []
    for i in range(1, len(p) - 2):
        for k in range(per):
            t = k / per
            p0, p1, p2, p3 = p[i - 1], p[i], p[i + 1], p[i + 2]
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t
                              + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t))
    out.append(p[-2])
    return out


def linspace(a, b, n):
    return [a + (b - a) * i / (n - 1) for i in range(n)]


def smoothstep(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


# ───────────────────────────── mesh objects ─────────────────────────────

def link(obj):
    bpy.context.scene.collection.objects.link(obj)
    return obj


def shade(mesh, angle=38.0):
    for p in mesh.polygons:
        p.use_smooth = True
    mesh.set_sharp_from_angle(angle=math.radians(angle))


def from_bm(name, bm, angle=38.0):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    shade(mesh, angle)
    return link(bpy.data.objects.new(name, mesh))


def make(name, verts, faces, angle=38.0, closed=False, ref=None, weld=0.0004):
    """
    Mesh object from points and faces. closed: orient all faces outward. ref(centre) -> direction: orient each face
    to agree with that direction (for open sheets).
    """
    bm = bmesh.new()
    vs = [bm.verts.new(v) for v in verts]
    for f in faces:
        try:
            bm.faces.new([vs[i] for i in f])
        except ValueError:
            pass
    if weld:
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=weld)
    bmesh.ops.dissolve_degenerate(bm, dist=1e-5, edges=bm.edges)
    bm.normal_update()
    if closed:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if ref is not None:
        flip = []
        for f in bm.faces:
            if f.normal.dot(Vector(ref(f.calc_center_median()))) < 0:
                flip.append(f)
        if flip:
            bmesh.ops.reverse_faces(bm, faces=flip)
    return from_bm(name, bm, angle)


def loft(name, rings, wrap=True, cap0=False, cap1=False, angle=38.0, closed=False, ref=None):
    """Skin consecutive rings (equal point counts)."""
    n = len(rings[0])
    verts = [p for r in rings for p in r]
    faces = []
    m = n if wrap else n - 1
    for i in range(len(rings) - 1):
        for j in range(m):
            a = i * n + j
            b = i * n + (j + 1) % n
            c = (i + 1) * n + (j + 1) % n
            d = (i + 1) * n + j
            faces.append((a, b, c, d))
    if cap0:
        faces.append(tuple(range(n))[::-1])
    if cap1:
        faces.append(tuple((len(rings) - 1) * n + j for j in range(n)))
    return make(name, verts, faces, angle=angle, closed=closed, ref=ref)


def tube(name, path, radius, sides=6, cap=True, squash=1.0, angle=60.0):
    """Round (or squashed, vertical factor `squash`) tube along a path; radius may be a function of 0..1."""
    pts = [Vector(p) for p in path]
    n = len(pts)
    rings = []
    up = Vector((0, 0, 1))
    for i, p in enumerate(pts):
        t = (pts[min(n - 1, i + 1)] - pts[max(0, i - 1)]).normalized()
        side = t.cross(up)
        if side.length < 1e-4:
            side = t.cross(Vector((0, 1, 0)))
        side.normalize()
        v = side.cross(t).normalized()
        r = radius(i / (n - 1)) if callable(radius) else radius
        rings.append([p + side * (math.cos(TAU * k / sides) * r) + v * (math.sin(TAU * k / sides) * r * squash)
                      for k in range(sides)])
    return loft(name, rings, wrap=True, cap0=cap, cap1=cap, angle=angle, closed=True)


def lathe(name, centre, profile, segs=32, axis=(0, -1, 0), inward=False, angle=34.0, a0=0.0, a1=TAU):
    """
    Revolve (distance along axis, radius) pairs about `axis` through `centre`. Faces point away from the axis
    (inward=True: toward it). The profile runs from the root outward along the axis.
    """
    c = Vector(centre)
    ax = Vector(axis).normalized()
    u = ax.orthogonal().normalized()
    w = ax.cross(u)
    full = abs((a1 - a0) - TAU) < 1e-6
    n = segs if full else segs + 1
    rings = []
    for d, r in profile:
        rings.append([c + ax * d + (u * math.cos(a0 + (a1 - a0) * k / segs) + w * math.sin(a0 + (a1 - a0) * k / segs)) * r
                      for k in range(n)])
    verts = [p for ring in rings for p in ring]
    faces = []
    for i in range(len(profile) - 1):
        for j in range(segs if full else segs):
            a = i * n + j
            b = i * n + (j + 1) % n
            cc = (i + 1) * n + (j + 1) % n
            d = (i + 1) * n + j
            faces.append((a, b, cc, d))
    ob = make(name, verts, faces, angle=angle, weld=0.0001)
    # orient from the profile: normal of segment (d0,r0)->(d1,r1), rotated outward = (dr along -axis, dd radial)
    me = ob.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.normal_update()
    segsn = []
    for i in range(len(profile) - 1):
        (d0, r0), (d1, r1) = profile[i], profile[i + 1]
        segsn.append(((d0 + d1) / 2, (r0 + r1) / 2, -(r1 - r0), (d1 - d0)))
    flip = []
    for f in bm.faces:
        m = f.calc_center_median() - c
        d = m.dot(ax)
        radial = m - ax * d
        r = radial.length
        best = min(segsn, key=lambda s: (s[0] - d) ** 2 + (s[1] - r) ** 2)
        want = ax * best[2] + (radial.normalized() if r > 1e-6 else Vector((0, 0, 0))) * best[3]
        if inward:
            want = -want
        if f.normal.dot(want) < 0:
            flip.append(f)
    if flip:
        bmesh.ops.reverse_faces(bm, faces=flip)
    bm.to_mesh(me)
    bm.free()
    shade(me, angle)
    return ob


def box(name, centre, size, bevel=0.015, rot=None, segments=2, angle=50.0, taper=None):
    """Bevelled box. taper = (sx, sz) scales the -Y (aft) end."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= size[0]
        v.co.y *= size[1]
        v.co.z *= size[2]
        if taper and v.co.y < 0:
            v.co.x *= taper[0]
            v.co.z *= taper[1]
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=min(bevel, min(size) * 0.45), segments=segments,
                        affect="EDGES", profile=0.5, clamp_overlap=True)
    bm.normal_update()
    mat = Matrix.Translation(Vector(centre))
    if rot is not None:
        mat = mat @ rot
    bmesh.ops.transform(bm, matrix=mat, verts=bm.verts)
    return from_bm(name, bm, angle)


def ellipsoid(name, centre, radii, u=20, v=12, rot=None, angle=70.0):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=u, v_segments=v, radius=1.0)
    mat = Matrix.Translation(Vector(centre))
    if rot is not None:
        mat = mat @ rot
    mat = mat @ Matrix.Diagonal((radii[0], radii[1], radii[2], 1.0))
    bmesh.ops.transform(bm, matrix=mat, verts=bm.verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return from_bm(name, bm, angle)


def mirror_x(obj, name):
    """Port copy of a starboard object (faces re-wound so normals stay outward)."""
    me = obj.data.copy()
    me.name = name
    bm = bmesh.new()
    bm.from_mesh(me)
    for v in bm.verts:
        v.co.x = -v.co.x
    bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    return link(bpy.data.objects.new(name, me))


def both(name_fmt, fn, parts=("root", "root")):
    """fn(name) builds the starboard piece; mirrored to port. name_fmt has {p} for the rig part."""
    r = fn(name_fmt.format(p=parts[0]))
    made = r if isinstance(r, list) else [r]
    for ob in made:
        base = re.sub(r"\.\d{3}$", "", ob.name)
        mirror_x(ob, base.replace(f"__{parts[0]}", f"__{parts[1]}", 1))
