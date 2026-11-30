/**
 * 05 TRIDENT ZERO: wide offshore tunnel catamaran riding its own ground-effect cushion.
 * Morph (spec): twin needle sponsons hydraulically widen laterally by 0.55 m (0.275 m each side) to expand the air tunnel;
 * triple centre plasma nozzles lift vertically.
 *
 * Layout (rest pose): two long creased needle sponsons at x = +-SP_X (outer rail edge = +-1.80 m = half the stowed beam), a
 * central fighter-fuselage pod (needle nose, smoked canopy well forward, tall rear cowl) and a cambered bridging deck that
 * slides with each sponson and tucks into the pod, so widening exposes more inner sponson wall and a wider glowing tunnel.
 * Cross-arm rams (sleeve on the pod, chrome rod on the sponson) telescope with the widening. Three plasma barrels lie on the
 * cowl tail and lift on pistons between gold foil heat-shield fences that hinge open.
 */
import * as THREE from 'three/webgpu';
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import { canopy, conduit, ledBar } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { gridToGeometry, mirrorX, xf, xfMatrix } from '../kit/grid';
import { ROOT } from '../kit/rig';
import { cylinderZ, ellipsoid, lathe, pillow, plate, tube, wing } from '../kit/shapes';
import { fnOf, type Knots, type V3 } from '../kit/spline';
import type { CraftDef } from './CraftDef';
import { mirrorRing, ringLoft, type RingPoint } from './trident.loft';

/** Sponson axis (starboard). Outer spray-rail edge = SP_X + 0.35 + 0.07 = 1.80 m = half the stowed beam. */
const SP_X = 1.38;
/** Each sponson slides this far outward at morph = 1 (total widening 0.55 m). */
const WIDEN = 0.275;

// ───────────── sponson table: [z, wo, wi, top, keel, chine] (local frame, +x outer) ─────────────
const SPZ0 = -4.7;
const SPLEN = 9.34;
const SPT: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
  [-4.70, 0.010, 0.008, 0.50, 0.44, 0.46],
  [-4.42, 0.060, 0.048, 0.58, 0.30, 0.40],
  [-3.80, 0.136, 0.104, 0.70, 0.02, 0.30],
  [-3.00, 0.216, 0.164, 0.80, -0.25, 0.26],
  [-2.00, 0.288, 0.228, 0.83, -0.42, 0.24],
  [-0.80, 0.336, 0.268, 0.79, -0.50, 0.22],
  [0.60, 0.350, 0.278, 0.77, -0.52, 0.22],
  [2.00, 0.318, 0.252, 0.79, -0.30, 0.25],
  [3.40, 0.268, 0.212, 0.83, 0.00, 0.31],
  [4.40, 0.228, 0.180, 0.86, 0.24, 0.46],
  [4.64, 0.216, 0.170, 0.85, 0.32, 0.52],
];
const spT = (z: number): number => (z - SPZ0) / SPLEN;
const spK = (f: (r: (typeof SPT)[number]) => number): Knots => SPT.map((r) => [spT(r[0]), f(r)] as const);
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Starboard sponson ring (full, closed): ridge, outer shoulder, outer topside, outer chine, keel, inner chine, inner wall, inner top edge. */
function sponsonRing(): RingPoint[] {
  const shY = (r: (typeof SPT)[number]): number => r[3] - 0.07 * clamp01(r[1] / 0.3);
  const inY = (r: (typeof SPT)[number]): number => r[3] - 0.05 * clamp01(r[2] / 0.3);
  return [
    { x: 0.02, y: spK((r) => r[3]), sharp: true },
    { x: spK((r) => 0.7 * r[1]), y: spK(shY), sharp: true },
    { x: spK((r) => 0.97 * r[1]), y: spK((r) => r[5] + 0.5 * (shY(r) - r[5])) },
    { x: spK((r) => r[1]), y: spK((r) => r[5]), sharp: true },
    { x: 0, y: spK((r) => r[4]), sharp: true },
    { x: spK((r) => -r[2]), y: spK((r) => r[5]), sharp: true },
    { x: spK((r) => -r[2]), y: spK((r) => r[5] + 0.55 * (inY(r) - r[5])) },
    { x: spK((r) => -0.8 * r[2]), y: spK(inY), sharp: true },
  ];
}

/** Local x of the sponson outer chine / inner wall at z (for rails and conduits). */
const woAt = (z: number): number => fnOf(spK((r) => r[1]))(spT(z));
const wiAt = (z: number): number => fnOf(spK((r) => r[2]))(spT(z));
const chAt = (z: number): number => fnOf(spK((r) => r[5]))(spT(z));
/** Height of the inner top edge (where the tunnel wall meets the deck line). */
const inTopAt = (z: number): number => fnOf(spK((r) => r[3] - 0.05 * clamp01(r[2] / 0.3)))(spT(z));

// ───────────── bridging deck planform (wing(): root at the sponson, tip tucked inside the pod) ─────────────
const DECK = { span: 1.5, rc: 3.0, tc: 4.2, sweep: -1.2, z0: 0.0, th0: 0.055, th1: 0.042, camber: 0.015, dih: 0.1, curve: 0.1, x0: SP_X + 0.16, y0: 0.5 };
/** Deck surface height (starboard side, rest pose) at world x, z: upper or lower surface; null outside the planform. */
function deckY(x: number, z: number, upper: boolean): number | null {
  const s = (DECK.x0 - x) / DECK.span;
  if (s < 0 || s > 1) return null;
  const chord = DECK.rc + (DECK.tc - DECK.rc) * s;
  const le = DECK.z0 + DECK.sweep * s;
  const cc = (z - le) / chord;
  if (cc < 0 || cc > 1) return null;
  const thick = (DECK.th0 + (DECK.th1 - DECK.th0) * s) * chord * Math.sqrt(Math.max(0, 1 - Math.pow(s, 8)));
  const yt = 5 * thick * (0.2969 * Math.sqrt(cc) - 0.126 * cc - 0.3516 * cc * cc + 0.2843 * cc ** 3 - 0.1036 * cc ** 4);
  const yc = DECK.camber * chord * 4 * cc * (1 - cc);
  return DECK.y0 + DECK.dih * s + DECK.curve * s * s + yc + (upper ? yt : -yt);
}
const deckLE = (s: number): V3 => [DECK.x0 - DECK.span * s, DECK.y0 + DECK.dih * s + DECK.curve * s * s, DECK.z0 + DECK.sweep * s];

// ───────────── pod table: [z, halfwidth, deckCentre, gunwale, chine, belly] ─────────────
const PDZ0 = -3.95;
const PDLEN = 8.53;
const PDT: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
  [-3.95, 0.015, 0.66, 0.62, 0.58, 0.62],
  [-3.55, 0.17, 0.74, 0.68, 0.60, 0.66],
  [-2.90, 0.33, 0.88, 0.76, 0.60, 0.66],
  [-2.00, 0.48, 0.99, 0.80, 0.58, 0.66],
  [-0.80, 0.56, 1.01, 0.82, 0.56, 0.66],
  [0.80, 0.56, 1.01, 0.82, 0.56, 0.66],
  [1.90, 0.62, 1.10, 0.90, 0.56, 0.66],
  [2.70, 0.74, 1.52, 1.16, 0.56, 0.68],
  [3.40, 0.80, 1.34, 1.22, 0.56, 0.68],
  [3.90, 0.82, 1.12, 1.20, 0.54, 0.66],
  [4.30, 0.82, 1.06, 1.14, 0.54, 0.64],
  [4.58, 0.80, 1.04, 1.10, 0.54, 0.62],
];
const pdT = (z: number): number => (z - PDZ0) / PDLEN;
const pdK = (f: (r: (typeof PDT)[number]) => number): Knots => PDT.map((r) => [pdT(r[0]), f(r)] as const);

function podRing(): RingPoint[] {
  return mirrorRing([
    { x: 0, y: pdK((r) => r[2]), sharp: true },
    { x: pdK((r) => 0.5 * r[1]), y: pdK((r) => Math.min(0.5 * (r[2] + r[3]) + 0.05, r[2] - 0.03)) },
    { x: pdK((r) => r[1]), y: pdK((r) => r[3]), sharp: true },
    { x: pdK((r) => 0.74 * r[1]), y: pdK((r) => r[4]), sharp: true },
    { x: 0, y: pdK((r) => r[5]), sharp: true },
  ]);
}

/**
 * Plasma bell: like the kit's nozzleBell, but the throat is a RAMP emissive (dark at rest, ignites with the morph) instead of an
 * always-white HOT disc, and the shell is gunmetal. Registers the nozzle anchor + Overdrive plume through c.nozzle.
 */
function plasmaBell(c: CraftBuilder, o: { at: V3; radius: number; length: number; part: number; plumeLength: number; shock: number }): void {
  const [x, y, z] = o.at;
  const r = o.radius;
  const len = o.length;
  const segs = c.seg(16, 10);
  const center: V3 = [x, y, z];
  c.add('trim', lathe({
    profile: [[-len, r * 0.78], [-len * 0.7, r * 0.7], [-len * 0.35, r * 0.8], [-len * 0.08, r * 0.97], [0, r * 1.04, true], [0.012, r * 0.98, true]],
    segs, capEnd: false, center,
  }), { part: o.part, code: TrimCode.GUNMETAL });
  c.add('trim', lathe({
    profile: [[-len * 0.98, r * 0.5], [-len * 0.6, r * 0.62], [-len * 0.2, r * 0.82], [0, r * 0.95]], segs, flip: true, center,
  }), { part: o.part, code: TrimCode.WARM_STEEL });
  c.add('emissive', lathe({ profile: [[-len * 0.62, r * 0.01], [-len * 0.62, r * 0.52]], segs: c.seg(14, 8), center }), { part: o.part, code: EmissiveCode.RAMP, aux: [0.04, 7] });
  c.nozzle({ pos: o.at, part: o.part, radius: o.radius * 0.92, length: o.plumeLength, shock: o.shock, dir: [0, 0, 1] });
}

export const tridentCraft: CraftDef = {
  build(c: CraftBuilder): void {
    const L = c.L; // 9.4
    const zs = L / 2;

    // ───────── rig parts (9 morph parts; root = pod / cowl / ram sleeves) ─────────
    // Sponsons widen first on hydraulic rams; winglets and heat-shield fences follow; the plasma barrels lift last, middle highest.
    const sponson = c.pair({ name: 'sponson', pivot: [SP_X, 0.4, 0], slide: [WIDEN, 0, 0], window: [0, 0.58], ease: 'smooth' });
    const wlet = c.pair({ name: 'winglet', pivot: [SP_X + 0.17, 0.74, 3.2], axis: [0, 0, 1], angle: -0.76, window: [0.2, 0.62], ease: 'out', parentPair: sponson });
    const shield = c.pair({ name: 'shield', pivot: [0.8, 1.1, 3.9], axis: [0, 0, 1], angle: -1.05, slide: [0.04, 0.0, 0], window: [0.3, 0.74], ease: 'smooth' });
    const nozSide = c.pair({ name: 'nozzle', pivot: [0.56, 1.2, 3.5], axis: [1, 0, 0], angle: -0.42, slide: [0, 0.34, 0.04], window: [0.42, 0.92], ease: 'smooth' });
    const nozMid = c.part({ name: 'nozzleC', pivot: [0, 1.3, 3.5], axis: [1, 0, 0], angle: -0.5, slide: [0, 0.46, 0.06], window: [0.5, 1.0], ease: 'smooth' });

    // ───────── sponsons: creased needle hulls (flat tunnel wall, tumblehome topsides, V keel) ─────────
    {
      const body = ringLoft({
        z0: SPZ0, length: SPLEN, ring: sponsonRing(), stations: c.seg(30, 24), spans: [1, 2, 2, 1, 1, 2, 2, 2], capEnd: true,
      });
      xf(body, { pos: [SP_X, 0, 0] });
      c.addPair('paint', body, sponson, { code: PaintCode.LIVERY });

      // chrome spray-rail blade along the outer chine (flat strake, 7 cm proud of the hull, tapering out aft)
      const rn = c.seg(14, 10);
      const rz = Array.from({ length: rn }, (_, i) => -3.7 + (i / (rn - 1)) * 6.9);
      const outline: [number, number][] = [];
      for (const z of rz) outline.push([woAt(z) - 0.02, z]);
      for (let i = rz.length - 1; i >= 0; i--) outline.push([woAt(rz[i]) + 0.07 * clamp01((rz[i] + 3.8) / 1.0) * clamp01((3.3 - rz[i]) / 0.7), rz[i]]);
      const rail = plate({ outline, thickness: 0.03, bevel: 0.01, bevelSegs: 1, curveSegs: 1 });
      xf(rail, { pos: [SP_X, 0.23, 0] });
      c.addPair('trim', rail, sponson, { code: TrimCode.CHROME });

      // dark gunmetal tunnel liner on the inner wall: contrast against the bright outer paint so the opening gap reads, and a
      // dark ground for the glow conduits (flat vertical strip, normal facing the tunnel)
      {
        const lz = Array.from({ length: c.seg(16, 12) }, (_, i) => -2.4 + (i / (c.seg(16, 12) - 1)) * 6.8);
        const P = new Float32Array(lz.length * 2 * 3);
        lz.forEach((z, i) => {
          const lo = chAt(z) + 0.04;
          const hi = chAt(z) + 0.55 * (inTopAt(z) - chAt(z));
          const x = SP_X - wiAt(z) - 0.012;
          P.set([x, lo, z, x, hi, z], i * 6);
        });
        c.addPair('trim', gridToGeometry(P, lz.length, 2), sponson, { code: TrimCode.GUNMETAL });
      }

      // glowing ground-effect conduits on the inner (tunnel) wall: three runs, white-hot at full morph
      const inner = (y: number): V3[] => rz.map((z) => [SP_X - wiAt(z) - 0.004, y, z] as V3);
      const tz = rz.filter((z) => z > -2.5);
      const innerT = (y: number): V3[] => tz.map((z) => [SP_X - wiAt(z) - 0.004, y, z] as V3);
      c.addPair('emissive', tube({ path: innerT(0.31), radius: 0.03, radial: c.seg(6, 5), along: 1 }), sponson, { code: EmissiveCode.RAMP, aux: [0.25, 7] });
      c.addPair('emissive', tube({ path: innerT(0.41), radius: 0.022, radial: c.seg(6, 5), along: 1 }), sponson, { code: EmissiveCode.RAMP, aux: [0.2, 6] });
      c.addPair('emissive', tube({ path: inner(0.66), radius: 0.014, radial: c.seg(6, 5), along: 1 }), sponson, { code: EmissiveCode.RAMP, aux: [0.2, 6] });

      // light-up tunnel floor: a glowing ground-effect cushion band hugging the foot of the inner wall (travels with the sponson,
      // so the dark water between it and the pod visibly opens up as the tunnel widens)
      const fz = Array.from({ length: c.seg(12, 9) }, (_, i) => -0.9 + (i / (c.seg(12, 9) - 1)) * 5.1);
      const band: [number, number][] = [];
      for (const z of fz) band.push([-0.82 * wiAt(z) - 0.02, z]);
      for (let i = fz.length - 1; i >= 0; i--) band.push([-0.82 * wiAt(fz[i]) - 0.02 - 0.46 * clamp01((4.3 - fz[i]) / 0.8) * clamp01((fz[i] + 0.9) / 0.5), fz[i]]);
      const floor = plate({ outline: band, thickness: 0.014, bevel: 0.004, bevelSegs: 1, curveSegs: 1 });
      xf(floor, { pos: [SP_X, 0.085, 0] });
      c.addPair('emissive', floor, sponson, { code: EmissiveCode.RAMP, aux: [0.1, 1.8] });
    }

    // bow position lights on the sponson ridges
    c.addPair('emissive', ellipsoid(0.035, 0.035, 0.05, 6, { pos: [SP_X + 0.02, 0.6, -4.3] }), sponson, { code: EmissiveCode.STEADY, aux: [3, 0] });

    // sponson transom: gold foil heat-shield plate + glowing diffuser slit
    {
      const g = pillow(0.28, 0.26, 0.03, 0.2, 2, { pos: [SP_X + 0.02, 0.58, 4.64 + 0.01] });
      c.addPair('trim', g, sponson, { code: TrimCode.GOLD });
      for (const k of [-1, 0, 1]) {
        c.addPair('trim', pillow(0.025, 0.2, 0.02, 0.2, 2, { pos: [SP_X + 0.02 + k * 0.08, 0.58, 4.64 + 0.026] }), sponson, { code: TrimCode.MATTE });
      }
      const e = pillow(0.26, 0.028, 0.03, 0.7, 3, { pos: [SP_X + 0.02, 0.76, 4.64 + 0.01] });
      c.addPair('emissive', e, sponson, { code: EmissiveCode.RAMP, aux: [0.3, 4.5] });
    }

    // ───────── bridging deck: cambered, arched airfoil slab that slides with each sponson and tucks into the pod ─────────
    {
      const deck = mirrorX(wing({
        span: DECK.span, rootChord: DECK.rc, tipChord: DECK.tc, sweep: DECK.sweep, z0: DECK.z0, thickness: DECK.th0, tipThickness: DECK.th1,
        camber: DECK.camber, dihedral: DECK.dih, curve: DECK.curve, stations: c.seg(7, 6), half: c.seg(9, 7), roundTip: true,
      }));
      xf(deck, { pos: [DECK.x0, DECK.y0, 0] });
      c.addPair('paint', deck, sponson, { code: PaintCode.LIVERY });
      // chrome leading-edge strip
      const le: V3[] = [];
      for (let i = 0; i <= 8; i++) { const p = deckLE(0.04 + (i / 8) * 0.7); le.push([p[0], p[1] + 0.004, p[2] + 0.012]); }
      c.addPair('trim', tube({ path: le, radius: 0.016, radial: c.seg(8, 6), along: 2 }), sponson, { code: TrimCode.CHROME });
      // glowing ground-effect conduits under the deck (visible through the tunnel, ignite with the morph)
      for (const x of [1.05, 0.78]) {
        const path: V3[] = [];
        for (let z = 0.5; z <= 2.7; z += 0.3) { const y = deckY(x, z, false); if (y !== null) path.push([x, y - 0.006, z]); }
        if (path.length > 2) c.addPair('emissive', tube({ path, radius: 0.016, radial: c.seg(6, 5), along: 2 }), sponson, { code: EmissiveCode.RAMP, aux: [0.2, 4.5] });
      }
    }

    // ───────── central pod: faceted fighter fuselage, needle nose, tall rear cowl ─────────
    c.add('paint', ringLoft({
      z0: PDZ0, length: PDLEN, ring: podRing(), stations: c.seg(34, 26), spans: [1, 2, 1, 1, 1, 1, 2, 1], capEnd: true,
    }), { code: PaintCode.LIVERY });
    canopy(c, { at: [0, 1.0, -1.55], length: 2.2, width: 0.78, height: 0.5, rake: 0.7 });

    // ───────── cross-arm rams: carbon sleeve on the pod, chrome rod on the sponson (telescopes by WIDEN) ─────────
    for (const [z, y] of [[-1.9, 0.64], [4.0, 0.6]] as const) {
      for (const sx of [1, -1] as const) {
        const sp = sx > 0 ? sponson.R : sponson.L;
        c.add('trim', cylinderZ(0.13, 0.13, 0.9, c.seg(12, 8), true, { rot: [0, sx * Math.PI / 2, 0], pos: [0, y, z] }), { code: TrimCode.GUNMETAL });
        c.add('trim', cylinderZ(0.19, 0.19, 0.08, c.seg(14, 10), true, { rot: [0, Math.PI / 2, 0], pos: [sx * 0.46, y, z] }), { code: TrimCode.TITANIUM });
        c.add('trim', pillow(0.12, 0.3, 0.34, 0.5, 3, { pos: [sx * (SP_X - wiAt(z) + 0.01), y, z] }), { part: sp, code: TrimCode.CHROME });
        c.add('trim', cylinderZ(0.088, 0.088, 1.1, c.seg(10, 8), true, { rot: [0, sx * Math.PI / 2, 0], pos: [sx * 0.4, y, z] }), { part: sp, code: TrimCode.CHROME });
      }
    }

    // ───────── rear: LED bar, nozzle cluster ─────────
    ledBar(c, { at: [0, 0.74, 4.58 + 0.004], width: 1.1, height: 0.06, curve: 0 });

    const barrels: { x: number; y: number; r: number; part: number; plume: number }[] = [
      { x: 0.56, y: 1.2, r: 0.19, part: nozSide.R, plume: 5.2 },
      { x: -0.56, y: 1.2, r: 0.19, part: nozSide.L, plume: 5.2 },
      { x: 0, y: 1.3, r: 0.22, part: nozMid, plume: 6.4 },
    ];
    for (const b of barrels) {
      c.add('trim', lathe({
        profile: [[3.3, b.r * 0.76], [3.55, b.r * 0.82], [4.2, b.r * 0.8]], segs: c.seg(16, 10), center: [b.x, b.y, 0], capStart: true,
      }), { part: b.part, code: TrimCode.GUNMETAL });
      c.add('trim', lathe({
        profile: [[3.58, b.r * 0.86], [3.62, b.r * 0.9, true], [4.1, b.r * 0.9, true], [4.14, b.r * 0.84]], segs: c.seg(16, 10), center: [b.x, b.y, 0],
      }), { part: b.part, code: TrimCode.GOLD });
      plasmaBell(c, { at: [b.x, b.y, zs + 0.18], radius: b.r, length: 0.55, part: b.part, plumeLength: b.plume, shock: 5 });

      // two hydraulic pistons per barrel. The carbon sleeves stand on the cowl hidden inside the barrel at rest; the chrome rods ride
      // the barrel and are authored so that they come out exactly VERTICAL in the deployed pose (rest pose is solved with the rig matrix).
      c.rig.evaluate(1, 0, 0, 0);
      const mDep = c.rig.matrices[b.part].clone();
      c.rig.evaluate(0, 0, 0, 0);
      const mInv = mDep.clone().invert();
      for (const zr of [3.62, 4.14]) {
        const top = new THREE.Vector3(b.x, b.y, zr);
        const dep = top.clone().applyMatrix4(mDep);
        const sleeveTop = b.y + 0.13;
        c.add('trim', tube({ path: [[dep.x, b.y - 0.62, dep.z], [dep.x, sleeveTop, dep.z]], radius: 0.085, radial: c.seg(10, 8), along: 1, capEnd: true }), { code: TrimCode.GUNMETAL });
        c.add('trim', cylinderZ(0.1, 0.1, 0.05, c.seg(12, 9), true, { rot: [Math.PI / 2, 0, 0], pos: [dep.x, sleeveTop, dep.z] }), { code: TrimCode.TITANIUM });
        const bot = new THREE.Vector3(dep.x, sleeveTop - 0.07, dep.z).applyMatrix4(mInv);
        c.add('trim', tube({ path: [[top.x, top.y, top.z], [bot.x, bot.y, bot.z]], radius: 0.05, radial: c.seg(8, 6), along: 1, capEnd: true }), { part: b.part, code: TrimCode.CHROME });
      }
    }

    // ───────── gold foil heat-shield tail fins flanking the barrels (hinge outward as they lift) ─────────
    {
      const fence = wing({ span: 0.64, rootChord: 1.56, tipChord: 0.52, sweep: 1.04, thickness: 0.04, tipThickness: 0.03, stations: 5, half: 5, flat: true });
      xf(fence, { rot: [0, 0, Math.PI / 2], pos: [0.8, 1.1, 3.0] });
      // gold paint body (GLOW stays gold in every livery; a full mirror-gold slab blows out to cream against the sky once it is splayed open) with carbon ribs and
      // a gold-foil leading-edge blade
      c.addPair('paint', fence, shield, { code: PaintCode.GLOW });
      for (const h of [0.14, 0.3, 0.46]) {
        const zl = 3.0 + 1.04 * (h / 0.64);
        c.addPair('trim', pillow(0.012, 0.022, 4.56 - zl - 0.14, 0.4, 2, { pos: [0.8 + 0.03, 1.1 + h, (zl + 4.56) / 2 + 0.02] }), shield, { code: TrimCode.CARBON });
      }
      c.addPair('trim', tube({ path: [[0.8, 1.1, 3.0], [0.8, 1.42, 3.52], [0.8, 1.74, 4.04]], radius: 0.014, radial: c.seg(6, 5), along: 2, capEnd: true }), shield, { code: TrimCode.GOLD });
      // chrome hinge pin along the fence base (sits on the hinge axis, so it only turns in place)
      c.addPair('trim', tube({ path: [[0.8, 1.1, 3.05], [0.8, 1.1, 4.5]], radius: 0.032, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), shield, { code: TrimCode.CHROME });
      if (c.hero) {
        for (let z = 3.25; z < 4.4; z += 0.23) {
          c.addPair('trim', ellipsoid(0.014, 0.014, 0.014, 6, { pos: [0.826, 1.2, z] }), shield, { code: TrimCode.CHROME });
        }
      }
      // tail-fin tip position light
      c.addPair('emissive', ellipsoid(0.03, 0.03, 0.03, 6, { pos: [0.8, 1.72, 4.46] }), shield, { code: EmissiveCode.STEADY, aux: [3, 0] });
    }

    // ───────── sharp winglets on the sponson shoulders: crimson razor blades that tuck in over the deck and flare out ─────────
    {
      const T = { rot: [0, 0, Math.PI / 2 + 0.5] as V3, pos: [SP_X + 0.17, 0.74, 2.9] as V3 };
      const fin = wing({ span: 0.85, rootChord: 1.5, tipChord: 0.4, sweep: 1.05, thickness: 0.09, tipThickness: 0.05, stations: 5, half: 6 });
      xf(fin, T);
      c.addPair('paint', fin, wlet, { code: PaintCode.PRIMARY });
      // chrome leading-edge blade + glowing root strip
      const m = xfMatrix(T);
      const le = [0.02, 0.35, 0.7, 0.98].map((u) => new THREE.Vector3(0.85 * u, 0.012, 1.05 * u).applyMatrix4(m).toArray() as V3);
      c.addPair('trim', tube({ path: le, radius: 0.016, radial: c.seg(8, 6), along: 3, capEnd: true }), wlet, { code: TrimCode.CHROME });
      const root = [0.08, 0.32].map((u) => new THREE.Vector3(0.85 * u, 0.0, 1.05 * u + 0.55).applyMatrix4(m).toArray() as V3);
      c.addPair('emissive', tube({ path: root, radius: 0.016, radial: c.seg(6, 5), along: 2, capEnd: true }), wlet, { code: EmissiveCode.RAMP, aux: [0.3, 6] });
    }

    // flush dorsal engine ducts right behind the canopy: dark inset mouth with three glowing vanes (no protruding lip)
    for (const sx of [1, -1] as const) {
      const roll = -sx * 0.16;
      const mouth = plate({ outline: [[-0.075, -0.3], [0.075, -0.3], [0.1, 0.85], [-0.1, 0.85]], thickness: 0.022, bevel: 0.006, bevelSegs: 1, curveSegs: 1 });
      xf(mouth, { rot: [0, 0, roll], pos: [sx * 0.15, 0.985, 0] });
      c.add('trim', mouth, { code: TrimCode.MATTE });
      for (const k of [-1, 0, 1]) {
        const vane = pillow(0.012, 0.014, 1.0, 0.5, 2, { pos: [k * 0.04, 0.0, 0.28] });
        xf(vane, { rot: [0, 0, roll] });
        xf(vane, { pos: [sx * 0.15, 0.995, 0] });
        c.add('emissive', vane, { code: EmissiveCode.RAMP, aux: [0.3, 6] });
      }
    }
    // ground-effect conduits along the pod chines + needle probe on the nose
    for (const sx of [1, -1] as const) {
      const path: V3[] = [];
      for (let z = -2.7; z <= 3.9; z += 0.55) {
        const t = pdT(z);
        path.push([sx * 0.74 * fnOf(pdK((r) => r[1]))(t) + sx * 0.004, fnOf(pdK((r) => r[4]))(t) - 0.004, z]);
      }
      c.add('emissive', tube({ path, radius: 0.015, radial: c.seg(5, 4), along: 1, capStart: true, capEnd: true }), { code: EmissiveCode.RAMP, aux: [0.2, 5] });
    }
    c.add('trim', tube({ path: [[0, 0.665, -3.93], [0, 0.665, -4.45]], radius: [[0, 0.02], [1, 0.004]], radial: c.seg(8, 6), along: 2 }), { code: TrimCode.CHROME });

    // glowing conduits along the pod flanks
    for (const sx of [1, -1] as const) {
      conduit(c, [[sx * 0.5, 0.8, -1.6], [sx * 0.53, 0.82, 0.4], [sx * 0.6, 0.88, 2.2], [sx * 0.72, 0.94, 3.6]], 0.014, ROOT);
    }

    // anchors
    c.sternAnchor([0, 0.45, zs]);
    c.chines([-1.55, 0.0, -2.8], [1.55, 0.0, -2.8]);
    c.cockpit([0, 1.95, -2.85]);
  },
};
