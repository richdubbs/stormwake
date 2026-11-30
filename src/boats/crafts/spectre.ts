/**
 * 07 SPECTRE APEX: 3-point outrigger unlimited hydroplane.
 * Morph (spec): Detached front sponsons flare and cant inward; the high rear horizontal stabilizer rises on pistons;
 * the colossal central jet iris blossoms open into blinding white-cyan Mach-diamond thrust.
 *
 * Layout (metres, bow -Z): a needle fuselage (nose tip z = -4.5) swelling aft into a big circular jet pod (R 0.62) that ends
 * in a 12-petal camera iris (tips at z = 4.5 closed). Two slim detached sponson floats on swept pylons forward (x = +/-1.85,
 * so the overall beam is 4.2 m). A tall T-tail stabiliser on twin fairing struts with two-stage chrome pistons.
 *
 * Rig (10 morph parts, 11 incl. root):
 *   sponR/L   pylon + float: rolled inward about the hinge barrel (cant) and toed out (flare), lifting clear   window 0.05..0.60
 *   stab      tailplane + end plates + two-stage piston rods, rises 0.58 m out of fixed sleeves             window 0.20..0.78
 *   collar    chrome shroud ring that telescopes aft 0.32 m, carrying the plume anchor                      window 0.28..0.66
 *   iris0..5  six pairs of curved petals hinged on the shroud rim, each pair opening ~78 degrees            windows ripple 0.46..1.0
 */
import * as THREE from 'three/webgpu';
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import { canopy, ledBar } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { gridToGeometry, xf } from '../kit/grid';
import type { PartId } from '../kit/rig';
import { capsuleZ, ellipsoid, fuselage, lathe, torusZ, tube, wing, type SectionStation } from '../kit/shapes';
import { pchip, type Knots, type V3 } from '../kit/spline';
import type { CraftDef } from './CraftDef';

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
    const x = s.rx * Math.sign(cs) * Math.pow(Math.abs(cs), ex);
    const y = (sn >= 0 ? (s.rt ?? s.rx) : (s.rb ?? s.rt ?? s.rx)) * Math.sign(sn) * Math.pow(Math.abs(sn), ex);
    const l = Math.hypot(x, y) || 1;
    return [this.cx + x + (x / l) * off, (s.cy ?? 0) + y + (y / l) * off, z];
  }
  /** Outward unit normal of the section outline (z-component ignored) at angle `th`. */
  normal(z: number, th: number): V3 {
    const a = this.point(z, th - 0.02), b = this.point(z, th + 0.02);
    const tx = b[0] - a[0], ty = b[1] - a[1];
    const l = Math.hypot(tx, ty) || 1;
    // th increases counter-clockwise in the XY plane, so the outward normal is the tangent rotated by -90 degrees
    return [ty / l, -tx / l, 0];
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

/** Closed rounded-rectangle ring profile (a thick tube section) for collars: front face, outer wall, aft rim, inner wall (hard edges via lathe crease flags). */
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
const CROSS = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Orient a geometry built about the origin so its local X / Y / Z become the given world directions, then move it to `at`. */
function orient(g: THREE.BufferGeometry, at: V3, ex: V3, ey: V3, ez: V3): THREE.BufferGeometry {
  const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(...ex), new THREE.Vector3(...ey), new THREE.Vector3(...ez));
  m.setPosition(at[0], at[1], at[2]);
  g.applyMatrix4(m);
  return g;
}

// ───────────────────────────── the craft ─────────────────────────────

export const spectreCraft: CraftDef = {
  build(c: CraftBuilder): void {
    const hero = c.hero;

    // ───────── key dimensions ─────────
    const POD_Y = 0.74; // jet axis height
    const Z_RIM = 3.95; // aft rim of the fixed pod
    const SPON_X = 1.85; // sponson centre-line
    const HINGE: V3 = [0.22, 0.36, -2.7]; // pylon hinge barrel axis point
    const STAB_Y = 1.95;
    const STRUT_X = 0.52;
    const STRUT_Z = 3.55;
    const RISE = 0.58;

    // ───────── rig ─────────
    const rotVec: V3 = [0, -0.46, 0.76]; // starboard sponson: roll inward ~43 deg (about +Z) + toe-out ~26 deg (about -Y)
    const rotAxis = UNIT(rotVec);
    const rotAngle = Math.hypot(rotVec[0], rotVec[1], rotVec[2]);
    const spon = c.pair({
      name: 'spon', pivot: HINGE, axis: rotAxis, angle: rotAngle, slide: [0, 0, -0.62], window: [0.04, 0.62], ease: 'smooth',
    });
    const stab = c.part({ name: 'stab', pivot: [0, STAB_Y, STRUT_Z], slide: [0, RISE, 0], window: [0.2, 0.78], ease: 'smooth' });
    const collar = c.part({ name: 'collar', pivot: [0, POD_Y, 3.7], slide: [0, 0, 0.32], window: [0.28, 0.66], ease: 'out' });

    // ───────── central fuselage: needle nose -> cockpit tub -> jet pod ─────────
    const body = new Section({
      cy: [[-4.5, 0.4], [-3.0, 0.44], [-1.4, 0.47], [0.0, 0.5], [1.0, 0.58], [2.0, 0.7], [2.8, 0.74], [3.95, 0.74]],
      rx: [[-4.5, 0.012], [-4.3, 0.05], [-3.8, 0.11], [-3.0, 0.17], [-2.2, 0.25], [-1.4, 0.34], [-0.6, 0.4], [0.4, 0.42], [1.3, 0.49], [2.2, 0.6], [2.8, 0.625], [3.4, 0.612], [3.95, 0.585]],
      rt: [[-4.5, 0.012], [-4.3, 0.05], [-3.8, 0.095], [-3.0, 0.14], [-2.2, 0.18], [-1.4, 0.24], [-0.6, 0.26], [0.4, 0.26], [1.3, 0.34], [2.0, 0.5], [2.6, 0.62], [3.4, 0.61], [3.95, 0.585]],
      rb: [[-4.5, 0.012], [-4.3, 0.05], [-3.8, 0.105], [-3.0, 0.19], [-2.2, 0.33], [-1.4, 0.47], [-0.6, 0.56], [0.4, 0.6], [1.3, 0.66], [2.0, 0.68], [2.6, 0.64], [3.4, 0.61], [3.95, 0.585]],
      n: [[-4.5, 2.2], [-3.0, 2.4], [-1.4, 2.6], [-0.6, 2.9], [0.4, 2.9], [1.3, 2.6], [2.2, 2.2], [3.95, 2.0]],
    });
    const bodyZ = [-4.5, -4.4, -4.2, -3.9, -3.5, -3.1, -2.7, -2.3, -1.9, -1.5, -1.1, -0.7, -0.3, 0.2, 0.7, 1.2, 1.7, 2.2, 2.7, 3.2, 3.7, 3.95];
    c.add('paint', fuselage({
      stations: body.stations(bodyZ), around: c.seg(26, 20), subdivide: hero ? 1 : 0, capStart: true,
    }), { code: PaintCode.LIVERY });

    // chrome nose probe
    c.add('trim', tube({ path: [[0, 0.4, -4.5], [0, 0.4, -4.3]], radius: 0.014, radial: c.seg(8, 6), along: 1, capStart: true }), { code: TrimCode.CHROME });

    // ───────── cockpit ─────────
    canopy(c, { at: [0, 0.71, -0.72], length: 2.15, width: 0.62, height: 0.74, rake: 0.8 });

    // ───────── flank intakes: a lofted cheek ramp that swells out of the flank and fades back into it, with a dark mouth,
    // chrome lip and glowing vanes sitting in its crest (starboard, mirrored) ─────────
    {
      const zc = 1.5;
      const th = 0.5;
      const SINK = 0.05; // the cheek lens is centred this far inside the skin so its edges stay buried on the curved flank
      const prot = pchip([[zc - 0.6, 0.004], [zc - 0.42, 0.04], [zc - 0.2, 0.06], [zc + 0.3, 0.062], [zc + 0.75, 0.048], [zc + 1.1, 0.026], [zc + 1.5, 0.004]]);
      const hv = pchip([[zc - 0.6, 0.1], [zc - 0.42, 0.19], [zc - 0.2, 0.215], [zc + 0.3, 0.215], [zc + 0.75, 0.16], [zc + 1.1, 0.09], [zc + 1.5, 0.02]]);
      const cheekZ = [zc - 0.6, zc - 0.42, zc - 0.2, zc + 0.1, zc + 0.4, zc + 0.75, zc + 1.1, zc + 1.5];
      const sts: SectionStation[] = cheekZ.map((z) => {
        const P = body.point(z, th, -SINK);
        const n = body.normal(z, th);
        return { z, cx: P[0], cy: P[1], rx: prot(z) + SINK, rt: hv(z), rb: hv(z), n: 2.4, roll: Math.atan2(n[1], n[0]) };
      });
      c.addMirrored('paint', fuselage({ stations: sts, around: c.seg(16, 12), subdivide: hero ? 1 : 0, capStart: true, capEnd: true }), { code: PaintCode.LIVERY });
      // surface point on the crest of the cheek at (z, v) with an extra offset `lift` above it
      const crest = (z: number, v: number, lift: number): V3 => {
        const P = body.point(z, th);
        const n = body.normal(z, th);
        const ey = UNIT(CROSS([0, 0, 1], n));
        const f = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(v) / hv(z), 2.4)), 1 / 2.4);
        const off = -SINK + (prot(z) + SINK) * f + lift;
        return [P[0] + ey[0] * v + n[0] * off, P[1] + ey[1] * v + n[1] * off, z];
      };
      const a = 0.3, b = 0.125;
      const n0 = body.normal(zc, th);
      const ey0 = UNIT(CROSS([0, 0, 1], n0));
      const P0 = crest(zc, 0, 0);
      // dark mouth: a flat ellipsoid pressed into the crest
      c.addMirrored('trim', orient(ellipsoid(0.028, b, a, c.seg(12, 8)), [P0[0] - n0[0] * 0.012, P0[1] - n0[1] * 0.012, P0[2]], n0, ey0, [0, 0, 1]), { code: TrimCode.MATTE });
      const lip: V3[] = [];
      const k = c.seg(22, 16);
      for (let i = 0; i <= k; i++) {
        const t = (i / k) * Math.PI * 2;
        lip.push(crest(zc + Math.cos(t) * (a + 0.015), Math.sin(t) * (b + 0.015), 0.006));
      }
      c.addMirrored('trim', tube({ path: lip, radius: 0.015, radial: c.seg(7, 5), along: 1 }), { code: TrimCode.CHROME });
      for (let v = -1; v <= 1; v++) {
        const vane: V3[] = [-0.22, 0, 0.22].map((dz) => crest(zc + dz, v * 0.06, 0.03));
        c.addMirrored('emissive', tube({ path: vane, radius: 0.008, radial: 4, along: 2 }), { code: EmissiveCode.RAMP, aux: [0.3, 2.3] });
      }
    }

    // ───────── jet pod: fixed rim, hot liner, glowing throat, ribs ─────────
    c.add('trim', torusZ(0.562, 0.03, c.seg(6, 5), c.seg(30, 22), { pos: [0, POD_Y, Z_RIM - 0.01] }), { code: TrimCode.CHROME });
    c.add('trim', lathe({
      profile: [[Z_RIM - 0.02, 0.565], [Z_RIM - 0.3, 0.5], [Z_RIM - 0.62, 0.38], [Z_RIM - 0.92, 0.27]], segs: c.seg(32, 20), flip: true, center: [0, POD_Y, 0],
    }), { code: TrimCode.WARM_STEEL });
    // glowing throat (dim idle glow at rest, white-hot in Overdrive) with a chrome turbine tail cone in front of it
    c.add('emissive', lathe({ profile: [[Z_RIM - 0.92, 0.28], [Z_RIM - 0.92, 0.004]], segs: c.seg(24, 16), center: [0, POD_Y, 0] }), { code: EmissiveCode.RAMP, aux: [1.3, 6] });
    c.add('trim', lathe({
      profile: [[Z_RIM - 0.9, 0.0], [Z_RIM - 0.8, 0.07], [Z_RIM - 0.45, 0.12], [Z_RIM - 0.12, 0.09], [Z_RIM + 0.0, 0.0]], segs: c.seg(20, 14), center: [0, POD_Y, 0],
    }), { code: TrimCode.CHROME });
    for (const z of [2.4, 2.8, 3.2]) {
      c.add('emissive', tube({ path: body.ring(z, c.seg(24, 18), 0.004), radius: 0.011, radial: c.seg(4, 4), along: 1 }), { code: EmissiveCode.RAMP, aux: [0.25, 2.3] });
    }
    // dark seated bands between the glowing rings (read as grooves in the chrome skin, not as wire hoops)
    for (const z of [2.2, 2.6, 3.0]) {
      c.add('trim', tube({ path: body.ring(z, c.seg(24, 18), 0.0), radius: 0.024, radial: c.seg(4, 4), along: 1 }), { code: TrimCode.GUNMETAL });
    }
    // glowing shoulder conduits: foredeck and behind the canopy
    for (const sx of [1, -1] as const) {
      const fore = body.line([-3.9, -3.5, -3.1, -2.7, -2.3], 0.62, 0.004).map((p) => [sx * p[0], p[1], p[2]] as V3);
      const aft = body.line([0.7, 1.0, 1.3, 1.6, 1.9], 1.05, 0.004).map((p) => [sx * p[0], p[1], p[2]] as V3);
      c.add('emissive', tube({ path: fore, radius: 0.01, radial: c.seg(4, 4), along: 2 }), { code: EmissiveCode.RAMP, aux: [0.25, 2.3] });
      c.add('emissive', tube({ path: aft, radius: 0.01, radial: c.seg(4, 4), along: 2 }), { code: EmissiveCode.RAMP, aux: [0.25, 2.3] });
    }

    // ───────── 3rd point: planing shoe under the pod, with the transom LED bar ─────────
    const shoe = new Section({
      cy: [[2.4, 0.08], [4.1, 0.03]],
      rx: [[2.4, 0.06], [3.0, 0.4], [3.6, 0.53], [4.1, 0.5]],
      rt: [[2.4, 0.1], [3.6, 0.12], [4.1, 0.11]],
      rb: [[2.4, 0.1], [3.6, 0.2], [4.1, 0.22]],
      n: [[2.4, 2.4], [4.1, 3.0]],
    });
    c.add('trim', fuselage({ stations: shoe.stations([2.4, 2.7, 3.0, 3.3, 3.6, 3.85, 4.1]), around: c.seg(18, 12), capEnd: true, subdivide: hero ? 1 : 0 }), { code: TrimCode.CHROME });
    // the 12-segment boost bar sits low on the transom face, clear of the collar rim
    ledBar(c, { at: [0, 0.05, 4.1 + 0.002], width: 0.96, height: 0.065, curve: 0.01 });

    // ───────── tail pylons (fixed sleeves) ─────────
    for (const sx of [1, -1] as const) {
      const x = sx * STRUT_X;
      c.add('paint', tube({
        path: [[x * 0.8, 1.0, STRUT_Z], [x, 1.25, STRUT_Z], [x, 1.76, STRUT_Z]],
        radius: [[0, 0.5], [0.4, 0.4], [1, 0.3]], radiusB: [[0, 0.11], [1, 0.075]], up: [0, 0, 1], radial: c.seg(12, 9), along: c.seg(4, 3), capEnd: true,
      }), { code: PaintCode.PRIMARY });
      // closed chrome cap on the sleeve top (a flattened ellipsoid that matches the 0.30 x 0.075 section) + the gland ring the rod slides through
      c.add('trim', ellipsoid(0.082, 0.03, 0.31, c.seg(12, 8), { pos: [x, 1.765, STRUT_Z] }), { code: TrimCode.CHROME });
      c.add('trim', torusZ(0.058, 0.017, 5, c.seg(14, 9), { pos: [x, 1.79, STRUT_Z], rot: [Math.PI / 2, 0, 0] }), { code: TrimCode.CHROME });
    }

    // ───────── stabiliser (rides `stab`) ─────────
    const wg = wing({
      span: 1.72, rootChord: 1.15, tipChord: 0.4, sweep: 0.62, dihedral: -0.1, thickness: 0.085, tipThickness: 0.06, camber: 0.02,
      stations: c.seg(9, 6), half: c.seg(8, 6), z0: 2.95,
    });
    xf(wg, { pos: [0, STAB_Y, 0] });
    c.addMirrored('paint', wg, { part: stab, code: PaintCode.LIVERY });
    // vertical end plates (starboard authored, mirrored)
    {
      const fin = wing({ span: 0.44, rootChord: 0.56, tipChord: 0.2, sweep: 0.34, thickness: 0.075, tipThickness: 0.05, stations: c.seg(5, 4), half: c.seg(6, 5), z0: 0 });
      xf(fin, { rot: [0, 0, Math.PI / 2] }); // span along +Y, thickness along -X
      xf(fin, { pos: [1.72, STAB_Y - 0.105 - 0.16, 3.5] });
      c.addMirrored('paint', fin, { part: stab, code: PaintCode.PRIMARY });
      c.addMirrored('trim', tube({ path: [[1.72, STAB_Y - 0.105 - 0.16, 3.5], [1.72, STAB_Y - 0.105 + 0.3, 3.5 + 0.34]], radius: 0.014, radial: 5, along: 1, capEnd: true }), { part: stab, code: TrimCode.CHROME });
      c.addMirrored('emissive', tube({ path: [[1.76, STAB_Y - 0.105 - 0.14, 3.52], [1.76, STAB_Y - 0.105 + 0.26, 3.52 + 0.3]], radius: 0.008, radial: 4, along: 1 }), { part: stab, code: EmissiveCode.RAMP, aux: [0.3, 2.3] });
    }
    for (const sx of [1, -1] as const) {
      const x = sx * STRUT_X;
      // two-stage chrome piston: fat lower stage (hidden in the sleeve at rest), slim upper stage into the wing
      c.add('trim', tube({ path: [[x, 1.1, STRUT_Z], [x, 1.58, STRUT_Z]], radius: 0.056, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), { part: stab, code: TrimCode.CHROME });
      c.add('trim', tube({ path: [[x, 1.55, STRUT_Z], [x, 1.96, STRUT_Z]], radius: 0.033, radial: c.seg(8, 6), along: 1, capEnd: true }), { part: stab, code: TrimCode.CHROME });
      // leading-edge plasma conduit
      c.add('emissive', tube({
        path: [[sx * 0.1, STAB_Y + 0.014, 2.99], [sx * 0.9, STAB_Y - 0.05, 3.37], [sx * 1.6, STAB_Y - 0.12, 3.55]], radius: 0.011, radial: c.seg(5, 4), along: c.seg(3, 2),
      }), { part: stab, code: EmissiveCode.RAMP, aux: [0.25, 2.3] });
    }

    // ───────── sponsons + pylons (rig pair) ─────────
    const sponSec = new Section({
      cy: [[-4.1, 0.2], [-3.2, 0.17], [-2.6, 0.15], [-1.25, 0.15]],
      rx: [[-4.1, 0.01], [-3.85, 0.075], [-3.35, 0.16], [-2.6, 0.21], [-1.8, 0.22], [-1.25, 0.17]],
      rt: [[-4.1, 0.01], [-3.85, 0.07], [-3.35, 0.15], [-2.6, 0.205], [-1.8, 0.22], [-1.25, 0.18]],
      rb: [[-4.1, 0.01], [-3.85, 0.09], [-3.35, 0.19], [-2.6, 0.24], [-1.8, 0.25], [-1.25, 0.2]],
      n: [[-4.1, 2.2], [-2.6, 2.4], [-1.25, 3.0]],
    }, SPON_X);
    const sponZ = [-4.1, -3.95, -3.75, -3.45, -3.05, -2.65, -2.25, -1.85, -1.5, -1.25];
    c.addPair('paint', fuselage({ stations: sponSec.stations(sponZ), around: c.seg(18, 12), subdivide: hero ? 1 : 0, capStart: true, capEnd: true }), spon, { code: PaintCode.LIVERY });
    // chrome stern: a stepped tail piece (the planing step) with a raised ring, so the float ends are not bare grey cuts
    const tailZ = [-1.62, -1.5, -1.38, -1.25];
    c.addPair('trim', fuselage({
      stations: sponSec.stations(tailZ).map((s, i) => ({ ...s, rx: s.rx * (i === 0 ? 1.0 : 1.016), rt: (s.rt ?? 0) * (i === 0 ? 1.0 : 1.016), rb: (s.rb ?? 0) * (i === 0 ? 1.0 : 1.016) })),
      around: c.seg(18, 12), capEnd: true,
    }), spon, { code: TrimCode.CHROME });
    c.addPair('trim', tube({ path: sponSec.ring(-1.62, c.seg(18, 12), 0.006), radius: 0.016, radial: c.seg(6, 5), along: 1 }), spon, { code: TrimCode.CHROME });
    // chromed noses
    const noseZ = [-4.1, -4.0, -3.85, -3.65, -3.45];
    c.addPair('trim', fuselage({
      stations: sponSec.stations(noseZ).map((s) => ({ ...s, rx: s.rx * 1.014, rt: (s.rt ?? 0) * 1.014, rb: (s.rb ?? 0) * 1.014 })), around: c.seg(18, 12), capStart: true,
    }), spon, { code: TrimCode.CHROME });
    // swept pylons
    const pyl = wing({
      span: SPON_X - 0.05, rootChord: 0.95, tipChord: 0.75, sweep: 0.45, dihedral: -0.07, curve: -0.03, thickness: 0.12, tipThickness: 0.1,
      stations: c.seg(8, 6), half: c.seg(8, 6), z0: -3.175,
    });
    xf(pyl, { pos: [0.05, HINGE[1] - 0.02, 0] });
    c.addPair('paint', pyl, spon, { code: PaintCode.LIVERY });
    // sponson: vertical tail fin, plasma conduit along the deck, aft planing step ring
    {
      const fin = wing({ span: 0.3, rootChord: 0.62, tipChord: 0.26, sweep: 0.34, thickness: 0.07, tipThickness: 0.05, stations: c.seg(5, 4), half: c.seg(6, 5), z0: 0 });
      xf(fin, { rot: [0, 0, Math.PI / 2] });
      xf(fin, { pos: [SPON_X, 0.34, -1.85 - 0.0] });
      c.addPair('paint', fin, spon, { code: PaintCode.LIVERY });
    }
    c.addPair('emissive', tube({ path: sponSec.line([-3.3, -2.9, -2.5, -2.1, -1.8], Math.PI / 2, 0.003), radius: 0.011, radial: c.seg(5, 4), along: 2 }), spon, { code: EmissiveCode.RAMP, aux: [0.25, 2.3] });
    c.addPair('emissive', tube({
      path: [[0.1, HINGE[1] + 0.052, -3.0], [0.9, HINGE[1] + 0.03, -2.85], [SPON_X - 0.1, HINGE[1] - 0.07, -2.75]], radius: 0.009, radial: 4, along: c.seg(3, 2),
    }), spon, { code: EmissiveCode.RAMP, aux: [0.25, 2.3] });

    // nav lights on the extremities (always on)
    c.addPair('emissive', ellipsoid(0.028, 0.028, 0.05, 6, { pos: [SPON_X, 0.65, -1.5] }), spon, { code: EmissiveCode.STEADY, aux: [2.5, 0] });
    c.addMirrored('emissive', ellipsoid(0.026, 0.026, 0.05, 6, { pos: [1.72, STAB_Y - 0.105 + 0.29, 3.5 + 0.35] }), { part: stab, code: EmissiveCode.STEADY, aux: [2.5, 0] });

    // hinge barrels (fixed) at the fuselage flank
    c.addMirrored('trim', capsuleZ(0.115, 1.3, c.seg(10, 8), { pos: HINGE }), { code: TrimCode.CHROME });

    // ───────── collar + iris petals ─────────
    const Z_COL0 = 3.35;
    const Z_COL1 = 3.99;
    c.add('trim', lathe({ profile: ringProfile(Z_COL0, Z_COL1, 0.632, 0.662, 0.012), segs: c.seg(30, 22), center: [0, POD_Y, 0] }), { part: collar, code: TrimCode.CHROME });
    c.add('trim', torusZ(0.625, 0.04, c.seg(6, 5), c.seg(30, 22), { pos: [0, POD_Y, Z_COL1 - 0.01] }), { part: collar, code: TrimCode.CHROME });
    c.add('emissive', torusZ(0.666, 0.007, 4, c.seg(30, 22), { pos: [0, POD_Y, Z_COL0 + 0.14] }), { part: collar, code: EmissiveCode.RAMP, aux: [0.3, 2.4] });

    const R_H = 0.625;
    const R_T = 0.16;
    const Z_H = Z_COL1 - 0.01;
    const LZ = 0.62;
    const N_PET = 12;
    const OPEN = 1.1; // net ~ +23 deg outward of the axis from a 40 deg closed lean: a blossom cone, not a flat star
    const groups: PartId[] = [];
    for (let g = 0; g < 6; g++) {
      const phiC = Math.PI / 6 + (g * Math.PI) / 3; // centre angle of this pair
      const pivot: V3 = [R_H * Math.cos(phiC), POD_Y + R_H * Math.sin(phiC), Z_H];
      const axis: V3 = [-Math.sin(phiC), Math.cos(phiC), 0];
      groups.push(c.part({ name: `iris${g}`, parent: collar, pivot, axis, angle: OPEN, window: [0.46 + 0.045 * g, 0.78 + 0.044 * g], ease: 'out' }));
    }
    for (let k = 0; k < N_PET; k++) {
      const part = groups[k >> 1];
      const phi = Math.PI / 12 + (k * Math.PI) / 6;
      const under = (k & 1) === 1; // every other petal is the inner (shorter, heat-tinted) layer
      const lz = under ? LZ * 0.9 : LZ;
      const rt = under ? R_T + 0.05 : R_T;
      const off = under ? -0.034 : 0;
      c.add('trim', petalGrid(c, phi, Z_H, POD_Y, R_H, rt, lz, off, false), { part, code: under ? TrimCode.TITANIUM : TrimCode.CHROME });
      c.add('emissive', petalGrid(c, phi, Z_H, POD_Y, R_H, rt, lz, off, true), { part, code: EmissiveCode.RAMP, aux: [0.3, 2.4] });
    }

    // plume: rides the collar so it follows the telescoping shroud
    c.nozzle({ pos: [0, POD_Y, 4.5], part: collar, radius: 0.62, length: 8.5, shock: 9 });

    // ───────── anchors ─────────
    c.sternAnchor([0, 0.05, 4.0]);
    c.chines([-SPON_X, 0.0, -3.5], [SPON_X, 0.0, -3.5]);
    c.cockpit([0, 1.55, -2.3]);
  },
};

// ───────────────────────────── iris petal ─────────────────────────────

/**
 * One curved petal of the iris: a thin lens-section shell that follows a cone (hinge radius -> tip radius) and spirals
 * a little around the axis like a camera blade. Built in the stowed (closed) pose, centred on angle `phi`.
 * `seam` returns instead the glowing conduit that runs along the petal's inner face.
 */
function petalGrid(c: CraftBuilder, phi: number, zh: number, cy: number, rh: number, rt: number, lz: number, radialOff: number, seam: boolean): THREE.BufferGeometry {
  const M = c.seg(7, 6);
  const K = c.seg(6, 5);
  const half = 0.292; // half-angle at the hinge (rad); > pi/12 so neighbours overlap
  const halfTip = 0.44; // flares wider toward the tip so the open petals read as blades, not needles
  const spiral = 0.34;
  const bulge = 0.035;
  const t0 = 0.026;
  if (seam) {
    const path: V3[] = [];
    const rows = c.seg(5, 5);
    for (let i = 0; i < rows; i++) {
      const u = (i / (rows - 1)) * 0.96;
      const r = rh + (rt - rh) * u - bulge * Math.sin(Math.PI * u) + radialOff - (t0 * (1 - 0.6 * u)) * 0.5 - 0.004;
      const a = phi + spiral * u;
      path.push([Math.cos(a) * r, cy + Math.sin(a) * r, zh + lz * u + 0.01]);
    }
    return tube({ path, radius: 0.008, radial: c.seg(3, 4), along: 1, capEnd: true });
  }
  const N = 2 * K - 2;
  const P = new Float32Array(M * N * 3);
  for (let i = 0; i < M; i++) {
    const u = i / (M - 1);
    const rc = rh + (rt - rh) * u - bulge * Math.sin(Math.PI * u) + radialOff;
    const hw = half + (halfTip - half) * u;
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
