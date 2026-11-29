/**
 * 01 VALKYRIE GT: stepped deep-V offshore racer.
 * Morph (spec): rear spoiler splits into twin swept aero-fins; flank intakes slide wide, glowing cyan;
 * twin exhaust nozzles telescope aft.
 *
 * This file is the REFERENCE for the other craft: hull by hullLoft control lines, details by components,
 * rig parts by c.part / c.pair with staggered windows, anchors, conduits.
 */
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import { canopy, conduit, ledBar, nozzleBell, scoop, strut } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { hullLoft, hullPath, type HullLoftOpts } from '../kit/hull';
import { ROOT } from '../kit/rig';
import type { V3 } from '../kit/spline';
import { cylinderZ, ellipsoid, lathe, tube, wing } from '../kit/shapes';
import { xf } from '../kit/grid';
import type { CraftDef } from './CraftDef';

export const valkyrieCraft: CraftDef = {
  build(c: CraftBuilder): void {
    const L = c.L; // 8.4
    const S = L / 8.4;
    const hw = c.B / 2; // 1.3
    const W = hw / 1.3;

    // ───────── hull: stepped deep-V (two steps at t = 0.54 and 0.77) ─────────
    const hull: HullLoftOpts = {
      length: L,
      stations: c.seg(34, 26),
      spans: [2, 1, 2, 1, 1],
      capStern: true,
      points: [
        // 0 deck centreline (crowned foredeck, lowering to the engine deck)
        { x: 0, y: [[0, 0.5], [0.05, 0.6], [0.2, 0.68], [0.42, 0.71], [0.55, 0.66], [0.78, 0.6], [1, 0.58]] },
        // 1 deck edge
        { x: [[0, 0], [0.03, 0.18 * W], [0.1, 0.6 * W], [0.25, 0.98 * W], [0.45, 1.18 * W], [0.75, 1.2 * W], [1, 1.14 * W]],
          y: [[0, 0.47], [0.05, 0.53], [0.2, 0.6], [0.42, 0.62], [0.55, 0.57], [0.78, 0.52], [1, 0.5]] },
        // 2 sheer / gunwale (crease)
        { x: [[0, 0], [0.03, 0.22 * W], [0.1, 0.7 * W], [0.25, 1.1 * W], [0.45, 1.3 * W], [0.75, 1.32 * W], [1, 1.27 * W]],
          y: [[0, 0.42], [0.06, 0.4], [0.2, 0.42], [0.4, 0.4], [0.55, 0.37], [0.8, 0.34], [1, 0.34]], sharp: true },
        // 3 chine (crease)
        { x: [[0, 0], [0.03, 0.12 * W], [0.1, 0.5 * W], [0.25, 0.94 * W], [0.45, 1.16 * W], [0.75, 1.22 * W], [1, 1.2 * W]],
          y: [[0, 0.2], [0.06, 0.1], [0.2, 0.04], [0.4, -0.02], [0.6, -0.05], [1, -0.05]], sharp: true },
        // 4 bottom strake (crease): the second V of the stepped bottom
        { x: [[0, 0], [0.1, 0.24 * W], [0.25, 0.48 * W], [0.45, 0.62 * W], [1, 0.62 * W]],
          y: [[0, 0.08], [0.1, -0.14], [0.25, -0.32], [0.45, -0.37], [0.525, -0.37], [0.555, -0.25], [0.75, -0.27], [0.775, -0.16], [1, -0.17]], sharp: true },
        // 5 keel (crease)
        { x: 0, y: [[0, 0.0], [0.08, -0.16], [0.2, -0.45], [0.45, -0.56], [0.525, -0.56], [0.555, -0.42], [0.75, -0.44], [0.775, -0.3], [1, -0.3]], sharp: true },
      ],
    };
    c.add('paint', hullLoft(hull), { code: PaintCode.LIVERY });

    // sheer rails + stem blade in carbon
    const rt = Array.from({ length: c.seg(22, 14) }, (_, i) => 0.06 + (i / (c.seg(22, 14) - 1)) * 0.93);
    for (const side of [1, -1] as const) {
      c.add('trim', tube({ path: hullPath(hull, 2, side, rt, [0.012, 0.02, 0]), radius: 0.028, radial: c.seg(6, 5), along: 1 }), { code: TrimCode.CARBON });
      // gold carbon trim line at the deck edge
      c.add('trim', tube({ path: hullPath(hull, 1, side, rt, [-0.02, 0.012, 0]), radius: 0.016, radial: c.seg(6, 4), along: 1 }), { code: TrimCode.GOLD });
    }
    c.add('trim', tube({ path: [[0, 0.5, -4.18 * S], [0, 0.4, -4.1 * S], [0, 0.2, -3.9 * S], [0, 0.0, -3.62 * S]], radius: 0.03, radial: c.seg(6, 5), along: 3 }), { code: TrimCode.CARBON });

    // ───────── cockpit ─────────
    const cz = -0.55 * S;
    canopy(c, { at: [0, 0.69, cz], length: 2.0 * S, width: 0.98 * W, height: 0.52, rake: 0.6 });
    // engine deck cowling behind the canopy (livery paint) with a split ridge
    c.add('paint', ellipsoid(0.55 * W, 0.1, 1.5 * S, c.seg(14, 9), { pos: [0, 0.63, 2.0 * S] }), { code: PaintCode.SECONDARY });
    c.add('trim', lathe({ profile: [[-1.4 * S, 0.0], [-1.3 * S, 0.035], [1.3 * S, 0.035], [1.4 * S, 0.0]], segs: 6, sx: 6, sy: 0.6, center: [0, 0.74, 2.0 * S] }), { code: TrimCode.CARBON });

    // ───────── rig parts (10): staggered hydraulic choreography ─────────
    // flank intakes slide wide and open (0.05..0.55)
    const intake = c.pair({
      name: 'intake', pivot: [1.2 * W, 0.24, -0.1 * S], slide: [0.26 * W, 0.0, -0.1 * S], axis: [0, 1, 0], angle: 0.2,
      window: [0.05, 0.5], ease: 'out',
    });
    // spoiler splits: hinge at the outer end, inner end rises; each half also slides out (0.25..0.8)
    const fin = c.pair({
      name: 'fin', pivot: [0.98 * W, 0.86, 3.72 * S], axis: [0, 0, 1], angle: -1.15, slide: [0.22 * W, 0.12, 0.3 * S],
      window: [0.3, 0.85], ease: 'smooth',
    });
    const piston = c.pair({ name: 'piston', pivot: [0.5 * W, 0.62, 3.72 * S], slide: [0.0, 0.22, 0.0], window: [0.25, 0.7] });
    // nozzle sleeve (stage 1) then bell (stage 2) telescope aft
    const sleeve = c.pair({ name: 'sleeve', pivot: [0.52 * W, 0.28, 4.0 * S], slide: [0, 0, 0.32 * S], window: [0.15, 0.6], ease: 'out' });
    const bell = c.pair({ name: 'bell', pivot: [0.52 * W, 0.28, 4.2 * S], slide: [0, 0, 0.38 * S], window: [0.4, 0.95], ease: 'out', parentPair: sleeve });

    // flank intakes: scoop + glowing lip ring + housing
    for (const sx of [1, -1] as const) {
      const part = sx > 0 ? intake.R : intake.L;
      const x = sx * 1.18 * W;
      scoop(c, { at: [x, 0.24, -0.1 * S], width: 0.34 * W, height: 0.3, depth: 0.9 * S, part, yaw: sx * -0.06, roll: sx * -0.12, glow: true });
      const ring: V3[] = [];
      const n = c.seg(14, 10);
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        ring.push([x + sx * Math.sin(a) * 0.0, 0.24 + Math.sin(a) * 0.17 * 1.1, -0.1 * S - 0.025 + Math.cos(a) * 0.0]);
      }
      c.add('paint', ellipsoid(0.17 * W, 0.19, 0.55 * S, c.seg(12, 8), { pos: [x + sx * 0.03, 0.24, 0.35 * S] }), { part, code: PaintCode.SECONDARY });
      conduit(c, [[x, 0.1, -0.12 * S], [x, 0.24, -0.15 * S], [x, 0.4, -0.12 * S]], 0.016, part);
    }

    // spoiler halves: airfoil, swept; starboard authored, mirrored onto the port part
    const wg = wing({
      span: 0.94 * W, rootChord: 0.62 * S, tipChord: 0.36 * S, sweep: 0.34 * S, thickness: 0.07, tipThickness: 0.05,
      stations: c.seg(6, 5), half: c.seg(7, 5), camber: 0.04,
    });
    xf(wg, { pos: [0.04 * W, 0.86, 3.5 * S] });
    c.addPair('paint', wg, fin, { code: PaintCode.SECONDARY });
    // leading-edge energy conduit
    c.addPair('emissive', tube({
      path: [[0.06 * W, 0.885, 3.5 * S], [0.55 * W, 0.885, 3.62 * S], [0.97 * W, 0.885, 3.84 * S]], radius: 0.014, radial: c.seg(6, 5), along: 3,
    }), fin, { code: EmissiveCode.RAMP, aux: [0.2, 4.5] });
    // end-plate stays + pistons (rods ride the piston part, sleeves are fixed)
    for (const sx of [1, -1] as const) {
      const pp = sx > 0 ? piston.R : piston.L;
      strut(c, [sx * 0.5 * W, 0.58, 3.72 * S], [sx * 0.5 * W, 0.84, 3.72 * S], 0.03, ROOT, pp);
    }

    // exhaust: sleeve shroud (stage 1) + bell and plume (stage 2)
    for (const sx of [1, -1] as const) {
      const sp = sx > 0 ? sleeve.R : sleeve.L;
      const bp = sx > 0 ? bell.R : bell.L;
      const x = sx * 0.52 * W;
      c.add('trim', lathe({
        profile: [[-0.45 * S, 0.245], [0.0, 0.25, true], [0.2 * S, 0.25], [0.2 * S + 0.01, 0.22, true]], segs: c.seg(16, 10), center: [x, 0.28, 4.0 * S],
      }), { part: sp, code: TrimCode.TITANIUM });
      nozzleBell(c, { at: [x, 0.28, 4.2 * S], radius: 0.2, length: 0.5 * S, part: bp, plumeLength: 4.6 * S, shock: 5 });
    }

    // transom boost-bar LED, above the nozzles
    ledBar(c, { at: [0, 0.47, 4.2 * S + 0.002], width: 1.5 * W, height: 0.06, curve: 0.03 });

    // ribbed energy conduits along the flanks (ignite with the morph)
    for (const sx of [1, -1] as const) {
      conduit(c, hullPath(hull, 3, sx, [0.3, 0.42, 0.55, 0.7, 0.85, 0.97], [-0.02, 0.17, 0]), 0.012);
      conduit(c, hullPath(hull, 2, sx, [0.42, 0.55, 0.7, 0.85, 0.97], [-0.02, -0.035, 0]), 0.012);
    }
    c.add('trim', cylinderZ(0.06, 0.06, 0.3, 8, true, { pos: [0, 0.6, 3.9 * S] }), { code: TrimCode.CARBON });

    // anchors
    c.sternAnchor([0, 0.08, 4.25 * S]);
    c.chines([-1.16 * W, 0.0, -0.6 * S], [1.16 * W, 0.0, -0.6 * S]);
    c.cockpit([0, 1.62, cz - 1.15 * S]);
  },
};
