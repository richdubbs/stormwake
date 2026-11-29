/**
 * 05 TRIDENT ZERO: wide offshore tunnel catamaran riding its own ground-effect cushion.
 * Morph (spec): twin needle sponsons hydraulically widen laterally by 0.55 m (0.275 m each side) to expand the air tunnel;
 * triple centre plasma nozzles lift vertically.
 *
 * Layout (rest pose): two long needle sponsons at x = +-1.37 (outer edge +-1.80 = spec beam 3.6), a central fuselage pod
 * (needle nose, smoked canopy well forward, tall rear cowl) and a cambered bridging deck that slides with each sponson and
 * tucks into the pod, so widening exposes more inner sponson wall and a wider glowing tunnel. Cross-arm rams (sleeve on the
 * pod, chrome rod on the sponson) telescope with the widening. Three plasma barrels lie on the cowl tail and lift on pistons.
 */
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import { canopy, conduit, ledBar, nozzleBell } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { mirrorX, xf } from '../kit/grid';
import { ROOT } from '../kit/rig';
import { cylinderZ, fuselage, lathe, plate, tube, wing } from '../kit/shapes';
import type { V3 } from '../kit/spline';
import type { CraftDef } from './CraftDef';
import { sponsonBody, sponsonEdgeX, sponsonT, type SponsonStation } from './trident.loft';

/** Sponson axis (starboard); outer edge = SP_X + max(wo) = 1.80 m = half the stowed beam. */
const SP_X = 1.37;
/** Each sponson slides this far outward at morph = 1 (total widening 0.55 m). */
const WIDEN = 0.275;

/** Starboard sponson stations in the sponson's local frame (x = 0 is its axis; -x faces the tunnel). */
const SPONSON: SponsonStation[] = [
  { z: -4.70, cy: 0.40, ht: 0.03, hb: 0.03, wi: 0.012, wo: 0.012 },
  { z: -4.42, cy: 0.43, ht: 0.10, hb: 0.17, wi: 0.07, wo: 0.085, nti: 2.4, nto: 2.4, nbi: 1.5, nbo: 1.5 },
  { z: -3.80, cy: 0.45, ht: 0.19, hb: 0.46, wi: 0.17, wo: 0.20, nti: 2.6, nto: 2.6, nbi: 1.5, nbo: 1.5 },
  { z: -3.00, cy: 0.45, ht: 0.27, hb: 0.72, wi: 0.25, wo: 0.31, nti: 3.0, nto: 2.8, nbi: 1.6, nbo: 1.6, flare: 0.02 },
  { z: -2.00, cy: 0.44, ht: 0.34, hb: 0.88, wi: 0.31, wo: 0.39, nti: 3.4, nto: 3.0, nbi: 1.7, nbo: 1.7, flare: 0.03 },
  { z: -0.80, cy: 0.43, ht: 0.37, hb: 0.92, wi: 0.34, wo: 0.43, nti: 3.6, nto: 3.0, nbi: 1.8, nbo: 1.7, flare: 0.04 },
  { z: 0.60, cy: 0.43, ht: 0.38, hb: 0.94, wi: 0.35, wo: 0.43, nti: 3.6, nto: 3.0, nbi: 1.8, nbo: 1.7, flare: 0.04 },
  { z: 2.00, cy: 0.42, ht: 0.37, hb: 0.94, wi: 0.35, wo: 0.43, nti: 3.6, nto: 3.0, nbi: 1.8, nbo: 1.7, flare: 0.04 },
  { z: 3.40, cy: 0.41, ht: 0.35, hb: 0.92, wi: 0.33, wo: 0.41, nti: 3.6, nto: 3.0, nbi: 1.8, nbo: 1.7, flare: 0.03 },
  { z: 4.40, cy: 0.40, ht: 0.32, hb: 0.88, wi: 0.30, wo: 0.37, nti: 3.4, nto: 3.0, nbi: 1.8, nbo: 1.7, flare: 0.02 },
  { z: 4.64, cy: 0.40, ht: 0.30, hb: 0.86, wi: 0.29, wo: 0.36, nti: 3.4, nto: 3.0, nbi: 1.8, nbo: 1.7, flare: 0.02 },
];

export const tridentCraft: CraftDef = {
  build(c: CraftBuilder): void {
    const L = c.L; // 9.4
    const zs = L / 2;

    // ───────── rig parts (9 morph parts, root = pod / cowl / rams' sleeves) ─────────
    // Sponsons widen first (hydraulic cross-arm rams), the lip flaps and heat shields follow, plasma barrels lift last.
    const sponson = c.pair({ name: 'sponson', pivot: [SP_X, 0.4, 0], slide: [WIDEN, 0, 0], window: [0, 0.58], ease: 'smooth' });
    const lip = c.pair({ name: 'lip', pivot: [0.7, 0.8, -1.05], axis: [1, 0, 0], angle: 0.5, window: [0.18, 0.55], ease: 'out', parentPair: sponson });
    const shield = c.pair({ name: 'shield', pivot: [0.8, 0.66, 3.8], axis: [0, 0, 1], angle: -1.05, slide: [0.05, 0.04, 0], window: [0.3, 0.74], ease: 'smooth' });
    const nozSide = c.pair({ name: 'nozzle', pivot: [0.56, 1.04, 3.35], axis: [1, 0, 0], angle: -0.3, slide: [0, 0.36, 0.06], window: [0.42, 0.92], ease: 'smooth' });
    const nozMid = c.part({ name: 'nozzleC', pivot: [0, 1.12, 3.35], axis: [1, 0, 0], angle: -0.44, slide: [0, 0.64, 0.08], window: [0.5, 1.0], ease: 'smooth' });

    // ───────── sponsons: asymmetric needle hulls (flat tunnel wall, flared outer wall, deep-V keel) ─────────
    {
      const body = sponsonBody({ stations: SPONSON, around: c.seg(20, 16), subdivide: c.hero ? 2 : 1, capEnd: true });
      xf(body, { pos: [SP_X, 0, 0] });
      c.addPair('paint', body, sponson, { code: PaintCode.LIVERY });

      // chrome spray rails on the outer chine, gold foil heat-shield strip at the stern shoulder
      const zs2 = Array.from({ length: c.seg(18, 12) }, (_, i) => -3.6 + (i / (c.seg(18, 12) - 1)) * 8.0);
      const railPath = (y: number, side: 1 | -1, dx = 0): V3[] => zs2.map((z) => {
        const t = sponsonT(SPONSON, z);
        return [SP_X + sponsonEdgeX(SPONSON, t, y, side) + dx * side, y, z] as V3;
      });
      c.addPair('trim', tube({ path: railPath(0.3, 1, 0.006), radius: 0.024, radial: c.seg(8, 6), along: 1 }), sponson, { code: TrimCode.CHROME });
      c.addPair('trim', tube({ path: railPath(0.66, 1, 0.004), radius: 0.016, radial: c.seg(6, 5), along: 1 }), sponson, { code: TrimCode.CHROME });
      // glowing ground-effect conduits on the inner (tunnel) wall: ignite with the morph
      const inner = (y: number): V3[] => zs2.map((z) => {
        const t = sponsonT(SPONSON, z);
        return [SP_X + sponsonEdgeX(SPONSON, t, y, -1) - 0.004, y, z] as V3;
      });
      c.addPair('emissive', tube({ path: inner(0.2), radius: 0.02, radial: c.seg(6, 5), along: 1 }), sponson, { code: EmissiveCode.RAMP, aux: [0.2, 4.5] });
      c.addPair('emissive', tube({ path: inner(0.5), radius: 0.014, radial: c.seg(6, 5), along: 1 }), sponson, { code: EmissiveCode.RAMP, aux: [0.2, 4.5] });
    }

    // ───────── bridging deck: cambered airfoil slab that slides with each sponson and tucks into the pod ─────────
    {
      const deck = mirrorX(wing({
        span: 1.3, rootChord: 4.9, tipChord: 5.9, sweep: -1.5, z0: -1.2, thickness: 0.045, tipThickness: 0.03, camber: 0.04,
        stations: c.seg(6, 5), half: c.seg(9, 7), roundTip: true,
      }));
      xf(deck, { pos: [SP_X + 0.1, 0.46, 0] });
      c.addPair('paint', deck, sponson, { code: PaintCode.SECONDARY });
    }

    // ───────── central pod: needle nose, canopy deck, tall rear cowl ─────────
    {
      const pod = fuselage({
        around: c.seg(22, 16), subdivide: c.hero ? 2 : 1, capEnd: true,
        stations: [
          { z: -3.95, cy: 0.72, rx: 0.02, rt: 0.02, rb: 0.02, n: 2 },
          { z: -3.55, cy: 0.72, rx: 0.17, rt: 0.12, rb: 0.10, n: 2.4 },
          { z: -2.90, cy: 0.73, rx: 0.31, rt: 0.22, rb: 0.17, n: 2.6 },
          { z: -2.00, cy: 0.74, rx: 0.44, rt: 0.28, rb: 0.24, n: 2.7 },
          { z: -0.80, cy: 0.76, rx: 0.50, rt: 0.30, rb: 0.28, n: 2.8 },
          { z: 0.80, cy: 0.78, rx: 0.50, rt: 0.30, rb: 0.27, n: 2.8 },
          { z: 2.00, cy: 0.84, rx: 0.56, rt: 0.38, rb: 0.28, n: 2.8 },
          { z: 2.90, cy: 0.92, rx: 0.66, rt: 0.46, rb: 0.30, n: 3.0 },
          { z: 3.70, cy: 0.90, rx: 0.76, rt: 0.36, rb: 0.34, n: 3.1 },
          { z: 4.30, cy: 0.86, rx: 0.78, rt: 0.24, rb: 0.32, n: 3.2 },
          { z: 4.58, cy: 0.84, rx: 0.76, rt: 0.20, rb: 0.30, n: 3.2 },
        ],
      });
      c.add('paint', pod, { code: PaintCode.LIVERY });
    }
    canopy(c, { at: [0, 0.99, -1.55], length: 2.2, width: 0.62, height: 0.5, rake: 0.7 });

    // ───────── cross-arm rams: carbon sleeve on the pod, chrome rod on the sponson (telescopes by WIDEN) ─────────
    for (const z of [2.0, 4.0]) {
      const y = z > 3 ? 0.46 : 0.5;
      for (const sx of [1, -1] as const) {
        const sp = sx > 0 ? sponson.R : sponson.L;
        c.add('trim', cylinderZ(0.075, 0.075, 0.6, c.seg(12, 8), true, { rot: [0, sx * Math.PI / 2, 0], pos: [0, y, z] }), { code: TrimCode.GUNMETAL });
        c.add('trim', cylinderZ(0.05, 0.05, 1.3, c.seg(10, 8), true, { rot: [0, sx * Math.PI / 2, 0], pos: [sx * 0.2, y, z] }), { part: sp, code: TrimCode.CHROME });
      }
    }

    // ───────── rear: LED bar, nozzle cluster ─────────
    ledBar(c, { at: [0, 0.68, 4.58 + 0.004], width: 1.2, height: 0.06, curve: 0.03 });

    const barrels: { x: number; y: number; r: number; part: number; plume: number }[] = [
      { x: 0.56, y: 1.04, r: 0.19, part: nozSide.R, plume: 5.2 },
      { x: -0.56, y: 1.04, r: 0.19, part: nozSide.L, plume: 5.2 },
      { x: 0, y: 1.12, r: 0.22, part: nozMid, plume: 6.4 },
    ];
    for (const b of barrels) {
      c.add('trim', lathe({
        profile: [[3.3, b.r * 0.76], [3.55, b.r * 0.82], [4.2, b.r * 0.8]], segs: c.seg(16, 10), center: [b.x, b.y, 0],
      }), { part: b.part, code: TrimCode.GUNMETAL });
      c.add('trim', lathe({
        profile: [[3.58, b.r * 0.86], [3.62, b.r * 0.9, true], [4.1, b.r * 0.9, true], [4.14, b.r * 0.84]], segs: c.seg(16, 10), center: [b.x, b.y, 0],
      }), { part: b.part, code: TrimCode.GOLD });
      nozzleBell(c, { at: [b.x, b.y, zs + 0.18], radius: b.r, length: 0.55, part: b.part, plumeLength: b.plume, shock: 5 });
      // lift piston: chrome rod rides the barrel, down into the cowl
      c.add('trim', tube({ path: [[b.x, b.y - 0.04, 4.0], [b.x, b.y - 0.7, 4.0]], radius: 0.032, radial: c.seg(8, 6), along: 1, capEnd: true }), { part: b.part, code: TrimCode.CHROME });
    }

    // ───────── gold foil heat-shield flank panels (hinge outward as the barrels lift) ─────────
    {
      const panel = plate({ outline: [[0, 3.1], [0.52, 3.55], [0.5, 4.5], [0, 4.58]], thickness: 0.05, bevel: 0.015, curveSegs: 4 });
      xf(panel, { rot: [0, 0, Math.PI / 2] });
      xf(panel, { pos: [0.83, 0.68, 0] });
      c.addPair('trim', panel, shield, { code: TrimCode.GOLD });
    }

    // ───────── sharp winglets on the sponson shoulders ─────────
    {
      const fin = wing({ span: 0.62, rootChord: 1.2, tipChord: 0.38, sweep: 0.8, thickness: 0.05, tipThickness: 0.03, stations: 4, half: 5, flat: true });
      xf(fin, { rot: [0, 0, Math.PI / 2 - 0.34], pos: [SP_X + 0.24, 0.72, 2.9] });
      c.addPair('paint', fin, sponson, { code: PaintCode.SECONDARY });
    }

    // lip flaps: carbon intake lids on the deck leading edge that tilt open
    {
      const lid = plate({ outline: [[0.2, -2.55], [1.05, -1.85], [1.4, -1.2], [1.4, -0.7], [0.2, -1.6]], thickness: 0.05, bevel: 0.012, curveSegs: 4 });
      xf(lid, { pos: [0, 0.74, 0] });
      c.addPair('paint', lid, lip, { code: PaintCode.PRIMARY });
      c.addPair('emissive', tube({ path: [[0.3, 0.66, -1.9], [1.0, 0.66, -1.5], [1.35, 0.66, -1.1]], radius: 0.02, radial: c.seg(6, 5), along: 2 }), sponson, { code: EmissiveCode.RAMP, aux: [0.2, 4.5] });
    }

    // glowing conduits along the pod sides
    for (const sx of [1, -1] as const) {
      conduit(c, [[sx * 0.5, 0.78, -1.6], [sx * 0.53, 0.8, 0.4], [sx * 0.6, 0.86, 2.2], [sx * 0.72, 0.92, 3.6]], 0.014, ROOT);
    }

    // anchors
    c.sternAnchor([0, 0.45, zs]);
    c.chines([-1.55, 0.0, -2.8], [1.55, 0.0, -2.8]);
    c.cockpit([0, 1.95, -2.85]);
  },
};
