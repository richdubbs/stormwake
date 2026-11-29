/**
 * 08 KRAKEN-9: twin-turbine heavy cyber-cat.
 * Morph (spec): two colossal side-mounted jet nacelles swivel outward on heavy gantries with spinning glowing intake
 * blades and twin crimson-orange incandescent afterburners.
 *
 * Layout (starboard shown, port mirrored): two asymmetric armoured sidehulls, a central armoured pod carrying the
 * smoked-glass cockpit, a bow bridge and a stern bridge. Each nacelle rides on a swing-arm gantry (lofted truss,
 * vertical hinge column on the hull deck, hinge block on the nacelle flank rail).
 * Helpers: kraken.loft.ts (asymmetric ring loft), kraken.nacelle.ts, kraken.gantry.ts, kraken.layout.ts.
 */
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import { canopy, ledBar } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { gridToGeometry, mirrorX, xf } from '../kit/grid';
import { ellipsoid, fuselage, plate, tube, wing, type SectionStation } from '../kit/shapes';
import { fnOf, type Knots } from '../kit/spline';
import type { CraftDef } from './CraftDef';
import type * as THREE from 'three/webgpu';
import { buildGantry } from './kraken.gantry';
import {
  GANTRY_ANGLE, GANTRY_LIFT, GANTRY_SLIDE_X, HS, NAC_SLIDE_Z, NX, NY, PM, Z_BOW, Z_FAN, Z_LIP, Z_STERN,
} from './kraken.layout';
import { ringLoft, ringPath, type RingLoftOpts, type RingPoint } from './kraken.loft';
import { buildCradles, buildNacelle } from './kraken.nacelle';

const T25 = Array.from({ length: 25 }, (_, i) => i / 24);
const KN = (f: (t: number) => number): Knots => T25.map((t) => [t, f(t)] as const);

export const krakenCraft: CraftDef = {
  build(c: CraftBuilder): void {
    // ═════════════════════════ sidehull (asymmetric ring loft) ═════════════════════════
    const mC = fnOf([[0, 1.24], [0.08, 1.29], [0.22, 1.39], [0.4, 1.44], [0.8, 1.43], [1, 1.39]]);
    const hW = fnOf([[0, 0], [0.025, 0.06], [0.09, 0.3], [0.2, 0.49], [0.32, 0.555], [0.7, 0.56], [0.9, 0.5], [1, 0.43]]);
    const yDk = fnOf([[0, 1.28], [0.03, 1.2], [0.1, 1.06], [0.2, 0.98], [0.35, 0.9], [0.6, 0.8], [0.8, 0.72], [1, 0.66]]);
    const yMid = fnOf([[0, 0.7], [0.1, 0.52], [0.3, 0.42], [1, 0.4]]);
    const yCh = fnOf([[0, 0.5], [0.05, 0.22], [0.14, 0.04], [0.4, -0.03], [1, -0.03]]);
    const yKl = fnOf([[0, 0.45], [0.05, 0.2], [0.14, -0.2], [0.3, -0.48], [0.62, -0.58], [1, -0.5]]);
    // boat-tail: the outboard shoulder rolls inward over the last fifth so the transom is not a box
    const tail = (t: number): number => { const k = Math.min(1, Math.max(0, (t - 0.76) / 0.24)); return k * k * (3 - 2 * k); };
    const pts: RingPoint[] = [
      { x: KN((t) => mC(t) - 0.05), y: KN((t) => yDk(t) - 0.03 - 0.05 * tail(t)) },
      { x: KN((t) => mC(t) + 0.88 * hW(t) * (1 - 0.3 * tail(t))), y: KN((t) => yDk(t) + 0.08 - 0.13 * tail(t)), sharp: true },
      { x: KN((t) => mC(t) + hW(t) * (1 - 0.14 * tail(t))), y: KN((t) => yMid(t) - 0.08 * tail(t)) },
      { x: KN((t) => mC(t) + 0.6 * hW(t) * (1 - 0.1 * tail(t))), y: KN((t) => yCh(t) + 0.06 * tail(t)), sharp: true },
      { x: KN(mC), y: KN(yKl), sharp: true },
      { x: KN((t) => mC(t) - 0.8 * hW(t)), y: KN(yCh), sharp: true },
      { x: KN((t) => mC(t) - hW(t)), y: KN(yMid) },
      { x: KN((t) => mC(t) - 0.9 * hW(t)), y: KN((t) => yDk(t) - 0.07), sharp: true },
    ];
    const nSt = c.seg(30, 24);
    const hullOpts: RingLoftOpts = {
      z0: Z_BOW, z1: Z_STERN, points: pts, stations: nSt, capStern: true,
      stationsT: Array.from({ length: nSt }, (_, i) => Math.pow(i / (nSt - 1), 1.3)),
      spans: c.hero ? [4, 2, 2, 1, 1, 2, 2, 2] : [2, 2, 2, 1, 1, 1, 1, 2],
    };
    c.addMirrored('paint', ringLoft(hullOpts), { code: PaintCode.LIVERY });

    // gunwale rail, chine + flank conduits, bow ridge blade, foredeck armour pads
    const nr = c.seg(14, 10);
    const rts = Array.from({ length: nr }, (_, i) => 0.1 + (0.88 * i) / (nr - 1));
    c.addMirrored('trim', tube({ path: ringPath(hullOpts, 1, rts, [0.012, 0.018, 0]), radius: 0.032, radial: c.seg(6, 5), along: 1 }), { code: TrimCode.CARBON });
    const nc = c.seg(9, 7);
    const cts = Array.from({ length: nc }, (_, i) => 0.18 + (0.8 * i) / (nc - 1));
    c.addMirrored('emissive', tube({ path: ringPath(hullOpts, 3, cts, [0.012, 0.0, 0]), radius: 0.014, radial: c.seg(6, 5), along: 1 }), { code: EmissiveCode.RAMP, aux: [0.2, 4.5] });
    c.addMirrored('emissive', tube({ path: ringPath(hullOpts, 2, cts, [0.012, 0.0, 0]), radius: 0.012, radial: c.seg(6, 5), along: 1 }), { code: EmissiveCode.RAMP, aux: [0.2, 4.5] });
    const bz = [-4.94, -4.6, -4.2, -3.7, -3.3];
    const bladeSt: SectionStation[] = bz.map((z, i) => {
      const t = (z - Z_BOW) / (Z_STERN - Z_BOW);
      return { z, cx: mC(t), cy: yDk(t) - 0.06, rx: [0.01, 0.1, 0.18, 0.16, 0.03][i], rt: [0.02, 0.12, 0.2, 0.14, 0.02][i], rb: 0.1, n: 1.8 };
    });
    c.addMirrored('paint', fuselage({ stations: bladeSt, around: c.seg(10, 8), capEnd: true }), { code: PaintCode.SECONDARY });
    for (const z of [-2.95]) {
      const t = (z - Z_BOW) / (Z_STERN - Z_BOW);
      c.addMirrored('paint', ellipsoid(0.2, 0.05, 0.5, c.seg(10, 8), { pos: [mC(t) - 0.05, yDk(t) - 0.02, z] }), { code: PaintCode.SECONDARY });
    }

    // ═════════════════════════ central pod (cockpit + engine spine) ═════════════════════════
    const podSt: SectionStation[] = [
      { z: -4.55, cx: 0, cy: 0.58, rx: 0.04, rt: 0.05, rb: 0.05, n: 2 },
      { z: -4.25, cy: 0.64, rx: 0.2, rt: 0.14, rb: 0.17, n: 2.4 },
      { z: -3.8, cy: 0.7, rx: 0.36, rt: 0.22, rb: 0.26, n: 2.8 },
      { z: -3.0, cy: 0.74, rx: 0.47, rt: 0.28, rb: 0.32, n: 3.2 },
      { z: -1.6, cy: 0.76, rx: 0.49, rt: 0.3, rb: 0.34, n: 3.4 },
      { z: 0.6, cy: 0.78, rx: 0.49, rt: 0.3, rb: 0.36, n: 3.4 },
      { z: 2.6, cy: 0.78, rx: 0.49, rt: 0.3, rb: 0.36, n: 3.4 },
      { z: 3.9, cy: 0.76, rx: 0.5, rt: 0.27, rb: 0.34, n: 3.4 },
    ];
    c.add('paint', fuselage({ stations: podSt, around: c.seg(18, 12), subdivide: c.hero ? 1 : 0, capEnd: true }), { code: PaintCode.LIVERY });

    // dorsal radiator fins along the pod spine, between the nacelles
    const finZ = [-0.55, 0.3, 1.15, 2.0, 2.85];
    finZ.forEach((z, i) => {
      const fin = wing({ span: 0.3 - i * 0.012, rootChord: 0.62, tipChord: 0.36, sweep: 0.26, thickness: 0.09, tipThickness: 0.08, flat: true, roundTip: false, stations: 3, half: c.hero ? 4 : 3 });
      xf(fin, { rot: [0, 0, Math.PI / 2], pos: [0, 1.04, z] });
      c.add('trim', fin, { code: TrimCode.CARBON });
    });
    c.add('emissive', tube({ path: [[0, 1.1, -0.6], [0, 1.1, 1.5], [0, 1.1, 3.4]], radius: 0.018, radial: c.seg(6, 5), along: 2, capStart: true, capEnd: true }), { code: EmissiveCode.RAMP, aux: [0.2, 4.5] });

    // stern bridge: a heavy cross-beam with a flat transom face for the boost-bar LED
    const sternSt: SectionStation[] = [
      { z: 3.6, cx: 0, cy: 0.62, rx: 0.95, rt: 0.3, rb: 0.3, n: 4 },
      { z: 4.1, cy: 0.62, rx: 0.97, rt: 0.31, rb: 0.31, n: 4.4 },
      { z: 4.8, cy: 0.62, rx: 0.97, rt: 0.31, rb: 0.31, n: 4.4 },
    ];
    c.add('paint', fuselage({ stations: sternSt, around: c.seg(24, 16), capEnd: true }), { code: PaintCode.PRIMARY });
    ledBar(c, { at: [0, 0.64, 4.8 + 0.004], width: 1.5, height: 0.07, curve: 0.03 });

    // bow bridge: thick lens beam from the pod flanks across to the hull inner walls
    const bowBridge = wing({ span: 0.62, rootChord: 1.2, tipChord: 1.0, thickness: 0.2, tipThickness: 0.2, stations: c.seg(5, 4), half: c.seg(8, 6), roundTip: false });
    xf(bowBridge, { pos: [0.42, 0.58, -3.55] });
    c.addMirrored('paint', bowBridge, { code: PaintCode.PRIMARY });

    // bridge deck between pod and hull under the nacelles
    const deck = plate({ outline: [[0.46, -1.5], [0.95, -1.3], [0.95, 3.7], [0.46, 3.7]], thickness: 0.16, bevel: 0.04 });
    xf(deck, { pos: [0, 0.68, 0] });
    c.addMirrored('paint', deck, { code: PaintCode.PRIMARY });

    // ═════════════════════════ cockpit ═════════════════════════
    const zc = -3.05;
    c.add('paint', ellipsoid(0.5, 0.12, 1.1, c.seg(14, 10), { pos: [0, 0.98, zc] }), { code: PaintCode.SECONDARY });
    canopy(c, { at: [0, 1.03, zc], length: 1.85, width: 0.82, height: 0.5, rake: 0.65 });

    // ═════════════════════════ rig: gantry swing arms, nacelles, jaws, vent hoods, fans ═════════════════════════
    const gantry = c.pair({
      name: 'gantry', pivot: HS, axis: [0, 1, 0], angle: GANTRY_ANGLE, slide: [GANTRY_SLIDE_X, GANTRY_LIFT, 0], window: [0.08, 0.72], ease: 'smooth',
    });
    // the nacelle telescopes aft through its saddle (rail on the flank) at the end of the swing
    const nac = c.pair({ name: 'nacelle', pivot: PM, slide: [0, 0, NAC_SLIDE_Z], window: [0.5, 1.0], ease: 'out', parentPair: gantry });
    const jawU = c.pair({
      name: 'jawU', pivot: [NX, NY + 0.46, Z_LIP - 0.02], axis: [1, 0, 0], angle: 1.15, window: [0.0, 0.42], ease: 'out', parentPair: nac,
    });
    const jawL = c.pair({
      name: 'jawL', pivot: [NX, NY - 0.46, Z_LIP - 0.02], axis: [1, 0, 0], angle: -0.75, window: [0.05, 0.47], ease: 'out', parentPair: nac,
    });
    // armoured flank door on each hull: hinged along its top edge, swings out to uncover a glowing gill vent
    gillDoors(c, hullOpts, mC, hW);
    const fan = c.pair({ name: 'fan', pivot: [NX, NY, Z_FAN], spin: { axis: [0, 0, 1], rate: 30 }, parentPair: nac });

    buildCradles(c, (z) => yDk((z - Z_BOW) / (Z_STERN - Z_BOW)) - 0.06);
    for (const sx of [1, -1] as const) {
      const k = sx > 0 ? 'R' : 'L';
      buildNacelle(c, sx, { nac: nac[k], jawU: jawU[k], jawL: jawL[k], fan: fan[k] });
      buildGantry(c, sx, gantry[k]);
    }

    // ═════════════════════════ anchors ═════════════════════════
    c.sternAnchor([0, 0.1, 4.85]);
    c.chines([-1.78, 0.0, -2.9], [1.78, 0.0, -2.9]);
    c.cockpit([0, 1.95, zc - 1.25]);
  },
};

// ───────────────────────────── hull flank gill doors ─────────────────────────────

/**
 * A long armour door on each hull's outer flank. The door is a thin lofted slab that follows the hull's flank lines, hinged
 * along its top edge; beneath it a glowing gill vent (emissive ramp) is revealed when it swings out. 
 */
function gillDoors(c: CraftBuilder, hull: RingLoftOpts, mC: (t: number) => number, hW: (t: number) => number): void {
  const t0 = 0.4;
  const t1 = 0.8;
  const n = c.seg(6, 5);
  const ts = Array.from({ length: n }, (_, i) => t0 + ((t1 - t0) * i) / (n - 1));
  const p1 = ringPath(hull, 1, ts);
  const p2 = ringPath(hull, 2, ts);
  const p3 = ringPath(hull, 3, ts);
  void mC; void hW;
  const lerp3 = (a: number[], b: number[], k: number): number[] => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  const slab = (kTop: number, kBot: number, out: number, inn: number, zPad: number): THREE.BufferGeometry => {
    // 4 flat faces, each its own pair of columns (the kit's crease semantics drop the strip between runs otherwise)
    const P = new Float32Array(ts.length * 8 * 3);
    for (let i = 0; i < ts.length; i++) {
      const u = lerp3(p2[i], p1[i], kTop);
      const d = lerp3(p2[i], p3[i], kBot);
      let nx = u[1] - d[1];
      let ny = -(u[0] - d[0]);
      const l = Math.hypot(nx, ny) || 1;
      nx /= l; ny /= l;
      if (nx < 0) { nx = -nx; ny = -ny; }
      const z = i === 0 ? u[2] + zPad : i === ts.length - 1 ? u[2] - zPad : u[2];
      const ring = [
        [u[0] + nx * out, u[1] + ny * out], [d[0] + nx * out, d[1] + ny * out],
        [d[0] + nx * inn, d[1] + ny * inn], [u[0] + nx * inn, u[1] + ny * inn],
      ];
      for (let f = 0; f < 4; f++) {
        for (let e = 0; e < 2; e++) {
          const q = ring[(f + e) % 4];
          const o3 = (i * 8 + f * 2 + e) * 3;
          P[o3] = q[0]; P[o3 + 1] = q[1]; P[o3 + 2] = z;
        }
      }
    }
    return gridToGeometry(P, ts.length, 8, { closedCols: true, breakCol: [true, false, true, false, true, false, true, false], capStart: true, capEnd: true });
  };
  const mid = Math.floor(ts.length / 2);
  const top = lerp3(p2[mid], p1[mid], 0.3);
  const door = c.pair({
    name: 'gill', pivot: [top[0], top[1], top[2]], axis: [0, 0, 1], angle: 0.8, window: [0.28, 0.78], ease: 'smooth',
  });
  c.add('paint', slab(0.3, 0.55, 0.05, 0.0, 0), { part: door.R, code: PaintCode.PRIMARY });
  c.add('paint', mirrorX(slab(0.3, 0.55, 0.05, 0.0, 0)), { part: door.L, code: PaintCode.PRIMARY });
  const vent = slab(0.34, 0.5, 0.014, 0.0, 0.06);
  c.add('emissive', vent, { code: EmissiveCode.RAMP, aux: [0.25, 4.5] });
  c.add('emissive', mirrorX(slab(0.34, 0.5, 0.014, 0.0, 0.06)), { code: EmissiveCode.RAMP, aux: [0.25, 4.5] });
}
