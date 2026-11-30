/**
 * Ancient harbor jib cranes: timber lattice masts and jibs with bronze fittings, a human treadwheel, winch drum,
 * counter-jib with stone counterweights, rope rigging, sheaves and hook blocks. One builder serves the giant barge crane
 * on the Bronze Colossus attic (cable winches, the barge hangs from its tip) and the smaller quay cranes.
 *
 * Local frame of a crane: origin at the base centre, +Y up, the jib points toward +Z.
 */
import * as THREE from 'three/webgpu';
import { xf } from '../kit/GeoBuilder';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { LFrame, spokedWheel, strut, TAU } from './harborGeo';

export interface CraneBuilders {
  timber: GeoBuilder;
  bronze: GeoBuilder;
  rust: GeoBuilder;
  lime: GeoBuilder;
  rope: GeoBuilder;
}

export interface CraneOpts {
  /** Base half width, mast height, half width at the top. */
  b0: number; mastH: number; b1: number;
  jibLen: number; jibDrop: number; counterLen: number;
  wheelR: number;
  /** Treadwheel centre in crane-local coordinates and axis ('z' faces the jib direction, 'x' is side on). */
  wheel: [number, number, number, 'x' | 'z'] | null;
  /** Member thickness multiplier. */
  t?: number;
  /** Lower the detail (tri budget) for far / small cranes: 1 = full. */
  detail?: number;
  seed?: number;
  /** Hang a bare hook + short rope from the tip (quay cranes hold cargo). */
  hook?: boolean;
}

export interface CraneInfo {
  /** Crane-local position of the jib tip (the hoist sheave) and the mast top. */
  tip: THREE.Vector3;
  mastTop: THREE.Vector3;
  counterEnd: THREE.Vector3;
}

const _m = new THREE.Matrix4();

/** Triangular lattice truss along local +Z of `base` from z = 0 to len; chord spacing w (half) and depth d. */
function jibTruss(
  b: CraneBuilders, base: THREE.Matrix4, len: number, w0: number, w1: number, d0: number, d1: number, bays: number, t: number,
  full: boolean,
): void {
  const at = (u: number): { w: number; d: number; z: number } => ({ w: w0 + (w1 - w0) * u, d: d0 + (d1 - d0) * u, z: u * len });
  for (let i = 0; i < bays; i++) {
    const a = at(i / bays);
    const c = at((i + 1) / bays);
    // top chord (single, centred) and two lower chords
    strut(b.timber, base, 0, 0, a.z, 0, 0, c.z, t * 1.25);
    strut(b.timber, base, -a.w, -a.d, a.z, -c.w, -c.d, c.z, t);
    strut(b.timber, base, a.w, -a.d, a.z, c.w, -c.d, c.z, t);
    // web: diagonals from the top chord to the lower chords, alternating, plus a lower cross batten
    const sgn = i % 2 === 0 ? 1 : -1;
    strut(b.timber, base, 0, 0, a.z, sgn * c.w, -c.d, c.z, t * 0.7);
    if (full) strut(b.timber, base, 0, 0, c.z, sgn * a.w, -a.d, a.z, t * 0.6);
    strut(b.timber, base, -c.w, -c.d, c.z, c.w, -c.d, c.z, t * 0.7);
    // iron strap at the joint
    if (full) b.rust.box(_m.copy(base).multiply(xf(0, 0, c.z, t * 1.9, t * 1.9, t * 1.4, 0, 0, 0, new THREE.Matrix4())));
  }
}

export function ancientCrane(b: CraneBuilders, F: LFrame, o: CraneOpts): CraneInfo {
  const t = (o.t ?? 0.5) * 1.0;
  const det = o.detail ?? 1;
  const B = F.base;
  const bays = Math.max(3, Math.round(o.mastH / (det > 0.7 ? 5.2 : 7.0)));
  const y0 = 0.9;
  const y1 = o.mastH;
  const half = (y: number): number => o.b0 + (o.b1 - o.b0) * ((y - y0) / (y1 - y0));
  const corners: Array<[number, number]> = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

  // stone foundation drum with bronze turntable ring
  b.lime.box(F.m(0, 0.45, 0, o.b0 * 2.9, 0.9, o.b0 * 2.9));
  b.lime.box(F.m(0, 1.0, 0, o.b0 * 2.5, 0.3, o.b0 * 2.5));
  b.bronze.cyl(F.m(0, 1.0, 0), o.b0 * 1.5, o.b0 * 1.45, 0.34, 14, 'none');

  // mast: four battered posts, ring beams every bay with X braces on every face
  for (let k = 0; k < 4; k++) {
    const [cx, cz] = corners[k]!;
    strut(b.timber, B, cx * half(y0), y0, cz * half(y0), cx * half(y1), y1, cz * half(y1), t * 2.0);
  }
  for (let i = 0; i < bays; i++) {
    const ya = y0 + ((y1 - y0) * i) / bays;
    const yb = y0 + ((y1 - y0) * (i + 1)) / bays;
    const ha = half(ya);
    const hb = half(yb);
    for (let f = 0; f < 4; f++) {
      const [x0, z0] = corners[f]!;
      const [x1, z1] = corners[(f + 1) % 4]!;
      strut(b.timber, B, x0 * hb, yb, z0 * hb, x1 * hb, yb, z1 * hb, t * 1.2);
      if ((i + f) % 2) strut(b.timber, B, x0 * ha, ya, z0 * ha, x1 * hb, yb, z1 * hb, t * 0.8);
      else strut(b.timber, B, x1 * ha, ya, z1 * ha, x0 * hb, yb, z0 * hb, t * 0.8);
      if (det > 0.7) b.rust.box(F.m(x0 * hb, yb, z0 * hb, t * 3.0, t * 2.2, t * 3.0));
    }
    // bronze collar bands on the posts at alternate ring beams
    if (i % 2 === 0) for (const [cx, cz] of corners) b.bronze.box(F.m(cx * hb, yb, cz * hb, t * 3.4, t * 1.6, t * 3.4));
  }
  // working platform with railings, and the bronze mast cap
  const ph = o.b1 * 1.5;
  b.timber.box(F.m(0, y1 + 0.15, 0, ph * 2, 0.3, ph * 2));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.timber.box(F.m(sx * ph, y1 + 0.85, sz * ph, t * 1.2, 1.3, t * 1.2));
  strut(b.timber, B, -ph, y1 + 1.4, -ph, ph, y1 + 1.4, -ph, t * 0.8);
  strut(b.timber, B, -ph, y1 + 1.4, ph, ph, y1 + 1.4, ph, t * 0.8);
  strut(b.timber, B, -ph, y1 + 1.4, -ph, -ph, y1 + 1.4, ph, t * 0.8);
  strut(b.timber, B, ph, y1 + 1.4, -ph, ph, y1 + 1.4, ph, t * 0.8);
  b.bronze.cyl(F.m(0, y1 + 0.3, 0), o.b1 * 0.9, o.b1 * 0.55, o.b1 * 1.2, 8, 'both');
  b.bronze.sphere(F.m(0, y1 + o.b1 * 1.5, 0, o.b1 * 0.45), 8, 5);

  // pivot, jib (triangular truss sloping down), counter-jib with stone counterweights
  const pivotY = y1 + o.b1 * 0.5 + 0.3;
  const alpha = Math.atan2(o.jibDrop, o.jibLen);
  const jl = Math.hypot(o.jibLen, o.jibDrop);
  const jibBase = new THREE.Matrix4().multiplyMatrices(B, xf(0, pivotY, 0, 1, 1, 1, 0, alpha, 0, new THREE.Matrix4()));
  jibTruss(b, jibBase, jl, o.b1 * 0.85, o.b1 * 0.32, o.b1 * 0.8, o.b1 * 0.25, Math.max(4, Math.round(jl / (det > 0.7 ? 3.0 : 4.2))), t, det > 0.7);
  // counter-jib: a heavy timber beam with diagonals toward the mast top and a stone counterweight cage
  const cl = o.counterLen;
  strut(b.timber, B, -o.b1 * 0.5, pivotY - 0.2, 0, -o.b1 * 0.5, pivotY + 0.3, -cl, t * 1.6);
  strut(b.timber, B, o.b1 * 0.5, pivotY - 0.2, 0, o.b1 * 0.5, pivotY + 0.3, -cl, t * 1.6);
  for (let i = 1; i < 5; i++) {
    const z = -(cl * i) / 5;
    strut(b.timber, B, -o.b1 * 0.5, pivotY + 0.1, z, o.b1 * 0.5, pivotY + 0.1, z, t);
  }
  const cwY = pivotY - 1.2;
  b.timber.box(F.m(0, cwY, -cl - 0.6, o.b1 * 1.8, 3.0, 2.6));
  for (let k = 0; k < 3; k++) {
    b.lime.box(F.m((k - 1) * o.b1 * 0.55, cwY - 0.1, -cl - 0.6, o.b1 * 0.52, 2.6, 2.2));
  }
  for (const sx of [-1, 1]) b.rust.box(F.m(sx * o.b1 * 0.95, cwY, -cl - 0.6, 0.18, 3.3, 2.9));
  const counterEnd = new THREE.Vector3(0, pivotY + 0.3, -cl);

  // rigging: forestay from the mast head to the jib tip and to the counter-jib, plus side shrouds
  const head = { y: pivotY + o.b1 * 2.3 };
  b.timber.box(F.m(0, head.y - 0.4, 0, t * 2.4, 1.2, t * 2.4)); // king post
  strut(b.rope, B, 0, pivotY, 0, 0, head.y, 0, t * 1.4);
  strut(b.rope, B, 0, head.y, 0, 0, pivotY - o.jibDrop + 0.3, o.jibLen, t * 0.55);
  strut(b.rope, B, 0, head.y, 0, 0, pivotY + 0.4, -cl, t * 0.55);
  strut(b.rope, B, 0, head.y, 0, 0, pivotY - o.jibDrop * 0.45 + 0.2, o.jibLen * 0.5, t * 0.45);
  for (const sx of [-1, 1]) {
    strut(b.rope, B, 0, head.y, 0, sx * o.b0 * 1.1, y0 + 1.4, o.b0 * 0.55, t * 0.35);
    strut(b.rope, B, 0, head.y, 0, sx * o.b0 * 1.1, y0 + 1.4, -o.b0 * 0.55, t * 0.35);
  }

  // jib-tip sheave housing: two bronze sheave wheels in a timber cheek frame, plus a hook block when `hook`
  const tp = new THREE.Vector3(0, pivotY - o.jibDrop, o.jibLen);
  for (const sx of [-1, 1]) {
    b.timber.box(F.m(sx * 0.62, tp.y - 0.2, tp.z - 0.2, 0.22, 1.8, 2.0));
  }
  const sheaveM = new THREE.Matrix4().multiplyMatrices(B, xf(0, tp.y - 0.4, tp.z - 0.2, 1, 1, 1, 0, 0, 0, new THREE.Matrix4()));
  b.bronze.torus(new THREE.Matrix4().multiplyMatrices(sheaveM, xf(0, 0, 0, 1, 1, 1, 0, 0, Math.PI / 2, new THREE.Matrix4())), 0.72, 0.1, 12, 4);
  b.bronze.cyl(new THREE.Matrix4().multiplyMatrices(sheaveM, xf(-0.5, 0, 0, 1, 1, 1, 0, 0, -Math.PI / 2, new THREE.Matrix4())), 0.14, 0.14, 1.0, 6, 'both');

  // treadwheel (spoked wooden drum with tread boards) and a winch drum with rope wound on it
  if (o.wheel) {
    const [wx, wy, wz, axis] = o.wheel;
    const R = o.wheelR;
    const wm = new THREE.Matrix4().multiplyMatrices(B, xf(wx, wy, wz, 1, 1, 1, axis === 'x' ? Math.PI / 2 : 0, 0, 0, new THREE.Matrix4()));
    // two rim discs 1.9 m apart with the treads between them
    for (const zz of [-0.95, 0.95]) {
      const rm = new THREE.Matrix4().multiplyMatrices(wm, xf(0, 0, zz, 1, 1, 1, 0, 0, 0, new THREE.Matrix4()));
      spokedWheel(b.timber, b.timber, rm, R, Math.max(6, Math.round(10 * det)), 0.32, Math.max(10, Math.round(22 * det)));
    }
    const nTread = Math.max(8, Math.round(22 * det));
    for (let i = 0; i < nTread; i++) {
      const a = (i / nTread) * TAU;
      b.rope.box(new THREE.Matrix4().multiplyMatrices(wm, xf(Math.cos(a) * (R - 0.15), Math.sin(a) * (R - 0.15), 0, 0.12, 0.5, 1.7, 0, 0, a - Math.PI / 2, new THREE.Matrix4())));
    }
    b.bronze.cyl(new THREE.Matrix4().multiplyMatrices(wm, xf(0, 0, -1.6, 1, 1, 1, 0, Math.PI / 2, 0, new THREE.Matrix4())), 0.42, 0.42, 3.2, 8, 'both');
    // axle supports: splayed posts from both axle ends down to the deck
    const ax = axis === 'x' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    const sp = axis === 'x' ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
    for (const e of [-1.7, 1.7]) {
      for (const sgn of [-1, 1]) {
        strut(
          b.timber, B, wx + ax.x * e, wy, wz + ax.z * e,
          wx + ax.x * e + sp.x * sgn * R * 0.55, 0.9, wz + ax.z * e + sp.z * sgn * R * 0.55, t * 1.5,
        );
      }
    }
    // winch drum on the deck behind the mast
    const dm = new THREE.Matrix4().multiplyMatrices(B, xf(2.1, 1.8, -o.b0 * 1.3, 1, 1, 1, 0, 0, Math.PI / 2, new THREE.Matrix4()));
    b.timber.cyl(dm, 0.95, 0.95, 4.2, 12, 'both');
    b.rope.cyl(new THREE.Matrix4().multiplyMatrices(dm, xf(0, 0.4, 0, 1, 1, 1, 0, 0, 0, new THREE.Matrix4())), 1.05, 1.05, 3.4, 12, 'none');
    b.bronze.cyl(new THREE.Matrix4().multiplyMatrices(dm, xf(0, -0.1, 0, 1, 1, 1, 0, 0, 0, new THREE.Matrix4())), 1.2, 1.2, 0.3, 12, 'none');
    b.bronze.cyl(new THREE.Matrix4().multiplyMatrices(dm, xf(0, 4.0, 0, 1, 1, 1, 0, 0, 0, new THREE.Matrix4())), 1.2, 1.2, 0.3, 12, 'none');
    for (const sx of [-1.2, 2.1, 5.4]) b.timber.box(F.m(sx, 0.8, -o.b0 * 1.3, 0.5, 1.5, 0.9));
    // capstan bars sticking out of the drum end
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI / 2 + 0.4;
      strut(b.timber, B, -2.1, 1.8 + Math.sin(a) * 0.5, -o.b0 * 1.3 + Math.cos(a) * 0.5, -3.3, 1.8 + Math.sin(a) * 1.7, -o.b0 * 1.3 + Math.cos(a) * 1.7, 0.14);
    }
  }

  if (o.hook) {
    // short hoist rope with a bronze hook block hanging a net of amphorae
    const drop = o.jibDrop > 3 ? 6 : 4.5;
    strut(b.rope, B, 0, tp.y - 0.6, tp.z, 0, tp.y - 0.6 - drop, tp.z, t * 0.4);
    b.bronze.box(F.m(0, tp.y - 0.9 - drop, tp.z, 0.7, 1.0, 0.9));
    b.rust.cyl(F.m(0.0, tp.y - 2.6 - drop, tp.z), 0.14, 0.1, 1.6, 6, 'both');
  }

  return { tip: new THREE.Vector3(tp.x, tp.y - 0.4, tp.z), mastTop: new THREE.Vector3(0, pivotY, 0), counterEnd };
}
