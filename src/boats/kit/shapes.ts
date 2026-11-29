/**
 * Shape generators (all build-time, all in the hull REST frame: bow -Z, +X starboard, +Y up).
 * Every function returns an indexed BufferGeometry with position / normal / uv, outward-facing.
 */
import * as THREE from 'three/webgpu';
import { gridToGeometry, makeGeometry, xf, type Xf } from './grid';
import { clamp01, fnOf, type Knots, type V3 } from './spline';

// ───────────────────────────── fuselage: superelliptic section loft along Z ─────────────────────────────

export interface SectionStation {
  /** Position along the loft axis (Z). */
  z: number;
  cx?: number;
  cy?: number;
  /** Half-width. */
  rx: number;
  /** Half-height above / below the centre (defaults: rt = rb = rx). */
  rt?: number;
  rb?: number;
  /** Superellipse exponent: 2 = ellipse, 3..4 = rounded box, 1 = diamond. */
  n?: number;
  /** Section roll about the loft axis (radians). */
  roll?: number;
}

export interface FuselageOpts {
  stations: ReadonlyArray<SectionStation>;
  /** Ring samples around the section (default 16). */
  around?: number;
  /** Extra stations between given ones (PCHIP smoothed). Default 0. */
  subdivide?: number;
  capStart?: boolean;
  capEnd?: boolean;
  flip?: boolean;
  uvScale?: readonly [number, number];
}

/** A smooth body of superelliptic sections: cowlings, pods, nacelles, canopies, sponsons, needles. */
export function fuselage(o: FuselageOpts): THREE.BufferGeometry {
  const st = o.stations;
  const around = o.around ?? 16;
  const sub = Math.max(0, Math.floor(o.subdivide ?? 0));
  const fz = fnOf(st.map((s, i) => [i, s.z] as const));
  const fcx = fnOf(st.map((s, i) => [i, s.cx ?? 0] as const));
  const fcy = fnOf(st.map((s, i) => [i, s.cy ?? 0] as const));
  const frx = fnOf(st.map((s, i) => [i, s.rx] as const));
  const frt = fnOf(st.map((s, i) => [i, s.rt ?? s.rx] as const));
  const frb = fnOf(st.map((s, i) => [i, s.rb ?? s.rt ?? s.rx] as const));
  const fn = fnOf(st.map((s, i) => [i, s.n ?? 2] as const));
  const froll = fnOf(st.map((s, i) => [i, s.roll ?? 0] as const));
  const rows: number[] = [];
  for (let i = 0; i < st.length - 1; i++) for (let s = 0; s < 1 + sub; s++) rows.push(i + s / (1 + sub));
  rows.push(st.length - 1);
  const M = rows.length;
  const P = new Float32Array(M * around * 3);
  for (let i = 0; i < M; i++) {
    const t = rows[i];
    const z = fz(t), cx = fcx(t), cy = fcy(t), rx = frx(t), rt = frt(t), rb = frb(t), n = Math.max(0.6, fn(t));
    const roll = froll(t);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    for (let j = 0; j < around; j++) {
      const th = Math.PI / 2 - (2 * Math.PI * j) / around;
      const c = Math.cos(th), s = Math.sin(th);
      const ex = 2 / n;
      let x = rx * Math.sign(c) * Math.pow(Math.abs(c), ex);
      let y = (s >= 0 ? rt : rb) * Math.sign(s) * Math.pow(Math.abs(s), ex);
      const xr = x * cr - y * sr;
      const yr = x * sr + y * cr;
      x = xr; y = yr;
      const o3 = (i * around + j) * 3;
      P[o3] = cx + x; P[o3 + 1] = cy + y; P[o3 + 2] = z;
    }
  }
  return gridToGeometry(P, M, around, {
    closedCols: true, capStart: o.capStart, capEnd: o.capEnd, flip: o.flip, uvScale: o.uvScale,
  });
}

// ───────────────────────────── lathe (solid of revolution about Z) ─────────────────────────────

export interface LatheOpts {
  /** [z, radius, crease?] from start to end. */
  profile: ReadonlyArray<readonly [number, number, boolean?]>;
  segs?: number;
  center?: V3;
  /** Close the first / last ring with a flat disc. */
  capStart?: boolean;
  capEnd?: boolean;
  flip?: boolean;
  /** Elliptical squash: scale the section in x / y. */
  sx?: number;
  sy?: number;
}

export function lathe(o: LatheOpts): THREE.BufferGeometry {
  const N = o.segs ?? 16;
  const [cx, cy, cz] = o.center ?? [0, 0, 0];
  const sx = o.sx ?? 1;
  const sy = o.sy ?? 1;
  // A crease point is emitted twice (end of one smooth run, start of the next) so the surface stays closed with a hard edge.
  const rows: [number, number][] = [];
  const breakRow: boolean[] = [];
  const last = o.profile.length - 1;
  o.profile.forEach(([z, r, crease], i) => {
    rows.push([z, r]);
    breakRow.push(false);
    if (crease && i > 0 && i < last) { rows.push([z, r]); breakRow.push(true); }
  });
  const M = rows.length;
  const P = new Float32Array(M * N * 3);
  for (let i = 0; i < M; i++) {
    const [z, r] = rows[i];
    for (let j = 0; j < N; j++) {
      const th = Math.PI / 2 - (2 * Math.PI * j) / N;
      const o3 = (i * N + j) * 3;
      P[o3] = cx + Math.cos(th) * r * sx;
      P[o3 + 1] = cy + Math.sin(th) * r * sy;
      P[o3 + 2] = cz + z;
    }
  }
  return gridToGeometry(P, M, N, { closedCols: true, breakRow, capStart: o.capStart, capEnd: o.capEnd, flip: o.flip });
}

// ───────────────────────────── tube along a path ─────────────────────────────

export interface TubeOpts {
  path: ReadonlyArray<V3>;
  radius: number | Knots; // Knots over t in [0,1] along the path
  /** Optional second radius (elliptic tube); defaults to `radius`. */
  radiusB?: number | Knots;
  radial?: number;
  /** Samples along the path per path segment. */
  along?: number;
  /** Direction hint for the initial frame (default world up, or X when the start tangent is vertical). */
  up?: V3;
  capStart?: boolean;
  capEnd?: boolean;
}

export function tube(o: TubeOpts): THREE.BufferGeometry {
  const pts = o.path.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  const alongPer = o.along ?? 6;
  const M = Math.max(2, (pts.length - 1) * alongPer + 1);
  const N = o.radial ?? 10;
  const fr = fnOf(typeof o.radius === 'number' ? o.radius : o.radius);
  const frb = fnOf(o.radiusB ?? o.radius);
  const P = new Float32Array(M * N * 3);
  const T = new THREE.Vector3();
  const Nn = new THREE.Vector3();
  const B = new THREE.Vector3();
  const C = new THREE.Vector3();
  const prevT = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const upHint = new THREE.Vector3(...(o.up ?? [0, 1, 0]));
  for (let i = 0; i < M; i++) {
    const t = i / (M - 1);
    curve.getPointAt(t, C);
    curve.getTangentAt(t, T).normalize();
    if (i === 0) {
      Nn.copy(upHint).addScaledVector(T, -upHint.dot(T));
      if (Nn.lengthSq() < 1e-6) Nn.set(1, 0, 0).addScaledVector(T, -T.x);
      Nn.normalize();
    } else {
      axis.crossVectors(prevT, T);
      const l = axis.length();
      if (l > 1e-8) {
        axis.divideScalar(l);
        q.setFromAxisAngle(axis, Math.asin(Math.min(1, l)));
        Nn.applyQuaternion(q);
      }
    }
    prevT.copy(T);
    B.crossVectors(T, Nn).normalize();
    const ra = fr(t);
    const rb = frb(t);
    for (let j = 0; j < N; j++) {
      const th = -(2 * Math.PI * j) / N;
      const c = Math.cos(th) * ra;
      const s = Math.sin(th) * rb;
      const o3 = (i * N + j) * 3;
      P[o3] = C.x + Nn.x * c + B.x * s;
      P[o3 + 1] = C.y + Nn.y * c + B.y * s;
      P[o3 + 2] = C.z + Nn.z * c + B.z * s;
    }
  }
  return gridToGeometry(P, M, N, { closedCols: true, capStart: o.capStart, capEnd: o.capEnd });
}

// ───────────────────────────── wing / fin / blade (airfoil loft along +X) ─────────────────────────────

export interface WingOpts {
  /** Root-to-tip length along +X (mirror for the other side). */
  span: number;
  rootChord: number;
  tipChord: number;
  /** Tip leading edge shifted AFT (+Z) by this much relative to the root (negative = swept forward). */
  sweep?: number;
  /** Tip raised by this much in Y. */
  dihedral?: number;
  /** Thickness / chord ratio at root and tip (default 0.09 / 0.06). */
  thickness?: number;
  tipThickness?: number;
  /** Camber as a fraction of chord (default 0). */
  camber?: number;
  /** Total tip twist about the leading edge (radians, +ve = tip leading edge up). */
  twist?: number;
  /** Anhedral/curvature: extra dihedral that grows with span^2 (gull wings). */
  curve?: number;
  /** Round the tip (thickness -> 0 over the last stretch). Default true. */
  roundTip?: boolean;
  /** Spanwise stations / airfoil half samples. */
  stations?: number;
  half?: number;
  /** Place the leading edge root at this z (default 0). */
  z0?: number;
  /** Flat thick plate with rounded edges rather than NACA lens (fins, panels). */
  flat?: boolean;
  /** Close the root end with a flat cap (default true) so a wing never shows a hole where it meets a hinge. */
  capRoot?: boolean;
}

export function wing(o: WingOpts): THREE.BufferGeometry {
  const M = o.stations ?? 8;
  const half = o.half ?? 7;
  const N = half * 2;
  const sweep = o.sweep ?? 0;
  const dih = o.dihedral ?? 0;
  const th0 = o.thickness ?? 0.09;
  const th1 = o.tipThickness ?? th0 * 0.7;
  const camber = o.camber ?? 0;
  const twist = o.twist ?? 0;
  const curve = o.curve ?? 0;
  const z0 = o.z0 ?? 0;
  const roundTip = o.roundTip ?? true;
  const P = new Float32Array(M * N * 3);
  const breakCol: boolean[] = new Array<boolean>(N).fill(false);
  breakCol[0] = true; // sharp trailing edge
  for (let i = 0; i < M; i++) {
    const s = i / (M - 1);
    const chord = o.rootChord + (o.tipChord - o.rootChord) * s;
    const le = z0 + sweep * s;
    const x = o.span * s;
    const y0 = dih * s + curve * s * s;
    let thick = (th0 + (th1 - th0) * s) * chord;
    if (roundTip) thick *= Math.sqrt(Math.max(0, 1 - Math.pow(s, 8)));
    const tw = twist * s;
    const ct = Math.cos(tw), st = Math.sin(tw);
    for (let j = 0; j < N; j++) {
      const phi = (Math.PI * j) / half; // 0..2pi: TE -> top -> LE -> bottom
      const c = (1 + Math.cos(phi)) / 2; // chord fraction 0 = LE
      const top = phi <= Math.PI;
      let yt: number;
      if (o.flat) {
        yt = 0.5 * thick * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(2 * c - 1), 6)), 0.5);
      } else {
        // NACA 4-digit half-thickness distribution, thickness ratio folded into `thick` (= ratio * chord)
        yt = 5 * thick * (0.2969 * Math.sqrt(c) - 0.126 * c - 0.3516 * c * c + 0.2843 * c * c * c - 0.1036 * c * c * c * c);
      }
      const yc = camber * chord * 4 * c * (1 - c);
      const yy = yc + (top ? yt : -yt);
      const zz = c * chord;
      // twist about the leading edge (z = le)
      const lz = zz * ct - yy * st;
      const ly = zz * st + yy * ct;
      const o3 = (i * N + j) * 3;
      P[o3] = x;
      P[o3 + 1] = y0 + ly;
      P[o3 + 2] = le + lz;
    }
  }
  return gridToGeometry(P, M, N, { closedCols: true, breakCol, capStart: o.capRoot ?? true, capEnd: !roundTip });
}

// ───────────────────────────── plates (extruded rounded outlines) ─────────────────────────────

export interface PlateOpts {
  /** Outline in the XZ plane (x right, z aft), counter-clockwise when seen from +Y is NOT required. */
  outline: ReadonlyArray<readonly [number, number]>;
  thickness: number;
  bevel?: number;
  /** Bevel segments (1 = chamfer). */
  bevelSegs?: number;
  curveSegs?: number;
}

/** A flat panel with bevelled edges lying in the XZ plane (normal +Y), centred on y = 0. */
export function plate(o: PlateOpts): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  o.outline.forEach(([x, z], i) => (i === 0 ? shape.moveTo(x, -z) : shape.lineTo(x, -z)));
  const bevel = Math.min(o.bevel ?? o.thickness * 0.3, o.thickness * 0.5);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, o.thickness - 2 * bevel),
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: o.bevelSegs ?? 2,
    curveSegments: o.curveSegs ?? 6,
  });
  // ExtrudeGeometry lies in XY with extrusion along +Z: rotate so the extrusion axis becomes Y.
  g.translate(0, 0, -(o.thickness - 2 * bevel) / 2);
  g.rotateX(-Math.PI / 2); // (x, y, z) -> (x, z, -y): shape y(-z) -> z, extrusion z -> y
  g.deleteAttribute('uv');
  const out = makeFromBuffer(g);
  g.dispose();
  return out;
}

function makeFromBuffer(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  for (let i = 0; i < p.count; i++) {
    pos.push(p.getX(i), p.getY(i), p.getZ(i));
    nor.push(n.getX(i), n.getY(i), n.getZ(i));
    uv.push(p.getX(i) * 0.5, p.getZ(i) * 0.5);
  }
  const idx: number[] = [];
  const ix = g.getIndex();
  if (ix) for (let i = 0; i < ix.count; i++) idx.push(ix.getX(i));
  else for (let i = 0; i < p.count; i++) idx.push(i);
  return makeGeometry(pos, nor, uv, idx);
}

// ───────────────────────────── primitives ─────────────────────────────

export function ellipsoid(rx: number, ry: number, rz: number, segs = 14, t: Xf = {}): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, segs, Math.max(4, Math.round(segs * 0.7)));
  const out = makeFromBuffer(g);
  g.dispose();
  xf(out, { scale: [rx, ry, rz] });
  return xf(out, t);
}

/** Cylinder / cone frustum along Z from z=0 to z=length. */
export function cylinderZ(r0: number, r1: number, length: number, segs = 12, caps = true, t: Xf = {}): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r1, r0, length, segs, 1, !caps);
  const out = makeFromBuffer(g);
  g.dispose();
  xf(out, { rot: [Math.PI / 2, 0, 0], pos: [0, 0, length / 2] });
  return xf(out, t);
}

/** Torus lying in the XY plane (ring around the Z axis), centred at the origin. */
export function torusZ(radius: number, tube: number, radial = 8, tubular = 20, t: Xf = {}): THREE.BufferGeometry {
  const g = new THREE.TorusGeometry(radius, tube, radial, tubular);
  const out = makeFromBuffer(g);
  g.dispose();
  return xf(out, t);
}

/** Capsule along Z, centred at the origin, total length `length`. */
export function capsuleZ(radius: number, length: number, segs = 10, t: Xf = {}): THREE.BufferGeometry {
  const g = new THREE.CapsuleGeometry(radius, Math.max(0.0001, length - 2 * radius), 4, segs);
  const out = makeFromBuffer(g);
  g.dispose();
  xf(out, { rot: [Math.PI / 2, 0, 0] });
  return xf(out, t);
}

/** A rounded slab centred at the origin (a 'pillow': never a sharp-edged box). Size = full extents. */
export function pillow(sx: number, sy: number, sz: number, round = 0.5, segs = 4, t: Xf = {}): THREE.BufferGeometry {
  const exponent = 2 + (1 - clamp01(round)) * 4; // round 1 -> ellipsoid, round 0 -> soft box
  return superEllipsoid(sx / 2, sy / 2, sz / 2, exponent, segs * 4, t);
}

/** Superellipsoid: exponent 2 = ellipsoid, 4+ = soft box. */
export function superEllipsoid(rx: number, ry: number, rz: number, exponent = 3, segs = 16, t: Xf = {}): THREE.BufferGeometry {
  const rings = Math.max(6, Math.round(segs * 0.75));
  const N = segs;
  const P = new Float32Array((rings + 1) * N * 3);
  const e = 2 / exponent;
  const sp = (v: number): number => Math.sign(v) * Math.pow(Math.abs(v), e);
  for (let i = 0; i <= rings; i++) {
    const ph = -Math.PI / 2 + (Math.PI * i) / rings; // latitude about Z axis
    const cz = sp(Math.sin(ph));
    const cr = sp(Math.cos(ph));
    for (let j = 0; j < N; j++) {
      const th = Math.PI / 2 - (2 * Math.PI * j) / N;
      const o3 = (i * N + j) * 3;
      P[o3] = rx * cr * sp(Math.cos(th));
      P[o3 + 1] = ry * cr * sp(Math.sin(th));
      P[o3 + 2] = rz * cz;
    }
  }
  return xf(gridToGeometry(P, rings + 1, N, { closedCols: true }), t);
}

/** Ring / annulus of rectangular-ish section around Z (bezels, rims, collars). */
export function ring(rOuter: number, rInner: number, depth: number, segs = 24, t: Xf = {}): THREE.BufferGeometry {
  const mid = (rOuter + rInner) / 2;
  const w = (rOuter - rInner) / 2;
  const g = torusZ(mid, w, 6, segs);
  xf(g, { scale: [1, 1, Math.max(0.05, depth / (2 * w))] });
  return xf(g, t);
}
