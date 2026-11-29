/**
 * 01 VALKYRIE GT: stepped deep-V offshore racer.
 * Morph (spec): Rear spoiler splits into twin swept aero-fins; flank intakes slide wide glowing electric cyan;
 * twin exhaust nozzles telescope aft.
 *
 * Rig (10 morph parts, staggered): intake R/L (0.00-0.42), nozzle sleeve R/L (0.12-0.55), spoiler carriage R/L (0.22-0.62),
 * nozzle bell R/L (0.38-0.90, child of the sleeve), aero-fin R/L (0.42-1.00, child of the carriage).
 */
import type * as THREE from 'three/webgpu';
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import { canopy, ledBar, nozzleBell } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { gridToGeometry, xf } from '../kit/grid';
import { hullLoft, hullPath, type HullLoftOpts, type HullPoint } from '../kit/hull';
import { capsuleZ, cylinderZ, ellipsoid, fuselage, lathe, pillow, plate, superEllipsoid, tube } from '../kit/shapes';
import { fnOf, type Knots, type V3 } from '../kit/spline';
import type { CraftDef } from './CraftDef';
import { blade, halfShell, loopPath, surfacePatch } from './valkyrie.shapes';

type Geo = THREE.BufferGeometry;

// ───────────────────────────── hull definition (t: 0 = stem, 1 = transom; z = -4.2 + 8.4 t) ─────────────────────────────

const HL = 8.4;
const zOfT = (t: number): number => -HL / 2 + t * HL;
const tOfZ = (z: number): number => (z + HL / 2) / HL;

/** Sample a function on a fixed grid into knots (derived control lines stay monotone-cubic smooth). */
const TS_GRID = [0, 0.006, 0.012, 0.02, 0.035, 0.05, 0.075, 0.1, 0.14, 0.2, 0.27, 0.35, 0.42, 0.48, 0.51, 0.525, 0.54, 0.555, 0.567, 0.58, 0.592, 0.64, 0.7, 0.72, 0.735, 0.748, 0.755, 0.762, 0.77, 0.778, 0.785, 0.8, 0.85, 0.92, 1];
const sampled = (fn: (t: number) => number): Knots => TS_GRID.map((t) => [t, fn(t)] as const);

// base lines (starboard half-breadth x, heights y), all above / around the waterline y = 0
const fSheerY = fnOf([[0, 1.17], [0.04, 1.12], [0.12, 1.02], [0.25, 0.86], [0.4, 0.70], [0.5, 0.62], [0.58, 0.60], [0.7, 0.64], [0.85, 0.74], [1, 0.84]]);
const fSheerX = fnOf([[0, 0], [0.012, 0.08], [0.03, 0.23], [0.06, 0.40], [0.1, 0.59], [0.18, 0.88], [0.28, 1.1], [0.4, 1.23], [0.52, 1.28], [0.88, 1.28], [0.96, 1.23], [1, 1.15]]);
const fCrown = fnOf([[0, 0.0], [0.04, 0.09], [0.1, 0.18], [0.22, 0.26], [0.3, 0.26], [0.38, 0.2], [0.44, 0.12], [0.5, 0.10], [0.6, 0.12], [0.72, 0.11], [0.85, 0.09], [1, 0.07]]);
const fFlare = fnOf([[0, 0], [0.03, 0.12], [0.1, 0.24], [0.25, 0.2], [0.45, 0.14], [1, 0.12]]);
const fShelf = fnOf([[0, 0], [0.03, 0.03], [0.1, 0.09], [0.25, 0.13], [1, 0.13]]);
const fBulge = fnOf([[0, 0], [0.05, -0.02], [0.15, -0.05], [0.3, -0.01], [0.5, 0.035], [1, 0.04]]);
// strake outer-lip height (the visible chine line; kicks up 3 cm at each step)
const fChineY = fnOf([[0, 1.14], [0.012, 0.98], [0.03, 0.74], [0.055, 0.56], [0.085, 0.40], [0.12, 0.27], [0.18, 0.19], [0.3, 0.15], [0.45, 0.13], [0.52, 0.115], [0.555, 0.16], [0.72, 0.15], [0.755, 0.14], [0.785, 0.19], [1, 0.185]]);
const fRise = fnOf([[0, 0.0], [0.03, 0.1], [0.07, 0.28], [0.12, 0.42], [0.2, 0.52], [0.35, 0.6], [0.52, 0.64], [0.555, 0.52], [0.755, 0.52], [0.785, 0.4], [1, 0.4]]);

const deckY = (t: number): number => fSheerY(t) + fCrown(t);
const fPlat = fnOf([[0, 0], [0.05, 0.1], [0.15, 0.2], [0.3, 0.27], [0.42, 0.38], [0.5, 0.5], [0.68, 0.52], [0.8, 0.46], [1, 0.4]]);
const xp = (t: number): number => Math.min(fPlat(t), 0.55 * fSheerX(t));
const yp = (t: number): number => deckY(t) - 0.006;
const x4 = (t: number): number => Math.max(0.01, fSheerX(t) - fFlare(t));
const x5 = (t: number): number => x4(t) + fShelf(t);
const y5 = fChineY;
const y4 = (t: number): number => y5(t) + 0.02;
const y6 = (t: number): number => y5(t) - 0.07;
const x6 = (t: number): number => x5(t) - Math.min(0.05, 0.6 * fShelf(t));
const yKeel = (t: number): number => y6(t) - fRise(t);
const x1 = (t: number): number => xp(t) + 0.5 * (fSheerX(t) - xp(t));
const y1 = (t: number): number => (yp(t) + fSheerY(t)) / 2 + 0.004;
const x7 = (t: number): number => 0.55 * x6(t);
const y7 = (t: number): number => yKeel(t) + (y6(t) - yKeel(t)) * 0.55 + 0.015;

// flank pocket (intake bay): the flat A-B facet of the topsides is pushed inward by `fDent` between the ramps
const sstep = (a: number, b: number, v: number): number => { const u = Math.min(1, Math.max(0, (v - a) / (b - a))); return u * u * (3 - 2 * u); };
const DENT = 0.105;
const fDent = (t: number): number => DENT * sstep(0.552, 0.585, t) * (1 - sstep(0.725, 0.76, t));
const flankYA = (t: number): number => fSheerY(t) - 0.08 * (fSheerY(t) - y4(t));
const flankYB = (t: number): number => fSheerY(t) - 0.92 * (fSheerY(t) - y4(t));
/** x on the undented flank plane (sheer -> chine top, straight) at height y. */
const chordX = (t: number, y: number): number => fSheerX(t) - fFlare(t) * (fSheerY(t) - y) / Math.max(1e-6, fSheerY(t) - y4(t));
const belly = (t: number): number => 0.8 * fBulge(t);
const xA = (t: number): number => Math.max(0.004, chordX(t, flankYA(t)) + belly(t) - fDent(t));
const xB = (t: number): number => Math.max(0.004, chordX(t, flankYB(t)) + belly(t) - fDent(t));

// control point indices in the loft (deck centre first, keel last)
const K_PLAT = 1;
const K_SHOULDER = 2;
const K_SHEER = 3;
const K_FLANK_B = 5;
const K_CHINE_TOP = 6;
const K_LIP = 7;

/** Deck height at half-breadth x (polyline deck centre -> plateau edge -> shoulder -> sheer). */
function deckSurf(x: number, t: number): number {
  const pts: [number, number][] = [[0, deckY(t)], [xp(t), yp(t)], [x1(t), y1(t)], [fSheerX(t), fSheerY(t)]];
  const ax = Math.abs(x);
  for (let i = 0; i < 3; i++) {
    if (ax <= pts[i + 1][0]) return pts[i][1] + (pts[i + 1][1] - pts[i][1]) * ((ax - pts[i][0]) / Math.max(1e-6, pts[i + 1][0] - pts[i][0]));
  }
  return pts[3][1];
}

/** x of the topsides at height y (polyline sheer -> A -> B -> chine top), for placing flank hardware. */
function flankX(t: number, y: number): number {
  const pts: [number, number][] = [[fSheerX(t), fSheerY(t)], [xA(t), flankYA(t)], [xB(t), flankYB(t)], [x4(t), y4(t)]];
  for (let i = 0; i < 3; i++) {
    const [xa, ya] = pts[i];
    const [xb, yb] = pts[i + 1];
    if (y <= ya && y >= yb) return xa + (xb - xa) * ((ya - y) / Math.max(1e-6, ya - yb));
  }
  return y > pts[0][1] ? pts[0][0] : pts[3][0];
}

function hullOpts(c: CraftBuilder): HullLoftOpts {
  const pts: HullPoint[] = [
    { x: 0, y: sampled(deckY) },
    { x: sampled(xp), y: sampled(yp), sharp: true },
    { x: sampled(x1), y: sampled(y1) },
    { x: sampled(fSheerX), y: sampled(fSheerY), sharp: true },
    { x: sampled(xA), y: sampled(flankYA), sharp: true },
    { x: sampled(xB), y: sampled(flankYB), sharp: true },
    { x: sampled(x4), y: sampled(y4), sharp: true },
    { x: sampled(x5), y: sampled(y5), sharp: true },
    { x: sampled(x6), y: sampled(y6), sharp: true },
    { x: sampled(x7), y: sampled(y7), sharp: true },
    { x: 0, y: sampled(yKeel), sharp: true },
  ];
  // stations: even base + dense clusters at the two steps
  const base = c.seg(30, 24);
  const ts: number[] = [];
  for (let i = 0; i < base; i++) ts.push(i / (base - 1));
  for (const e of [0.52, 0.532, 0.544, 0.556, 0.567, 0.576, 0.585, 0.725, 0.74, 0.752, 0.764, 0.776, 0.788]) ts.push(e);
  ts.sort((a, b) => a - b);
  const dedup = ts.filter((v, i) => i === 0 || v - ts[i - 1] > 1e-3);
  return { length: HL, stationsT: dedup, spans: [2, 2, 2, 1, 1, 1, 1, 1, 2, 2], capStern: true, points: pts };
}

// engine cowling envelope (superellipse sections along z), also used by the conforming vent patches
const COWL_Z = [1.05, 1.5, 2.05, 2.7, 3.25, 3.6];
const fCowlRx = fnOf([[1.05, 0.2], [1.5, 0.52], [2.05, 0.7], [2.7, 0.72], [3.25, 0.6], [3.6, 0.42]]);
const fCowlRt = fnOf([[1.05, 0.02], [1.5, 0.12], [2.05, 0.25], [2.7, 0.28], [3.25, 0.16], [3.6, 0.03]]);
const COWL_N = 2.6;
const cowlSurf = (x: number, z: number): number => {
  const rx = fCowlRx(z);
  const rt = fCowlRt(z);
  const u = Math.min(1, Math.abs(x) / rx);
  return deckY(tOfZ(z)) + rt * Math.pow(Math.max(0, 1 - Math.pow(u, COWL_N)), 1 / COWL_N);
};

export const valkyrieCraft: CraftDef = {
  build(c: CraftBuilder): void {
    const hull = hullOpts(c);
    c.add('paint', hullLoft(hull), { code: PaintCode.LIVERY });

    // ───────── trim along the hull lines ─────────
    const rtN = c.seg(14, 12);
    const rts = Array.from({ length: rtN }, (_, i) => 0.012 + (i / (rtN - 1)) * 0.985);
    const bowTs = rts.filter((t) => t < 0.52);
    for (const side of [1, -1] as const) {
      // sheer rail (carbon), spray rail on the flared bow, chine strake lip (gold), foredeck pinstripe
      c.add('trim', tube({ path: hullPath(hull, K_SHEER, side, rts, [0.0, 0.012, 0]), radius: 0.024, radial: c.seg(5, 4), along: 1 }), { code: TrimCode.CARBON });
      c.add('trim', tube({ path: hullPath(hull, K_SHEER, side, rts, [-0.035, 0.016, 0]), radius: 0.007, radial: 4, along: 1 }), { code: TrimCode.GOLD });
      glow(c, hullPath(hull, K_FLANK_B, side, bowTs.filter((t) => t > 0.05), [0.012, 0, 0]), 0.013);
      c.add('trim', tube({ path: hullPath(hull, K_LIP, side, rts.filter((t) => t > 0.05), [0.0, 0.0, 0]), radius: 0.016, radial: c.seg(4, 4), along: 1 }), { code: TrimCode.GOLD });
      c.add('trim', tube({ path: hullPath(hull, K_PLAT, side, rts.filter((t) => t > 0.08 && t < 0.46), [0.0, 0.006, 0]), radius: 0.009, radial: 4, along: 1 }), { code: TrimCode.GOLD });
    }
    // foredeck vent blisters on each shoulder
    {
      const bz = [[-3.62, 0.01, 0.01], [-3.46, 0.06, 0.03], [-3.12, 0.072, 0.036], [-2.96, 0.01, 0.01]];
      c.addMirrored('paint', fuselage({
        stations: bz.map(([z, rx, rt]) => ({ z, cx: 0.3, cy: deckSurf(0.3, tOfZ(z)) - 0.014, rx, rt, rb: 0.03, n: 2.6 })),
        around: c.seg(8, 6), subdivide: 1, capStart: true, capEnd: true,
      }), { code: PaintCode.SECONDARY });
      for (const z of [-3.4, -3.3, -3.2]) {
        c.addMirrored('trim', tube({ path: [[0.255, deckSurf(0.255, tOfZ(z)) + 0.03, z], [0.345, deckSurf(0.345, tOfZ(z)) + 0.03, z]], radius: 0.006, radial: 4, along: 1, capStart: true, capEnd: true }), { code: TrimCode.GOLD });
      }
    }
    // step vents: dark slots on the chine shelf at the two bottom steps
    for (const tz of [0.54, 0.77]) {
      for (const sx of [1, -1]) {
        const rows = 4;
        const cols = 3;
        const P = new Float32Array(rows * cols * 3);
        for (let i = 0; i < rows; i++) {
          const t = tz - 0.012 + (0.024 * i) / (rows - 1);
          for (let j = 0; j < cols; j++) {
            const u = 0.2 + (0.6 * j) / (cols - 1);
            const o3 = (i * cols + j) * 3;
            P[o3] = sx * (x4(t) + (x5(t) - x4(t)) * u);
            P[o3 + 1] = y4(t) + (y5(t) - y4(t)) * u + 0.006;
            P[o3 + 2] = zOfT(t);
          }
        }
        // rows aft, columns outward: dI x dJ = up for +x side, down for -x side
        c.add('trim', gridToGeometry(P, rows, cols, { flip: sx < 0 }), { code: TrimCode.MATTE });
      }
    }
    // stem blade
    const stem: V3[] = [0, 0.015, 0.035, 0.06, 0.09, 0.125].map((t) => [0, yKeel(t) + 0.005, zOfT(t) - 0.005] as V3);
    c.add('trim', tube({ path: stem, radius: [[0, 0.03], [1, 0.016]], radial: c.seg(6, 5), along: 3, capStart: true }), { code: TrimCode.CARBON });

    // stern coaming: carbon rail over the top edge of the transom (port sheer -> deck -> starboard sheer)
    {
      const rail: V3[] = [];
      for (const side of [-1, 1] as const) {
        const ks = side < 0 ? [K_SHEER, K_SHOULDER, K_PLAT] : [K_PLAT, K_SHOULDER, K_SHEER];
        for (const k of ks) rail.push(hullPath(hull, k, side, [1], [0, 0.016, -0.004])[0]);
        if (side < 0) rail.push(hullPath(hull, 0, 1, [1], [0, 0.016, -0.004])[0]);
      }
      c.add('trim', tube({ path: rail, radius: 0.024, radial: c.seg(6, 5), along: c.seg(3, 2), capStart: true, capEnd: true }), { code: TrimCode.CARBON });
    }

    // ───────── cockpit ─────────
    const cz = 0.4;
    canopy(c, { at: [0, deckY(tOfZ(cz)), cz], length: 2.3, width: 1.1, height: 0.62, rake: 0.75 });
    // raised cockpit sills flank the canopy and run back into the cowling shoulders
    const sillK = [[-0.85, 0.02, 0.012], [-0.3, 0.07, 0.05], [0.4, 0.085, 0.06], [1.15, 0.075, 0.055], [1.7, 0.02, 0.012]];
    c.addMirrored('paint', fuselage({
      stations: sillK.map(([z, rx, rt]) => ({ z, cx: 0.69, cy: deckY(tOfZ(z)) - 0.012, rx, rt, rb: 0.035, n: 2.6 })), around: c.seg(10, 8), subdivide: 1, capStart: true, capEnd: true,
    }), { code: PaintCode.PRIMARY });

    // ───────── engine cowling ─────────
    const cowlStations = COWL_Z.map((z) => ({ z, cx: 0, cy: deckY(tOfZ(z)) - 0.03, rx: fCowlRx(z), rt: fCowlRt(z) + 0.03, rb: 0.06, n: COWL_N }));
    c.add('paint', fuselage({ stations: cowlStations, around: c.seg(18, 14), subdivide: c.hero ? 2 : 1, capEnd: true, capStart: true }), { code: PaintCode.SECONDARY });
    // louvre bank: dark recess + slats
    c.add('trim', surfacePatch(0, 0, 1.95, 3.1, 9, 14, cowlSurf, 0.006, (z) => [-fCowlRx(z) * 0.62, fCowlRx(z) * 0.62]), { code: TrimCode.MATTE });
    const nSlat = c.hero ? 12 : 9;
    for (let i = 0; i < nSlat; i++) {
      const z = 2.02 + (i / (nSlat - 1)) * 1.0;
      const rx = fCowlRx(z) * 0.6;
      const path: V3[] = [];
      for (let k = 0; k <= 6; k++) {
        const x = -rx + (2 * rx * k) / 6;
        path.push([x, cowlSurf(x, z) + 0.022, z]);
      }
      c.add('trim', tube({ path, radius: 0.011, radiusB: 0.04, radial: 4, along: 1, capStart: true, capEnd: true }), { code: TrimCode.CARBON });
    }
    // gold spine
    const spine: V3[] = [];
    for (let k = 0; k <= 10; k++) { const z = 1.25 + (k / 10) * 2.1; spine.push([0, cowlSurf(0, z) + 0.008, z]); }
    c.add('trim', tube({ path: spine, radius: 0.013, radial: 6, along: 1, capStart: true, capEnd: true }), { code: TrimCode.GOLD });
    // belt line along each cowling shoulder
    for (const sx of [1, -1]) {
      const belt: V3[] = [];
      for (let k = 0; k <= 8; k++) { const z = 1.4 + (k / 8) * 1.95; const x = sx * fCowlRx(z) * 0.9; belt.push([x, cowlSurf(x, z) + 0.004, z]); }
      c.add('trim', tube({ path: belt, radius: 0.008, radial: 4, along: 1, capStart: true, capEnd: true }), { code: TrimCode.GOLD });
    }
    // ram-air slots on the cowling shoulders
    {
      const rz = [[1.3, 0.01, 0.01], [1.46, 0.05, 0.03], [1.75, 0.062, 0.034], [1.9, 0.01, 0.01]];
      c.addMirrored('trim', fuselage({
        stations: rz.map(([z, rx, rt]) => ({ z, cx: 0.33, cy: cowlSurf(0.33, z) - 0.012, rx, rt, rb: 0.03, n: 2.6 })),
        around: c.seg(8, 6), subdivide: 1, capStart: true, capEnd: true,
      }), { code: TrimCode.GUNMETAL });
      c.addMirrored('trim', tube({ path: [[0.33, cowlSurf(0.33, 1.5) + 0.03, 1.5], [0.33, cowlSurf(0.33, 1.78) + 0.03, 1.78]], radius: 0.008, radial: 4, along: 1, capStart: true, capEnd: true }), { code: TrimCode.GOLD });
    }

    // ───────── rig parts ─────────
    const yW = 1.45; // spoiler mean height at the root
    const hingeX = 0.03;
    const hingeZ = 3.74;
    const IT = { z0: 0.7, z1: 1.92 };
    const itT = tOfZ((IT.z0 + IT.z1) / 2);
    const FACE = 0.085; // module thickness (outer face flush with the undented flank plane)
    const flareA = Math.atan2(fFlare(itT), fSheerY(itT) - y4(itT)); // topsides lean (outward normal tilts down)
    const itYc = (flankYA(itT) + flankYB(itT)) / 2;
    const itX = chordX(itT, itYc) + belly(itT) - FACE; // x of the module's flat back
    const dist = 0.62; // the module slides out horizontally (world +x) on rods that follow the same line
    const intake = c.pair({
      name: 'intake', pivot: [itX + FACE, itYc, IT.z0 + 0.55], slide: [dist, 0, 0],
      axis: [Math.sin(flareA), Math.cos(flareA), 0], angle: -0.45, scale: [1, 1.35, 1.14], window: [0.0, 0.42], ease: 'out',
    });
    const sleeve = c.pair({ name: 'sleeve', pivot: [0.52, 0.34, 4.3], slide: [0, 0, 0.42], window: [0.12, 0.55], ease: 'out' });
    const carriage = c.pair({ name: 'carriage', pivot: [0.2, 0.99, 3.75], slide: [0.36, 0, 0], window: [0.22, 0.62], ease: 'smooth' });
    const bell = c.pair({ name: 'bell', pivot: [0.52, 0.34, 4.5], slide: [0, 0, 0.34], window: [0.38, 0.9], ease: 'out', parentPair: sleeve });
    const fin = c.pair({ name: 'fin', pivot: [hingeX, yW, hingeZ], axis: [0, 0, 1], angle: 1.16, window: [0.42, 1.0], ease: 'smooth', parentPair: carriage });

    // ───────── flank intakes: swing open and slide wide on rods, glow cyan ─────────
    {
      const L0 = IT.z0;
      const HH = 0.172; // module half-height
      const st = [
        { z: L0, rx: FACE, rt: HH },
        { z: L0 + 0.12, rx: FACE + 0.006, rt: HH + 0.006 },
        { z: L0 + 0.55, rx: FACE + 0.006, rt: HH + 0.004 },
        { z: L0 + 0.95, rx: FACE - 0.012, rt: HH - 0.02 },
        { z: IT.z1, rx: 0.02, rt: 0.06 },
      ];
      // local frame: +x = outward normal of the flank, y along the flank, z world fore-aft (x = 0 is the module's flat back)
      const place = (g: Geo): Geo => xf(g, { rot: [0, 0, -flareA], pos: [itX, itYc, 0] });
      const mine = (grp: 'paint' | 'trim' | 'emissive', g: Geo, o: { code: number; aux?: readonly [number, number] }): void => {
        c.addPair(grp, place(g), intake, o);
      };
      const hx = Math.cos(flareA); // world +x expressed in the local frame: (hx, hy)
      const hy = Math.sin(flareA);
      const outerX = (z: number, y: number): number => {
        const u = (z - L0) / (IT.z1 - L0);
        return lerpK(st, u, 'rx') * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(y) / lerpK(st, u, 'rt'), 3.6)), 1 / 3.6);
      };
      mine('paint', halfShell(st, 3.6, c.seg(10, 8), c.hero ? 2 : 0, true, true), { code: PaintCode.LIVERY });
      // mouth on the blunt nose: glowing inset, carbon bezel, bright lip
      {
        const mP = new Float32Array(5 * 3 * 3);
        for (let i = 0; i < 5; i++) {
          const y = -HH * 0.86 + (HH * 1.72 * i) / 4;
          const hw = FACE * 0.62 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(y) / (HH * 0.86), 3)), 1 / 3);
          for (let j = 0; j < 3; j++) {
            const o3 = (i * 3 + j) * 3;
            mP[o3] = FACE * 0.5 - hw + hw * j;
            mP[o3 + 1] = y;
            mP[o3 + 2] = L0 - 0.004;
          }
        }
        mine('emissive', gridToGeometry(mP, 5, 3, {}), { code: EmissiveCode.RAMP, aux: [0.12, 1.3] });
      }
      mine('emissive', tube({ path: loopPath(FACE * 0.72, HH * 0.94, 3, c.seg(12, 10)).map((p) => [p[0] + FACE * 0.5, p[1], L0 - 0.012] as V3), radius: 0.009, radial: 4, along: 1 }), { code: EmissiveCode.RAMP, aux: [0.2, 2.0] });
      mine('trim', tube({ path: loopPath(FACE * 0.9, HH * 1.02, 3, c.seg(12, 10)).map((p) => [p[0] + FACE * 0.5, p[1], L0 - 0.006] as V3), radius: 0.013, radial: 5, along: 1 }), { code: TrimCode.CARBON });
      // louvre panel on the outer face: a big emissive area crossed by dark carbon bars
      {
        const vz0 = L0 + 0.1;
        const vz1 = L0 + 0.95;
        const rows = 7;
        const cols = 5;
        const P = new Float32Array(rows * cols * 3);
        for (let i = 0; i < rows; i++) {
          const z = vz0 + ((vz1 - vz0) * i) / (rows - 1);
          for (let j = 0; j < cols; j++) {
            const y = -0.118 + (0.236 * j) / (cols - 1);
            const o3 = (i * cols + j) * 3;
            P[o3] = outerX(z, y) + 0.004;
            P[o3 + 1] = y;
            P[o3 + 2] = z;
          }
        }
        // rows along +z, columns along +y: dI x dJ = -x, so flip to face outward
        mine('emissive', gridToGeometry(P, rows, cols, { flip: true }), { code: EmissiveCode.RAMP, aux: [0.12, 1.3] });
        for (let k = 0; k < 6; k++) {
          const z = vz0 + 0.05 + k * ((vz1 - vz0 - 0.1) / 5);
          const pth: V3[] = [-0.122, 0, 0.122].map((y) => [outerX(z, y) + 0.008, y, z] as V3);
          mine('trim', tube({ path: pth, radius: 0.0095, radial: 4, along: 1, capStart: true, capEnd: true }), { code: TrimCode.CARBON });
        }
      }
      // glowing edge lines along the skin (top and bottom)
      for (const sy of [1, -1]) {
        const pth: V3[] = [];
        for (let k = 0; k <= 8; k++) {
          const z = L0 + 0.08 + (k / 8) * 1.0;
          const u = (z - L0) / (IT.z1 - L0);
          pth.push([0.5 * lerpK(st, u, 'rx') + 0.004, sy * (lerpK(st, u, 'rt') * 0.96 + 0.004), z]);
        }
        mine('emissive', tube({ path: pth, radius: 0.009, radial: 4, along: 1, capStart: true, capEnd: true }), { code: EmissiveCode.RAMP, aux: [0.18, 2.0] });
      }
      // glowing underlay over the whole flat back (lights the open bay and the gap)
      mine('emissive', gridToGeometry(new Float32Array([-0.004, -0.14, L0 + 0.03, -0.004, 0.14, L0 + 0.03, -0.004, -0.1, IT.z1 - 0.2, -0.004, 0.1, IT.z1 - 0.2]), 2, 2, {}), { code: EmissiveCode.RAMP, aux: [0.1, 1.4] });
      // hinged carriage: two telescoping legs (fat sleeve + rod + gold joint ring) running in world +x, a stout cross bar,
      // lug blocks and a vertical hinge pin with gold knuckles
      const SL = 0.4; // sleeve length (local, along the rod line)
      for (const rz of [L0 + 0.26, L0 + 0.85]) {
        mine('trim', tube({ path: [[0, 0, rz], [-SL * hx, -SL * hy, rz]], radius: 0.055, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), { code: TrimCode.GUNMETAL });
        mine('trim', tube({ path: [[-SL * hx, -SL * hy, rz], [-1.25 * hx, -1.25 * hy, rz]], radius: 0.036, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), { code: TrimCode.CHROME });
        mine('trim', tube({ path: [[-(SL - 0.02) * hx, -(SL - 0.02) * hy, rz], [-(SL + 0.03) * hx, -(SL + 0.03) * hy, rz]], radius: 0.066, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), { code: TrimCode.GOLD });
        mine('trim', pillow(0.07, 0.12, 0.12, 0.5, 1, { pos: [-0.02, 0, rz] }), { code: TrimCode.GUNMETAL });
      }
      mine('trim', tube({ path: [[-0.5 * hx, -0.5 * hy, L0 + 0.26], [-0.5 * hx, -0.5 * hy, L0 + 0.85]], radius: 0.03, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), { code: TrimCode.TITANIUM });
      mine('trim', tube({ path: [[-0.05, -0.17, L0 + 0.55], [-0.05, 0.17, L0 + 0.55]], radius: 0.03, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), { code: TrimCode.TITANIUM });
      for (const sy of [-1, 1]) mine('trim', tube({ path: [[-0.05, sy * 0.15, L0 + 0.55], [-0.05, sy * 0.18, L0 + 0.55]], radius: 0.04, radial: c.seg(8, 6), along: 1, capStart: true, capEnd: true }), { code: TrimCode.GOLD });
      // fixed hardware in the pocket (both sides): glowing bay floor, socket collars, glow conduits (revealed when the module leaves)
      c.addMirrored('emissive', place(bayPatch(st, L0, c.seg(10, 8), -0.02)), { code: EmissiveCode.RAMP, aux: [0.03, 1.2] });
      for (const rz of [L0 + 0.26, L0 + 0.85]) {
        const col = lathe({ profile: [[-0.03, 0.072], [-0.004, 0.072], [0.008, 0.06]], segs: c.seg(14, 10), capEnd: true });
        xf(col, { rot: [0, Math.PI / 2, 0] }); // lathe axis Z -> local +x
        xf(col, { rot: [0, 0, flareA] }); // lay it along world +x (the rod line)
        xf(col, { pos: [0, 0, rz] });
        c.addMirrored('trim', place(col), { code: TrimCode.GUNMETAL });
      }
      for (const sy of [-1, 1]) {
        const pth: V3[] = [];
        for (let k = 0; k <= 8; k++) {
          const z = L0 + 0.12 + (k / 8) * 0.95;
          const u = (z - L0) / (IT.z1 - L0);
          pth.push([-0.012, sy * 0.8 * lerpK(st, u, 'rt'), z]);
        }
        c.addMirrored('emissive', place(tube({ path: pth, radius: 0.008, radial: 4, along: 1, capStart: true, capEnd: true })), { code: EmissiveCode.RAMP, aux: [0.2, 2.0] });
      }
    }

    // ───────── spoiler: one wing across the stern, splitting into two hinged, canted, swept fins ─────────
    const WZ = 3.28; // root leading edge
    const wSpan = 1.2;
    const wg = blade({
      span: wSpan, rootChord: 0.92, tipChord: 0.5, sweep: 0.42, dihedral: 0.03, thickness: 0.115, tipThickness: 0.08, camber: 0.05,
      stations: c.seg(6, 5), half: c.seg(8, 6), z0: WZ, roundTip: false,
    });
    xf(wg, { pos: [0.012, yW, 0] });
    c.addPair('paint', wg, fin, { code: PaintCode.PRIMARY });
    // tip end plate (cobalt), swept back, taller above the wing than below
    const ep = blade({ span: 0.46, rootChord: 0.56, tipChord: 0.34, sweep: 0.22, thickness: 0.05, tipThickness: 0.04, stations: 4, half: 6, z0: 3.66, roundTip: false });
    xf(ep, { rot: [0, 0, Math.PI / 2], pos: [0.012 + wSpan, yW - 0.12, 0] });
    c.addPair('paint', ep, fin, { code: PaintCode.SECONDARY });
    c.addPair('trim', tube({ path: [[0.012 + wSpan + 0.03, yW + 0.34, 3.86], [0.012 + wSpan + 0.03, yW + 0.34, 4.22]], radius: 0.012, radial: 5, along: 1, capStart: true, capEnd: true }), fin, { code: TrimCode.GOLD });
    // hinge barrel + gold end caps
    c.addPair('trim', cylinderZ(0.058, 0.058, 0.52, c.seg(12, 9), true, { pos: [hingeX, yW, 3.48] }), fin, { code: TrimCode.TITANIUM });
    for (const z of [3.455, 4.0]) c.addPair('trim', cylinderZ(0.068, 0.068, 0.025, c.seg(10, 8), true, { pos: [hingeX, yW, z] }), fin, { code: TrimCode.GOLD });
    // leading-edge energy conduit
    c.addPair('emissive', tube({
      path: [[0.07, yW + 0.012, WZ], [0.55, yW + 0.026, WZ + 0.18], [wSpan, yW + 0.04, WZ + 0.4]], radius: 0.013, radial: 5, along: 3,
    }), fin, { code: EmissiveCode.RAMP, aux: [0.2, 4.5] });
    // glowing spar line along the upper surface
    c.addPair('emissive', tube({
      path: [[0.08, yW + 0.1, WZ + 0.36], [0.64, yW + 0.07, WZ + 0.55], [wSpan, yW + 0.06, WZ + 0.62]], radius: 0.011, radial: 4, along: 3,
    }), fin, { code: EmissiveCode.RAMP, aux: [0.2, 4.5] });
    // trailing-edge lip
    c.addPair('trim', tube({ path: [[0.03, yW + 0.012, WZ + 0.92], [0.6, yW + 0.022, WZ + 0.78], [wSpan, yW + 0.04, WZ + 0.42 + 0.5]], radius: 0.009, radial: 4, along: 2 }), fin, { code: TrimCode.CARBON });
    // mounting plate + rails (the carriages slide on these)
    c.add('trim', xf(plate({ outline: [[-0.92, 3.52], [-0.8, 3.44], [0.8, 3.44], [0.92, 3.52], [0.92, 4.06], [0.8, 4.12], [-0.8, 4.12], [-0.92, 4.06]], thickness: 0.07, bevel: 0.02 }), { pos: [0, 0.9, 0] }), { code: TrimCode.GUNMETAL });
    for (const z of [3.6, 3.96]) c.add('trim', tube({ path: [[-0.82, 0.96, z], [0.82, 0.96, z]], radius: 0.016, radial: 8, along: 2, capStart: true, capEnd: true }), { code: TrimCode.CHROME });
    // carriage: shoe + pylon + clevis ears
    const py = blade({ span: 0.4, rootChord: 0.68, tipChord: 0.54, sweep: 0.13, thickness: 0.16, tipThickness: 0.14, stations: 4, half: 6, z0: 3.43, roundTip: false });
    xf(py, { rot: [0, 0, Math.PI / 2], pos: [0.065, 1.0, 0] });
    c.addPair('paint', py, carriage, { code: PaintCode.SECONDARY });
    c.addPair('trim', pillow(0.36, 0.05, 0.58, 0.6, 2, { pos: [0.19, 0.985, 3.75] }), carriage, { code: TrimCode.TITANIUM });
    // gussets (outboard) and a saddle cover under the hinge barrel
    for (const [z0, z1] of [[3.42, 3.64], [4.06, 3.92]] as const) {
      c.addPair('trim', tube({ path: [[0.132, 1.0, z0], [0.132, 1.27, z1]], radius: 0.024, radial: 5, along: 1, capStart: true, capEnd: true }), carriage, { code: TrimCode.GUNMETAL });
    }
    c.addPair('trim', cylinderZ(0.085, 0.085, 0.5, c.seg(10, 8), true, { pos: [hingeX, yW - 0.07, 3.48] }), carriage, { code: TrimCode.GUNMETAL });
    for (const z of [3.44, 4.0]) c.addPair('trim', pillow(0.1, 0.14, 0.04, 0.6, 1, { pos: [0.065, yW - 0.08, z] }), carriage, { code: TrimCode.GUNMETAL });

    if (c.hero) {
      // hinge bolt heads, rail end stops
      for (const z of [3.44, 4.025]) {
        for (const dy of [-0.04, 0.04]) c.addPair('trim', ellipsoid(0.014, 0.014, 0.01, 6, { pos: [hingeX, yW + dy, z] }), fin, { code: TrimCode.CHROME });
      }
      for (const sx of [1, -1]) {
        for (const z of [3.6, 3.96]) c.add('trim', pillow(0.05, 0.05, 0.07, 0.6, 1, { pos: [sx * 0.86, 0.975, z] }), { code: TrimCode.GUNMETAL });
      }
    }

    // ───────── exhaust ─────────
    for (const sx of [1, -1] as const) {
      const sp = sx > 0 ? sleeve.R : sleeve.L;
      const bp = sx > 0 ? bell.R : bell.L;
      const x = sx * 0.52;
      const y = 0.34;
      // fixed collar (flange, outer barrel, rolled lip, bore); a flagged row is a hard crease
      c.add('trim', lathe({
        profile: [[4.19, 0.34], [4.225, 0.34, true], [4.225, 0.285, true], [4.36, 0.275], [4.372, 0.262, true], [4.372, 0.238, true], [4.3, 0.236], [4.22, 0.236]],
        segs: c.seg(16, 12), center: [x, y, 0],
      }), { code: TrimCode.GUNMETAL });
      // stage 1 sleeve (rear lip, bore) + gold seal ring
      c.add('trim', lathe({
        profile: [[3.82, 0.226], [4.44, 0.226, true], [4.44, 0.208, true], [4.0, 0.208]], segs: c.seg(16, 12), center: [x, y, 0],
      }), { part: sp, code: TrimCode.TITANIUM });
      c.add('trim', lathe({ profile: [[4.388, 0.226], [4.396, 0.239], [4.424, 0.239], [4.432, 0.226]], segs: c.seg(16, 12), center: [x, y, 0] }), { part: sp, code: TrimCode.GOLD });
      // stage 2 rolled exit lip
      c.add('trim', lathe({ profile: [[4.468, 0.19], [4.48, 0.2], [4.5, 0.2], [4.508, 0.19]], segs: c.seg(16, 12), center: [x, y, 0] }), { part: bp, code: TrimCode.TITANIUM });
      // stage 2 bell + plume
      nozzleBell(c, { at: [x, y, 4.5], radius: 0.19, length: 0.55, part: bp, plumeLength: 4.4, shock: 5 });
    }

    // dark transom insert panel behind the boost bar and nozzles
    c.add('trim', superEllipsoid(0.92, 0.42, 0.012, 5, c.seg(12, 12), { pos: [0, 0.36, 4.2 + 0.002] }), { code: TrimCode.MATTE });
    // gold rim round the insert panel, diffuser fins between the nozzles
    c.add('trim', tube({ path: loopPath(0.925, 0.425, 5, c.seg(26, 18)).map((q) => [q[0], q[1] + 0.36, 4.2 + 0.016] as V3), radius: 0.009, radial: 4, along: 1 }), { code: TrimCode.GOLD });
    for (const fx of [-0.09, 0, 0.09]) c.add('trim', pillow(0.016, 0.3, 0.1, 0.5, 1, { pos: [fx, 0.2, 4.26] }), { code: TrimCode.TITANIUM });
    // ribbed heat-shield bands on the transom wings either side of the insert panel
    for (const sx of [1, -1]) {
      const nr = c.hero ? 5 : 3;
      for (let k = 0; k < nr; k++) {
        const x = sx * (0.955 + k * (c.hero ? 0.034 : 0.05));
        c.add('trim', tube({ path: [[x, 0.3, 4.2 + 0.006], [x, 0.66, 4.2 + 0.006]], radius: 0.013, radial: 4, along: 1, capStart: true, capEnd: true }), { code: TrimCode.TITANIUM });
      }
    }
    if (c.hero) {
      for (const sx of [1, -1]) {
        for (let k = 0; k < 10; k++) {
          const a = (k / 10) * Math.PI * 2;
          c.add('trim', ellipsoid(0.013, 0.013, 0.01, 6, { pos: [sx * 0.52 + Math.cos(a) * 0.312, 0.34 + Math.sin(a) * 0.312, 4.228] }), { code: TrimCode.CHROME });
        }
      }
    }
    ledBar(c, { at: [0, 0.76, 4.2 + 0.022], width: 1.5, height: 0.06, curve: 0.03 });

    // ───────── energy conduits on the hull ribs ─────────
    for (const sx of [1, -1] as const) {
      glow(c, hullPath(hull, K_CHINE_TOP, sx, [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.975], [-0.015, 0.012, 0]), 0.011);
      for (const z of [2.6, 2.95, 3.3, 3.65]) {
        const t = tOfZ(z);
        const pth: V3[] = [0.3, 0.42, 0.54, 0.64].map((yy) => [sx * (flankX(t, yy) + 0.012), yy, z] as V3);
        glow(c, pth, 0.009);
        // recessed housing: dark backplate with two slim gold rails; the conduit sits proud in the channel
        if (sx > 0) {
          const hp = new Float32Array(2 * 2 * 3);
          [0.27, 0.67].forEach((yy, i) => [-0.032, 0.032].forEach((dz, j) => {
            hp[(i * 2 + j) * 3] = flankX(t, yy) + 0.004; hp[(i * 2 + j) * 3 + 1] = yy; hp[(i * 2 + j) * 3 + 2] = z + dz;
          }));
          c.addMirrored('trim', gridToGeometry(hp, 2, 2, {}), { code: TrimCode.MATTE });
          for (const dz of [-0.034, 0.034]) {
            c.addMirrored('trim', tube({ path: [[flankX(t, 0.27) + 0.006, 0.27, z + dz], [flankX(t, 0.67) + 0.006, 0.67, z + dz]], radius: 0.007, radial: 3, along: 1, capStart: true, capEnd: true }), { code: TrimCode.GOLD });
          }
        }
      }
    }

    // hero-only hardware: deck cleats, mirror pods, mast puck
    if (c.hero) {
      for (const [x, z] of [[0.14, -3.7], [-0.14, -3.7], [0.98, 3.85], [-0.98, 3.85]] as const) {
        const t = tOfZ(z);
        const y = deckSurf(x, t);
        c.add('trim', capsuleZ(0.022, 0.16, 6, { pos: [x, y + 0.03, z] }), { code: TrimCode.TITANIUM });
        for (const dz of [-0.06, 0.06]) c.add('trim', ellipsoid(0.014, 0.03, 0.014, 6, { pos: [x, y + 0.012, z + dz] }), { code: TrimCode.TITANIUM });
      }
      for (const sx of [1, -1]) {
        c.add('trim', ellipsoid(0.045, 0.03, 0.07, 8, { pos: [sx * 0.62, deckY(tOfZ(-0.62)) + 0.2, -0.62] }), { code: TrimCode.GUNMETAL });
        c.add('trim', tube({ path: [[sx * 0.6, deckY(tOfZ(-0.62)) + 0.02, -0.6], [sx * 0.62, deckY(tOfZ(-0.62)) + 0.18, -0.62]], radius: 0.012, radial: 5, along: 1 }), { code: TrimCode.CARBON });
      }
      c.add('trim', ellipsoid(0.07, 0.035, 0.07, 8, { pos: [0, cowlSurf(0, 3.3) + 0.03, 3.3] }), { code: TrimCode.MATTE });
    }

    // anchors
    c.sternAnchor([0, 0.1, 4.28]);
    const cl = hullPath(hull, K_LIP, -1, [tOfZ(-1.8)])[0];
    const cr = hullPath(hull, K_LIP, 1, [tOfZ(-1.8)])[0];
    c.chines(cl, cr);
    c.cockpit([0, deckY(tOfZ(-1.0)) + 0.9, -1.0]);
  },
};

// ───────────────────────────── local helpers ─────────────────────────────

/** Cheap RAMP-emissive conduit (one ring per path point). */
function glow(c: CraftBuilder, path: ReadonlyArray<V3>, radius: number): void {
  c.add('emissive', tube({ path, radius, radial: c.seg(5, 4), along: 1, capStart: true, capEnd: true }), { code: EmissiveCode.RAMP, aux: [0.2, 2.2] });
}

function lerpK(st: ReadonlyArray<{ z: number; rx: number; rt: number }>, u: number, key: 'rx' | 'rt'): number {
  // value of a station property at normalised length u (0..1) across the station list (linear)
  const z0 = st[0].z;
  const z1 = st[st.length - 1].z;
  const z = z0 + u * (z1 - z0);
  for (let i = 0; i < st.length - 1; i++) {
    if (z <= st[i + 1].z) {
      const s = (z - st[i].z) / Math.max(1e-6, st[i + 1].z - st[i].z);
      return st[i][key] + (st[i + 1][key] - st[i][key]) * s;
    }
  }
  return st[st.length - 1][key];
}

/** Dark bay panel on the hull flank under the intake module: follows 0.84 of the module footprint, flat in the local frame. */
function bayPatch(st: ReadonlyArray<{ z: number; rx: number; rt: number }>, z0: number, rows: number, xOff: number): Geo {
  const nCol = 5;
  const P = new Float32Array(rows * nCol * 3);
  const L = st[st.length - 1].z - st[0].z;
  for (let i = 0; i < rows; i++) {
    const z = z0 + 0.04 + (i / (rows - 1)) * 1.05;
    const rt = lerpK(st, (z - st[0].z) / L, 'rt') * 1.04;
    for (let j = 0; j < nCol; j++) {
      const o3 = (i * nCol + j) * 3;
      P[o3] = xOff;
      P[o3 + 1] = -rt + (2 * rt * j) / (nCol - 1);
      P[o3 + 2] = z;
    }
  }
  // rows run along +z, columns along +y: normal = dI x dJ = -x, so flip it to face outward (+x)
  return gridToGeometry(P, rows, nCol, { flip: true });
}
