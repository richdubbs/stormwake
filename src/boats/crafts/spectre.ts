/**
 * 07 SPECTRE APEX: 3-point outrigger unlimited hydroplane.
 * Morph (spec): Detached front sponsons flare and cant inward; the high rear horizontal stabilizer rises on pistons;
 * the colossal central jet iris blossoms open into blinding white-cyan Mach-diamond thrust.
 *
 * Layout (metres, bow -Z): a needle fuselage (nose tip z = -4.5) swelling aft into a big circular jet pod (R 0.62) that ends
 * in a 12-petal camera iris (z = 4.5 closed). Two slim detached sponson floats on swept pylons forward (x = +/-1.85, so the
 * overall beam is 4.2 m). A tall T-tail stabiliser on twin fairing struts with chrome pistons.
 *
 * Rig (10 morph parts, total 11 incl. root):
 *   sponR/L   pylon + float, rolled inward about the hinge barrel (cant) and toed out (flare)      window 0.05..0.60
 *   stab      tailplane + piston rods + end plates, rises 0.55 m out of fixed sleeves               window 0.20..0.78
 *   collar    chrome shroud ring that telescopes aft 0.32 m, carrying the plume anchor              window 0.28..0.66
 *   iris0..5  six pairs of curved petals hinged on the shroud rim, each pair opening ~77 degrees     windows ripple 0.46..1.0
 */
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import { canopy, ledBar } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { gridToGeometry, xf } from '../kit/grid';
import type { PartId } from '../kit/rig';
import { capsuleZ, fuselage, lathe, torusZ, tube, wing, type SectionStation } from '../kit/shapes';
import { pchip, type Knots, type V3 } from '../kit/spline';
import type { CraftDef } from './CraftDef';
import type * as THREE from 'three/webgpu';

// ───────────────────────────── helpers ─────────────────────────────

/** A superelliptic body described by knots over z (absolute metres). `point` evaluates exactly the surface `fuselage()` lofts. */
interface SectionSpec { cy: Knots; rx: Knots; rt: Knots; rb: Knots; n: Knots }

class Section {
  private readonly fcy: (z: number) => number;
  private readonly frx: (z: number) => number;
  private readonly frt: (z: number) => number;
  private readonly frb: (z: number) => number;
  private readonly fn: (z: number) => number;
  constructor(spec: SectionSpec, readonly cx = 0) {
    this.fcy = pchip(spec.cy); this.frx = pchip(spec.rx); this.frt = pchip(spec.rt); this.frb = pchip(spec.rb); this.fn = pchip(spec.n);
  }
  at(z: number): SectionStation {
    return { z, cx: this.cx, cy: this.fcy(z), rx: this.frx(z), rt: this.frt(z), rb: this.frb(z), n: this.fn(z) };
  }
  stations(zs: ReadonlyArray<number>): SectionStation[] { return zs.map((z) => this.at(z)); }
  /** Point on the surface at section angle `th` (PI/2 = top, 0 = starboard flank, -PI/2 = keel), pushed out by `off` metres. */
  point(z: number, th: number, off = 0): V3 {
    const s = this.at(z);
    const n = Math.max(0.6, s.n ?? 2);
    const ex = 2 / n;
    const cs = Math.cos(th), sn = Math.sin(th);
    const x = (s.rx) * Math.sign(cs) * Math.pow(Math.abs(cs), ex);
    const y = (sn >= 0 ? (s.rt ?? s.rx) : (s.rb ?? s.rt ?? s.rx)) * Math.sign(sn) * Math.pow(Math.abs(sn), ex);
    const l = Math.hypot(x, y) || 1;
    return [this.cx + x + (x / l) * off, (s.cy ?? 0) + y + (y / l) * off, z];
  }
  /** Polyline along the body at a fixed section angle (rails, conduits). */
  line(zs: ReadonlyArray<number>, th: number, off = 0): V3[] { return zs.map((z) => this.point(z, th, off)); }
  /** Closed ring around the section at z (first point repeated at the end). */
  ring(z: number, k: number, off = 0): V3[] {
    const out: V3[] = [];
    for (let i = 0; i <= k; i++) out.push(this.point(z, Math.PI / 2 - (2 * Math.PI * i) / k, off));
    return out;
  }
}

/**
 * Lathe with hard edges. `sharp` points are emitted twice (the second flagged as a break) so the kit mesher gives each
 * side its own one-sided normal; plain points are smooth. Profile order decides the facing (see grid.ts).
 */
function sharpLathe(
  prof: ReadonlyArray<readonly [number, number, boolean?]>,
  o: { segs: number; center?: V3; flip?: boolean; capStart?: boolean; capEnd?: boolean },
): THREE.BufferGeometry {
  const out: [number, number, boolean?][] = [];
  prof.forEach(([z, r, s], i) => {
    out.push([z, r]);
    if (s && i > 0 && i < prof.length - 1) out.push([z, r, true]);
  });
  return lathe({ profile: out, ...o });
}

/** Closed rounded-rectangle ring profile (a thick tube section) for collars: outer wall, aft rim, inner wall, front face. */
function ringProfile(z0: number, z1: number, rIn: number, rOut: number, b: number): [number, number, boolean?][] {
  return [
    [z0, rIn + b], [z0, rOut - b, true],
    [z0 + b, rOut, true], [z1 - b, rOut, true],
    [z1, rOut - b, true], [z1, rIn + b, true],
    [z1 - b, rIn, true], [z0 + b, rIn, true],
    [z0, rIn + b, true],
  ];
}

const UNIT = (v: V3): V3 => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

// ───────────────────────────── the craft ─────────────────────────────

export const spectreCraft: CraftDef = {
  build(c: CraftBuilder): void {
    const hero = c.hero;

    // ───────── key dimensions ─────────
    const POD_Y = 0.8; // jet axis height
    const Z_RIM = 3.95; // aft rim of the fixed pod
    const SPON_X = 1.85; // sponson centre-line
    const HINGE: V3 = [0.25, 0.3, -2.7]; // pylon hinge barrel axis point
    const STAB_Y = 1.95;
    const STRUT_X = 0.52;

    // ───────── rig ─────────
    const rotVec: V3 = [0, -0.23, 0.46]; // starboard sponson: roll inward (about +Z) + toe-out (about -Y)
    const rotAxis = UNIT(rotVec);
    const rotAngle = Math.hypot(rotVec[0], rotVec[1], rotVec[2]);
    const spon = c.pair({
      name: 'spon', pivot: HINGE, axis: rotAxis, angle: rotAngle, slide: [0, 0, -0.3], window: [0.05, 0.6], ease: 'smooth',
    });
    const stab = c.part({ name: 'stab', pivot: [0, STAB_Y, 3.5], slide: [0, 0.55, 0], window: [0.2, 0.78], ease: 'smooth' });
    const collar = c.part({ name: 'collar', pivot: [0, POD_Y, 3.7], slide: [0, 0, 0.32], window: [0.28, 0.66], ease: 'out' });

    // ───────── central fuselage: needle nose -> cockpit tub -> jet pod ─────────
    const body = new Section({
      cy: [[-4.5, 0.42], [-3.0, 0.46], [-1.4, 0.52], [0.4, 0.6], [1.6, 0.72], [2.6, 0.8], [3.95, 0.8]],
      rx: [[-4.5, 0.012], [-4.3, 0.05], [-3.8, 0.115], [-3.0, 0.19], [-2.2, 0.27], [-1.4, 0.38], [-0.6, 0.48], [0.4, 0.52], [1.4, 0.58], [2.4, 0.62], [3.4, 0.625], [3.95, 0.6]],
      rt: [[-4.5, 0.012], [-4.3, 0.05], [-3.8, 0.1], [-3.0, 0.15], [-2.2, 0.19], [-1.4, 0.26], [-0.6, 0.27], [0.4, 0.27], [1.2, 0.36], [2.0, 0.54], [2.6, 0.62], [3.4, 0.62], [3.95, 0.6]],
      rb: [[-4.5, 0.012], [-4.3, 0.05], [-3.8, 0.11], [-3.0, 0.2], [-2.2, 0.36], [-1.4, 0.52], [-0.6, 0.62], [0.4, 0.66], [1.2, 0.72], [2.0, 0.7], [2.6, 0.64], [3.4, 0.62], [3.95, 0.6]],
      n: [[-4.5, 2.2], [-3.0, 2.4], [-1.4, 2.7], [-0.6, 3.0], [0.4, 3.0], [1.4, 2.7], [2.4, 2.2], [3.95, 2.0]],
    });
    const bodyZ = [-4.5, -4.4, -4.2, -3.9, -3.5, -3.1, -2.7, -2.3, -1.9, -1.5, -1.1, -0.7, -0.3, 0.2, 0.7, 1.2, 1.7, 2.2, 2.7, 3.2, 3.7, 3.95];
    c.add('paint', fuselage({
      stations: body.stations(bodyZ), around: c.seg(28, 20), subdivide: hero ? 1 : 0, capStart: true,
    }), { code: PaintCode.LIVERY });

    // chrome nose probe
    c.add('trim', tube({ path: [[0, 0.42, -4.5], [0, 0.42, -4.3]], radius: 0.014, radial: c.seg(8, 6), along: 1, capStart: true }), { code: TrimCode.CHROME });

    // ───────── cockpit ─────────
    canopy(c, { at: [0, 0.76, -0.55], length: 1.9, width: 0.68, height: 0.74, rake: 0.75 });

    // ───────── jet pod: fixed rim, hot liner, glowing throat ─────────
    c.add('trim', torusZ(0.585, 0.03, c.seg(7, 5), c.seg(36, 24), { pos: [0, POD_Y, Z_RIM - 0.01] }), { code: TrimCode.CHROME });
    c.add('trim', lathe({
      profile: [[Z_RIM - 0.02, 0.565], [Z_RIM - 0.3, 0.5], [Z_RIM - 0.62, 0.38], [Z_RIM - 0.92, 0.27]], segs: c.seg(32, 20), flip: true, center: [0, POD_Y, 0],
    }), { code: TrimCode.WARM_STEEL });
    c.add('emissive', lathe({ profile: [[Z_RIM - 0.92, 0.28], [Z_RIM - 0.92, 0.004]], segs: c.seg(24, 16), center: [0, POD_Y, 0] }), { code: EmissiveCode.HOT });

    // plasma conduit rings around the pod
    for (const z of [2.35, 2.75, 3.15]) {
      c.add('emissive', tube({ path: body.ring(z, c.seg(28, 20), 0.004), radius: 0.011, radial: c.seg(5, 4), along: 1 }), { code: EmissiveCode.RAMP, aux: [0.25, 4.5] });
    }

    // ───────── 3rd point: planing shoe under the pod, with the transom LED bar ─────────
    const shoe = new Section({
      cy: [[2.4, 0.08], [4.0, 0.06]],
      rx: [[2.4, 0.06], [3.0, 0.42], [3.6, 0.54], [4.0, 0.54]],
      rt: [[2.4, 0.1], [4.0, 0.2]],
      rb: [[2.4, 0.1], [4.0, 0.2]],
      n: [[2.4, 2.4], [4.0, 3.2]],
    });
    c.add('trim', fuselage({ stations: shoe.stations([2.4, 2.7, 3.0, 3.3, 3.6, 3.8, 4.0]), around: c.seg(16, 12), capEnd: true, subdivide: hero ? 1 : 0 }), { code: TrimCode.TITANIUM });
    ledBar(c, { at: [0, 0.13, 4.0 + 0.002], width: 0.84, height: 0.07, curve: 0.02 });

    // ───────── tail pylons (fixed sleeves) ─────────
    for (const sx of [1, -1] as const) {
      const x = sx * STRUT_X;
      c.add('paint', tube({
        path: [[x * 0.78, 1.04, 3.55], [x, 1.3, 3.55], [x, 1.76, 3.55]],
        radius: [[0, 0.5], [0.4, 0.4], [1, 0.3]], radiusB: [[0, 0.11], [1, 0.07]], up: [0, 0, 1], radial: c.seg(12, 9), along: c.seg(4, 3), capEnd: true,
      }), { code: PaintCode.SECONDARY });
      c.add('trim', torusZ(0.05, 0.015, 5, c.seg(12, 8), { pos: [x, 1.765, 3.55], rot: [Math.PI / 2, 0, 0] }), { code: TrimCode.CHROME });
    }

    // ───────── stabiliser (rides `stab`) ─────────
    const wg = wing({
      span: 1.55, rootChord: 1.0, tipChord: 0.46, sweep: 0.5, dihedral: -0.07, thickness: 0.075, tipThickness: 0.06, camber: 0.02,
      stations: c.seg(9, 6), half: c.seg(8, 6), z0: 2.95,
    });
    xf(wg, { pos: [0, STAB_Y, 0] });
    c.addMirrored('paint', wg, { part: stab, code: PaintCode.LIVERY });
    for (const sx of [1, -1] as const) {
      // chrome piston rods up through the sleeves into the wing
      c.add('trim', tube({ path: [[sx * STRUT_X, 1.12, 3.55], [sx * STRUT_X, 1.93, 3.55]], radius: 0.034, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), { part: stab, code: TrimCode.CHROME });
      // leading-edge plasma conduit
      c.add('emissive', tube({
        path: [[sx * 0.1, STAB_Y + 0.012, 3.0], [sx * 0.8, STAB_Y - 0.03, 3.28], [sx * 1.5, STAB_Y - 0.09, 3.43]], radius: 0.011, radial: c.seg(5, 4), along: c.seg(3, 2),
      }), { part: stab, code: EmissiveCode.RAMP, aux: [0.25, 4.5] });
    }

    // ───────── sponsons + pylons (rig pair) ─────────
    const sponSec = new Section({
      cy: [[-4.05, 0.2], [-3.2, 0.17], [-2.6, 0.16], [-1.35, 0.16]],
      rx: [[-4.05, 0.01], [-3.8, 0.085], [-3.3, 0.18], [-2.6, 0.24], [-1.8, 0.255], [-1.35, 0.2]],
      rt: [[-4.05, 0.01], [-3.8, 0.08], [-3.3, 0.17], [-2.6, 0.24], [-1.8, 0.26], [-1.35, 0.2]],
      rb: [[-4.05, 0.01], [-3.8, 0.1], [-3.3, 0.21], [-2.6, 0.27], [-1.8, 0.28], [-1.35, 0.22]],
      n: [[-4.05, 2.2], [-2.6, 2.4], [-1.35, 3.0]],
    }, SPON_X);
    const sponZ = [-4.05, -3.9, -3.7, -3.4, -3.0, -2.6, -2.2, -1.8, -1.5, -1.35];
    const sponBody = fuselage({ stations: sponSec.stations(sponZ), around: c.seg(18, 12), subdivide: hero ? 1 : 0, capStart: true, capEnd: true });
    c.addPair('paint', sponBody, spon, { code: PaintCode.LIVERY });
    // chromed noses
    const noseZ = [-4.05, -3.95, -3.8, -3.6, -3.4];
    c.addPair('trim', fuselage({ stations: sponSec.stations(noseZ).map((s) => ({ ...s, rx: (s.rx) * 1.012, rt: (s.rt ?? 0) * 1.012, rb: (s.rb ?? 0) * 1.012 })), around: c.seg(18, 12), capStart: true }), spon, { code: TrimCode.CHROME });
    // swept pylons
    const pyl = wing({
      span: SPON_X - 0.05, rootChord: 1.1, tipChord: 0.78, sweep: 0.42, dihedral: -0.08, thickness: 0.11, tipThickness: 0.1, stations: c.seg(8, 6), half: c.seg(8, 6), z0: -3.25,
    });
    xf(pyl, { pos: [0.05, 0.33, 0] });
    c.addPair('paint', pyl, spon, { code: PaintCode.LIVERY });
    // sponson plasma conduit along the deck + pylon leading edge
    c.addPair('emissive', tube({ path: sponSec.line([-3.2, -2.8, -2.4, -2.0, -1.65], Math.PI / 2, 0.003), radius: 0.011, radial: c.seg(5, 4), along: 2 }), spon, { code: EmissiveCode.RAMP, aux: [0.25, 4.5] });

    // hinge barrels (fixed) at the fuselage flank
    c.addMirrored('trim', capsuleZ(0.105, 1.1, c.seg(10, 8), { pos: [HINGE[0] - 0.0, HINGE[1], HINGE[2]] }), { code: TrimCode.CHROME });

    // ───────── collar + iris petals ─────────
    const Z_COL0 = 3.35;
    const Z_COL1 = 3.99;
    c.add('trim', sharpLathe(ringProfile(Z_COL0, Z_COL1, 0.632, 0.662, 0.012), { segs: c.seg(36, 24), center: [0, POD_Y, 0] }), { part: collar, code: TrimCode.CHROME });
    // hinge ring on the shroud rim (the petals tuck into it)
    c.add('trim', torusZ(0.625, 0.04, c.seg(7, 5), c.seg(36, 24), { pos: [0, POD_Y, Z_COL1 - 0.01] }), { part: collar, code: TrimCode.CHROME });

    const R_H = 0.625;
    const R_T = 0.16;
    const Z_H = Z_COL1 - 0.01;
    const LZ = 0.52;
    const N_PET = 12;
    const OPEN = 1.36;
    const groups: PartId[] = [];
    for (let g = 0; g < 6; g++) {
      const phiC = Math.PI / 6 + (g * Math.PI) / 3; // centre angle of this pair
      const pivot: V3 = [R_H * Math.cos(phiC), POD_Y + R_H * Math.sin(phiC), Z_H];
      const axis: V3 = [-Math.sin(phiC), Math.cos(phiC), 0];
      groups.push(c.part({ name: `iris${g}`, parent: collar, pivot, axis, angle: OPEN, window: [0.46 + 0.045 * g, 0.78 + 0.044 * g], ease: 'out' }));
    }
    for (let k = 0; k < N_PET; k++) {
      const g = k >> 1;
      const phi = Math.PI / 12 + (k * Math.PI) / 6 + Math.PI / 12 * 0; // petal centre angle
      const inner = (k & 1) === 1;
      const part = groups[g];
      c.add('trim', petal(c, phi, Z_H, POD_Y, R_H, R_T, LZ, inner ? 0.032 : 0), { part, code: TrimCode.CHROME });
      // glowing seam on the inside face of every petal
      c.add('emissive', petalSeam(c, phi, Z_H, POD_Y, R_H, R_T, LZ, inner ? 0.032 : 0), { part, code: EmissiveCode.RAMP, aux: [0.3, 5] });
    }

    // plume: rides the collar so it follows the telescoping shroud
    c.nozzle({ pos: [0, POD_Y, 4.5], part: collar, radius: 0.72, length: 8.5, shock: 7 });

    // ───────── anchors ─────────
    c.sternAnchor([0, 0.05, 4.0]);
    c.chines([-SPON_X, 0.0, -3.5], [SPON_X, 0.0, -3.5]);
    c.cockpit([0, 1.62, -2.1]);
  },
};

// ───────────────────────────── iris petal ─────────────────────────────

/**
 * One curved petal of the iris: a thin lens-section shell that follows a cone (hinge radius -> tip radius) and spirals
 * a little around the axis like a camera blade. Built in the stowed (closed) pose, centred on angle `phi`.
 */
function petalGrid(c: CraftBuilder, phi: number, zh: number, cy: number, rh: number, rt: number, lz: number, radialOff: number, seam: boolean): THREE.BufferGeometry {
  const M = c.seg(8, 6);
  const K = c.seg(7, 5);
  const half = 0.292; // half-angle at the hinge (rad); > pi/12 so neighbours overlap
  const spiral = 0.34;
  const bulge = 0.035;
  const t0 = 0.026;
  if (seam) {
    const P: number[] = [];
    const rows = M;
    for (let i = 0; i < rows; i++) {
      const u = i / (rows - 1);
      const r = rh + (rt - rh) * u - bulge * Math.sin(Math.PI * u) + radialOff - (t0 * (1 - 0.6 * u)) * 0.5 - 0.004;
      const a = phi + spiral * u;
      P.push(Math.cos(a) * r, cy + Math.sin(a) * r, zh + lz * u * 0.97 + 0.01);
    }
    return tube({ path: chunk(P), radius: 0.008, radial: 5, along: 1, capEnd: true });
  }
  const N = 2 * K - 2;
  const P = new Float32Array(M * N * 3);
  for (let i = 0; i < M; i++) {
    const u = i / (M - 1);
    const rc = rh + (rt - rh) * u - bulge * Math.sin(Math.PI * u) + radialOff;
    const hw = half * (1 - 0.22 * u);
    const th = t0 * (1 - 0.6 * u);
    for (let j = 0; j < N; j++) {
      let w: number;
      let side: number;
      if (j < K) { w = -1 + (2 * j) / (K - 1); side = 1; } else { w = 1 - (2 * (j - K + 1)) / (K - 1); side = -1; }
      const lens = Math.sqrt(Math.max(0, 1 - w * w));
      const rr = rc + (side * th * lens) / 2;
      const a = phi + spiral * u + w * hw;
      const o3 = (i * N + j) * 3;
      P[o3] = Math.cos(a) * rr;
      P[o3 + 1] = cy + Math.sin(a) * rr;
      P[o3 + 2] = zh + lz * u;
    }
  }
  return gridToGeometry(P, M, N, { closedCols: true, flip: true, capStart: true, capEnd: true });
}

function chunk(flat: number[]): V3[] {
  const out: V3[] = [];
  for (let i = 0; i < flat.length; i += 3) out.push([flat[i], flat[i + 1], flat[i + 2]]);
  return out;
}

const petal = (c: CraftBuilder, phi: number, zh: number, cy: number, rh: number, rt: number, lz: number, off: number): THREE.BufferGeometry =>
  petalGrid(c, phi, zh, cy, rh, rt, lz, off, false);
const petalSeam = (c: CraftBuilder, phi: number, zh: number, cy: number, rh: number, rt: number, lz: number, off: number): THREE.BufferGeometry =>
  petalGrid(c, phi, zh, cy, rh, rt, lz, off, true);
