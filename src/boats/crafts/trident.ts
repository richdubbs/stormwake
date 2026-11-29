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
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import { canopy, conduit, ledBar, nozzleBell, scoop } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { mirrorX, xf } from '../kit/grid';
import { ROOT } from '../kit/rig';
import { cylinderZ, lathe, pillow, plate, tube, wing } from '../kit/shapes';
import { fnOf, type Knots, type V3 } from '../kit/spline';
import type { CraftDef } from './CraftDef';
import { mirrorRing, ringLoft, type RingPoint } from './trident.loft';

/** Sponson axis (starboard). Outer spray-rail edge = SP_X + 0.44 + 0.07 = 1.80 m = half the stowed beam. */
const SP_X = 1.29;
/** Each sponson slides this far outward at morph = 1 (total widening 0.55 m). */
const WIDEN = 0.275;

// ───────────── sponson table: [z, wo, wi, top, keel, chine] (local frame, +x outer) ─────────────
const SPZ0 = -4.7;
const SPLEN = 9.34;
const SPT: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
  [-4.70, 0.012, 0.010, 0.50, 0.44, 0.46],
  [-4.42, 0.075, 0.060, 0.58, 0.30, 0.40],
  [-3.80, 0.170, 0.130, 0.70, 0.02, 0.30],
  [-3.00, 0.270, 0.205, 0.80, -0.25, 0.26],
  [-2.00, 0.360, 0.285, 0.83, -0.42, 0.24],
  [-0.80, 0.420, 0.335, 0.79, -0.50, 0.22],
  [0.60, 0.440, 0.350, 0.77, -0.52, 0.22],
  [2.00, 0.440, 0.350, 0.79, -0.52, 0.22],
  [3.40, 0.420, 0.335, 0.87, -0.50, 0.22],
  [4.40, 0.385, 0.305, 0.90, -0.46, 0.22],
  [4.64, 0.370, 0.295, 0.89, -0.45, 0.22],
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
const topAt = (z: number): number => fnOf(spK((r) => r[3]))(spT(z));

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

export const tridentCraft: CraftDef = {
  build(c: CraftBuilder): void {
    const L = c.L; // 9.4
    const zs = L / 2;

    // ───────── rig parts (9 morph parts; root = pod / cowl / ram sleeves) ─────────
    // Sponsons widen first on hydraulic rams; winglets and heat-shield fences follow; the plasma barrels lift last, middle highest.
    const sponson = c.pair({ name: 'sponson', pivot: [SP_X, 0.4, 0], slide: [WIDEN, 0, 0], window: [0, 0.58], ease: 'smooth' });
    const wlet = c.pair({ name: 'winglet', pivot: [SP_X + 0.24, 0.78, 3.2], axis: [0, 0, 1], angle: -0.66, window: [0.2, 0.62], ease: 'out', parentPair: sponson });
    const shield = c.pair({ name: 'shield', pivot: [0.8, 1.1, 3.9], axis: [0, 0, 1], angle: -1.05, slide: [0.04, 0.0, 0], window: [0.3, 0.74], ease: 'smooth' });
    const nozSide = c.pair({ name: 'nozzle', pivot: [0.56, 1.2, 3.35], axis: [1, 0, 0], angle: -0.4, slide: [0, 0.12, 0.03], window: [0.42, 0.92], ease: 'smooth' });
    const nozMid = c.part({ name: 'nozzleC', pivot: [0, 1.3, 3.35], axis: [1, 0, 0], angle: -0.62, slide: [0, 0.3, 0.05], window: [0.5, 1.0], ease: 'smooth' });

    // ───────── sponsons: creased needle hulls (flat tunnel wall, tumblehome topsides, V keel) ─────────
    {
      const body = ringLoft({
        z0: SPZ0, length: SPLEN, ring: sponsonRing(), stations: c.seg(30, 24), spans: [1, 2, 2, 1, 1, 2, 2, 2], capEnd: true,
      });
      xf(body, { pos: [SP_X, 0, 0] });
      c.addPair('paint', body, sponson, { code: PaintCode.LIVERY });

      // chrome spray-rail blade along the outer chine (flat strake, 7 cm proud of the hull)
      const rz = Array.from({ length: c.seg(14, 10) }, (_, i) => -3.7 + (i / (c.seg(14, 10) - 1)) * 8.0);
      const outline: [number, number][] = [];
      for (const z of rz) outline.push([woAt(z) - 0.02, z]);
      for (let i = rz.length - 1; i >= 0; i--) outline.push([woAt(rz[i]) + 0.07 * clamp01((rz[i] + 3.8) / 1.0), rz[i]]);
      const rail = plate({ outline, thickness: 0.03, bevel: 0.01, curveSegs: 2 });
      xf(rail, { pos: [SP_X, 0.215, 0] });
      c.addPair('trim', rail, sponson, { code: TrimCode.CHROME });

      // glowing ground-effect conduits on the inner (tunnel) wall: ignite with the morph
      const inner = (y: number): V3[] => rz.map((z) => [SP_X - wiAt(z) - 0.004, y, z] as V3);
      c.addPair('emissive', tube({ path: inner(0.34), radius: 0.02, radial: c.seg(6, 5), along: 1 }), sponson, { code: EmissiveCode.RAMP, aux: [0.2, 4.5] });
      c.addPair('emissive', tube({ path: inner(0.52), radius: 0.013, radial: c.seg(6, 5), along: 1 }), sponson, { code: EmissiveCode.RAMP, aux: [0.2, 4.5] });
    }

    // sponson transom: gold foil heat-shield plate + glowing diffuser slit
    {
      const g = pillow(0.46, 0.3, 0.03, 0.6, 3, { pos: [SP_X, 0.5, 4.64 + 0.01] });
      c.addPair('trim', g, sponson, { code: TrimCode.GOLD });
      const e = pillow(0.4, 0.028, 0.03, 0.7, 3, { pos: [SP_X, 0.71, 4.64 + 0.01] });
      c.addPair('emissive', e, sponson, { code: EmissiveCode.RAMP, aux: [0.3, 4.5] });
    }

    // ───────── bridging deck: cambered, arched airfoil slab that slides with each sponson and tucks into the pod ─────────
    {
      const deck = mirrorX(wing({
        span: 1.5, rootChord: 3.9, tipChord: 4.5, sweep: -1.5, z0: -1.2, thickness: 0.04, tipThickness: 0.034, camber: 0.022,
        dihedral: 0.1, curve: 0.1, stations: c.seg(7, 6), half: c.seg(9, 7), roundTip: true,
      }));
      xf(deck, { pos: [SP_X + 0.16, 0.6, 0] });
      c.addPair('paint', deck, sponson, { code: PaintCode.LIVERY });
    }

    // ───────── central pod: faceted fighter fuselage, needle nose, tall rear cowl ─────────
    c.add('paint', ringLoft({
      z0: PDZ0, length: PDLEN, ring: podRing(), stations: c.seg(34, 26), spans: [1, 2, 1, 1, 1, 1, 2, 1], capEnd: true,
    }), { code: PaintCode.LIVERY });
    canopy(c, { at: [0, 1.0, -1.55], length: 2.2, width: 0.78, height: 0.5, rake: 0.7 });

    // ───────── cross-arm rams: carbon sleeve on the pod, chrome rod on the sponson (telescopes by WIDEN) ─────────
    for (const [z, y] of [[2.7, 0.6], [4.0, 0.6]] as const) {
      for (const sx of [1, -1] as const) {
        const sp = sx > 0 ? sponson.R : sponson.L;
        c.add('trim', cylinderZ(0.1, 0.1, 0.9, c.seg(12, 8), true, { rot: [0, sx * Math.PI / 2, 0], pos: [0, y, z] }), { code: TrimCode.GUNMETAL });
        c.add('trim', cylinderZ(0.065, 0.065, 1.1, c.seg(10, 8), true, { rot: [0, sx * Math.PI / 2, 0], pos: [sx * 0.4, y, z] }), { part: sp, code: TrimCode.CHROME });
      }
    }

    // ───────── rear: LED bar, nozzle cluster ─────────
    ledBar(c, { at: [0, 0.74, 4.58 + 0.004], width: 1.1, height: 0.06, curve: 0.03 });

    const barrels: { x: number; y: number; r: number; part: number; plume: number }[] = [
      { x: 0.56, y: 1.2, r: 0.19, part: nozSide.R, plume: 5.2 },
      { x: -0.56, y: 1.2, r: 0.19, part: nozSide.L, plume: 5.2 },
      { x: 0, y: 1.3, r: 0.22, part: nozMid, plume: 6.4 },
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

    // ───────── gold foil heat-shield tail fins flanking the barrels (hinge outward as they lift) ─────────
    {
      const fence = wing({ span: 0.64, rootChord: 1.56, tipChord: 0.52, sweep: 1.04, thickness: 0.04, tipThickness: 0.03, stations: 5, half: 5, flat: true });
      xf(fence, { rot: [0, 0, Math.PI / 2], pos: [0.8, 1.1, 3.0] });
      c.addPair('trim', fence, shield, { code: TrimCode.GOLD });
    }

    // ───────── sharp winglets on the sponson shoulders (they flare outward) ─────────
    {
      const fin = wing({ span: 0.62, rootChord: 1.2, tipChord: 0.38, sweep: 0.8, thickness: 0.05, tipThickness: 0.03, stations: 4, half: 5, flat: true });
      xf(fin, { rot: [0, 0, Math.PI / 2 + 0.3], pos: [SP_X + 0.24, 0.78, 2.9] });
      c.addPair('paint', fin, wlet, { code: PaintCode.SECONDARY });
    }

    // tunnel intake scoops on the deck leading edge (move with the sponsons, glowing vanes ignite with the morph)
    for (const sx of [1, -1] as const) {
      const sp = sx > 0 ? sponson.R : sponson.L;
      scoop(c, { at: [sx * 0.95, 0.67, -2.02], width: 0.42, height: 0.2, depth: 0.7, part: sp, glow: true });
    }

    // glowing conduits along the pod flanks
    for (const sx of [1, -1] as const) {
      conduit(c, [[sx * 0.5, 0.8, -1.6], [sx * 0.53, 0.82, 0.4], [sx * 0.6, 0.88, 2.2], [sx * 0.72, 0.94, 3.6]], 0.014, ROOT);
    }
    void topAt; void chAt;

    // anchors
    c.sternAnchor([0, 0.45, zs]);
    c.chines([-1.55, 0.0, -2.8], [1.55, 0.0, -2.8]);
    c.cockpit([0, 1.95, -2.85]);
  },
};
