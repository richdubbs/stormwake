/**
 * 01 VALKYRIE GT: stepped deep-V offshore racer.
 * Morph (spec): Rear spoiler splits into twin swept aero-fins; flank intakes slide wide glowing electric cyan;
 * twin exhaust nozzles telescope aft.
 *
 * Rig (10 morph parts, staggered): intake R/L (0.00-0.42), nozzle sleeve R/L (0.12-0.55), spoiler carriage R/L (0.22-0.62),
 * nozzle bell R/L (0.38-0.90, child of the sleeve), aero-fin R/L (0.42-1.00, child of the carriage).
 */
import * as THREE from 'three/webgpu';
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import { canopy, conduit, ledBar, nozzleBell } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { xf } from '../kit/grid';
import { hullLoft, hullPath, type HullLoftOpts, type HullPoint } from '../kit/hull';
import { ROOT } from '../kit/rig';
import { cylinderZ, fuselage, lathe, pillow, tube } from '../kit/shapes';
import { fnOf, type Knots, type V3 } from '../kit/spline';
import type { CraftDef } from './CraftDef';
import { blade, loopPath, surfacePatch } from './valkyrie.shapes';

// ───────────────────────────── hull definition (t: 0 = stem, 1 = transom; z = -4.2 + 8.4 t) ─────────────────────────────

const HL = 8.4;
const zOfT = (t: number): number => -HL / 2 + t * HL;
const tOfZ = (z: number): number => (z + HL / 2) / HL;

/** Sample a function on a fixed grid into knots (derived control lines stay monotone-cubic smooth). */
const TS_GRID = [0, 0.01, 0.02, 0.035, 0.05, 0.075, 0.1, 0.14, 0.2, 0.27, 0.35, 0.42, 0.48, 0.51, 0.525, 0.54, 0.555, 0.6, 0.68, 0.74, 0.755, 0.77, 0.785, 0.85, 0.92, 1];
const sampled = (fn: (t: number) => number): Knots => TS_GRID.map((t) => [t, fn(t)] as const);

// base lines (starboard half-breadth x, heights y), all above / around the waterline y = 0
const fSheerY = fnOf([[0, 1.2], [0.04, 1.12], [0.12, 1.02], [0.25, 0.86], [0.4, 0.70], [0.5, 0.62], [0.58, 0.60], [0.7, 0.64], [0.85, 0.74], [1, 0.84]]);
const fSheerX = fnOf([[0, 0], [0.012, 0.08], [0.03, 0.23], [0.06, 0.40], [0.1, 0.59], [0.18, 0.88], [0.28, 1.1], [0.4, 1.23], [0.52, 1.28], [0.9, 1.28], [1, 1.24]]);
const fCrown = fnOf([[0, 0.03], [0.04, 0.10], [0.1, 0.18], [0.22, 0.26], [0.3, 0.26], [0.38, 0.2], [0.44, 0.12], [0.5, 0.10], [0.6, 0.12], [0.72, 0.11], [0.85, 0.09], [1, 0.07]]);
const fFlare = fnOf([[0, 0], [0.03, 0.12], [0.1, 0.24], [0.25, 0.2], [0.45, 0.14], [1, 0.12]]);
const fShelf = fnOf([[0, 0], [0.03, 0.03], [0.1, 0.09], [0.25, 0.13], [1, 0.13]]);
const fBulge = fnOf([[0, 0], [0.05, -0.02], [0.15, -0.04], [0.3, -0.01], [0.5, 0.02], [1, 0.02]]);
// strake outer-lip height (the visible chine line; kicks up 3 cm at each step)
const fChineY = fnOf([[0, 0.88], [0.025, 0.72], [0.05, 0.56], [0.08, 0.40], [0.12, 0.27], [0.18, 0.19], [0.3, 0.15], [0.45, 0.13], [0.52, 0.125], [0.555, 0.155], [0.72, 0.15], [0.755, 0.145], [0.785, 0.175], [1, 0.17]]);
const fRise = fnOf([[0, 0.03], [0.03, 0.12], [0.07, 0.28], [0.12, 0.42], [0.2, 0.52], [0.35, 0.6], [0.52, 0.64], [0.555, 0.52], [0.755, 0.52], [0.785, 0.4], [1, 0.4]]);

const deckY = (t: number): number => fSheerY(t) + fCrown(t);
const sheerX = fSheerX;
const sheerY = fSheerY;
const x4 = (t: number): number => Math.max(0.01, fSheerX(t) - fFlare(t));
const x5 = (t: number): number => x4(t) + fShelf(t);
const y5 = fChineY;
const y4 = (t: number): number => y5(t) + 0.02;
const y6 = (t: number): number => y5(t) - 0.07;
const x6 = (t: number): number => x5(t) - Math.min(0.05, 0.6 * fShelf(t));
const yKeel = (t: number): number => y6(t) - fRise(t);
const x1 = (t: number): number => 0.46 * fSheerX(t);
const y1 = (t: number): number => deckY(t) - 0.21 * fCrown(t);
const x7 = (t: number): number => 0.55 * x6(t);
const y7 = (t: number): number => yKeel(t) + (y6(t) - yKeel(t)) * 0.55 + 0.015;

/** x of the topsides at height y (between sheer and chine top), for placing flank hardware. */
function flankX(t: number, y: number): number {
  const a: [number, number] = [fSheerX(t), fSheerY(t)];
  const b: [number, number] = [x4(t), y4(t)];
  const u = Math.min(1, Math.max(0, (a[1] - y) / Math.max(1e-6, a[1] - b[1])));
  return a[0] + (b[0] - a[0]) * u + 0.02 * Math.sin(Math.PI * u) * 0;
}

function hullOpts(c: CraftBuilder): HullLoftOpts {
  const pts: HullPoint[] = [
    { x: 0, y: sampled(deckY) },
    { x: sampled(x1), y: sampled(y1) },
    { x: sampled(sheerX), y: sampled(sheerY), sharp: true },
    { x: sampled((t) => (fSheerX(t) + x4(t)) / 2 + fBulge(t)), y: sampled((t) => (fSheerY(t) + y4(t)) / 2) },
    { x: sampled(x4), y: sampled(y4), sharp: true },
    { x: sampled(x5), y: sampled(y5), sharp: true },
    { x: sampled(x6), y: sampled(y6), sharp: true },
    { x: sampled(x7), y: sampled(y7), sharp: true },
    { x: 0, y: sampled(yKeel), sharp: true },
  ];
  // stations: even base + dense clusters at the two steps
  const base = c.seg(46, 36);
  const ts: number[] = [];
  for (let i = 0; i < base; i++) ts.push(i / (base - 1));
  const extra = [0.515, 0.525, 0.532, 0.54, 0.548, 0.555, 0.562, 0.748, 0.755, 0.762, 0.77, 0.778, 0.785, 0.792];
  for (const e of extra) ts.push(e);
  ts.sort((a, b) => a - b);
  const dedup = ts.filter((v, i) => i === 0 || v - ts[i - 1] > 1e-3);
  return {
    length: HL, stationsT: dedup, spans: [2, 2, 2, 2, 1, 1, 2, 2], capStern: true, points: pts,
  };
}

// engine cowling envelope (superellipse sections along z) used by the hull-conforming vent patches
const COWL_Z = [1.0, 1.45, 2.0, 2.7, 3.2, 3.55];
const fCowlRx = fnOf([[1.0, 0.2], [1.45, 0.5], [2.0, 0.68], [2.7, 0.7], [3.2, 0.6], [3.55, 0.42]]);
const fCowlRt = fnOf([[1.0, 0.02], [1.45, 0.12], [2.0, 0.24], [2.7, 0.25], [3.2, 0.14], [3.55, 0.03]]);
const COWL_N = 2.6;
const cowlSurf = (x: number, z: number): number => {
  const rx = fCowlRx(z);
  const rt = fCowlRt(z);
  const u = Math.min(1, Math.abs(x) / rx);
  return deckY(tOfZ(z)) + rt * Math.pow(Math.max(0, 1 - Math.pow(u, COWL_N)), 1 / COWL_N);
};

export const __hullOpts = hullOpts; // debug (removed before delivery)

export const valkyrieCraft: CraftDef = {
  build(c: CraftBuilder): void {
    const hull = hullOpts(c);
    c.add('paint', hullLoft(hull), { code: PaintCode.LIVERY });

    // ───────── trim along the hull lines ─────────
    const rtN = c.seg(26, 18);
    const rts = Array.from({ length: rtN }, (_, i) => 0.012 + (i / (rtN - 1)) * 0.985);
    for (const side of [1, -1] as const) {
      // sheer rail (carbon) + gold pinstripe on the deck shoulder
      c.add('trim', tube({ path: hullPath(hull, 2, side, rts, [0.0, 0.012, 0]), radius: 0.024, radial: c.seg(6, 5), along: 1 }), { code: TrimCode.CARBON });
      // chine strake lip (gold)
      c.add('trim', tube({ path: hullPath(hull, 5, side, rts.filter((t) => t > 0.05), [0.0, 0.0, 0]), radius: 0.016, radial: c.seg(6, 4), along: 1 }), { code: TrimCode.GOLD });
    }

    // ───────── cockpit ─────────
    const cz = 0.35;
    canopy(c, { at: [0, deckY(tOfZ(cz)) + 0.0, cz], length: 2.1, width: 1.0, height: 0.56, rake: 0.7 });

    // ───────── engine cowling ─────────
    const cowlStations = COWL_Z.map((z) => ({ z, cx: 0, cy: deckY(tOfZ(z)) - 0.03, rx: fCowlRx(z), rt: fCowlRt(z) + 0.03, rb: 0.06, n: COWL_N }));
    c.add('paint', fuselage({ stations: cowlStations, around: c.seg(20, 14), subdivide: c.hero ? 2 : 1, capEnd: true, capStart: true }), { code: PaintCode.SECONDARY });
    // louvre bank: dark recess + slats
    const recess = surfacePatch(0, 0, 1.85, 3.0, 9, 14, cowlSurf, 0.006, (z) => [-fCowlRx(z) * 0.62, fCowlRx(z) * 0.62]);
    c.add('trim', recess, { code: TrimCode.MATTE });
    const nSlat = 9;
    for (let i = 0; i < nSlat; i++) {
      const z = 1.95 + (i / (nSlat - 1)) * 0.95;
      const rx = fCowlRx(z) * 0.6;
      const path: V3[] = [];
      for (let k = 0; k <= 8; k++) {
        const x = -rx + (2 * rx * k) / 8;
        path.push([x, cowlSurf(x, z) + 0.022, z]);
      }
      c.add('trim', tube({ path, radius: 0.011, radiusB: 0.04, radial: 6, along: 1, capStart: true, capEnd: true }), { code: TrimCode.CARBON });
    }

    // ───────── rig parts ─────────
    const yW = 1.18; // spoiler mean height
    const hingeX = 0.03;
    const hingeZ = 3.74;
    const intake = c.pair({ name: 'intake', pivot: [1.2, 0.4, 1.1], slide: [0.34, 0.09, 0], window: [0.0, 0.42], ease: 'out' });
    const sleeve = c.pair({ name: 'sleeve', pivot: [0.52, 0.27, 4.3], slide: [0, 0, 0.42], window: [0.12, 0.55], ease: 'out' });
    const carriage = c.pair({ name: 'carriage', pivot: [0.2, 0.86, 3.75], slide: [0.36, 0, 0], window: [0.22, 0.62], ease: 'smooth' });
    const bell = c.pair({ name: 'bell', pivot: [0.52, 0.27, 4.5], slide: [0, 0, 0.34], window: [0.38, 0.9], ease: 'out', parentPair: sleeve });
    const fin = c.pair({ name: 'fin', pivot: [hingeX, yW, hingeZ], axis: [0, 0, 1], angle: 1.0, window: [0.42, 1.0], ease: 'smooth', parentPair: carriage });
    void intake; void bell; void fin;

    // ───────── spoiler ─────────
    const wg = blade({
      span: 1.12, rootChord: 0.86, tipChord: 0.46, sweep: 0.5, dihedral: 0.04, thickness: 0.11, tipThickness: 0.07, camber: 0.035,
      stations: c.seg(8, 6), half: c.seg(9, 7), z0: 3.3,
    });
    xf(wg, { pos: [0.012, yW, 0] });
    c.addPair('paint', wg, fin, { code: PaintCode.PRIMARY });
    // hinge barrel
    c.addPair('trim', cylinderZ(0.052, 0.052, 0.5, c.seg(12, 9), true, { pos: [hingeX, yW, 3.5] }), fin, { code: TrimCode.TITANIUM });
    // plinth + rails
    c.add('trim', pillow(1.7, 0.12, 0.64, 0.6, 4, { pos: [0, 0.8, 3.78] }), { code: TrimCode.CARBON });
    for (const z of [3.6, 3.96]) c.add('trim', tube({ path: [[-0.82, 0.875, z], [0.82, 0.875, z]], radius: 0.016, radial: 8, along: 2, capStart: true, capEnd: true }), { code: TrimCode.CHROME });
    // carriage pylon + shoe
    const py = blade({ span: 0.3, rootChord: 0.64, tipChord: 0.5, sweep: 0.12, thickness: 0.12, tipThickness: 0.1, stations: 4, half: 6, z0: 3.43, roundTip: false });
    xf(py, { rot: [0, 0, Math.PI / 2], pos: [0.065, 0.87, 0] });
    c.addPair('trim', py, carriage, { code: TrimCode.CARBON });
    c.addPair('trim', pillow(0.34, 0.06, 0.56, 0.6, 3, { pos: [0.18, 0.89, 3.75] }), carriage, { code: TrimCode.GUNMETAL });

    // ───────── exhaust ─────────
    for (const sx of [1, -1] as const) {
      const sp = sx > 0 ? sleeve.R : sleeve.L;
      const bp = sx > 0 ? bell.R : bell.L;
      const x = sx * 0.52;
      const y = 0.27;
      // fixed collar
      c.add('trim', lathe({
        profile: [[4.19, 0.34, true], [4.22, 0.335], [4.23, 0.285, true], [4.36, 0.275], [4.37, 0.268, true], [4.37, 0.238, true], [4.3, 0.236], [4.22, 0.236]],
        segs: c.seg(20, 14), center: [x, y, 0],
      }), { code: TrimCode.GUNMETAL });
      // stage 1 sleeve
      c.add('trim', lathe({
        profile: [[3.82, 0.226], [4.44, 0.226, true], [4.44, 0.208, true], [4.0, 0.208]], segs: c.seg(20, 14), center: [x, y, 0],
      }), { part: sp, code: TrimCode.TITANIUM });
      c.add('trim', lathe({ profile: [[4.395, 0.238, true], [4.425, 0.238, true]], segs: c.seg(20, 14), center: [x, y, 0] }), { part: sp, code: TrimCode.GOLD });
      // stage 2 bell + plume
      nozzleBell(c, { at: [x, y, 4.5], radius: 0.19, length: 0.55, part: bp, plumeLength: 4.4, shock: 5 });
    }
    void loopPath; void ROOT; void conduit; void EmissiveCode; void THREE;

    ledBar(c, { at: [0, 0.62, 4.2 + 0.002], width: 1.5, height: 0.06, curve: 0.03 });

    // anchors
    c.sternAnchor([0, 0.1, 4.28]);
    const cl = hullPath(hull, 5, -1, [tOfZ(-1.8)])[0];
    const cr = hullPath(hull, 5, 1, [tOfZ(-1.8)])[0];
    c.chines(cl, cr);
    c.cockpit([0, deckY(tOfZ(-1.0)) + 0.9, -1.0]);
    void flankX; void zOfT;
  },
};
