/**
 * 08 KRAKEN-9: twin-turbine heavy cyber-cat.
 * Morph (spec): two colossal side-mounted jet nacelles swivel outward on heavy gantries with spinning glowing intake
 * blades and twin crimson-orange incandescent afterburners.
 *
 * Layout (starboard shown, port mirrored): two asymmetric armoured sidehulls, a central armoured pod carrying the
 * smoked-glass cockpit, a bow bridge and a stern bridge. Each nacelle rides on a swing-arm gantry (lofted truss,
 * vertical hinge column on the hull deck, hinge block on the nacelle flank) plus a four-bar brace link on the aft collar.
 * Helpers: kraken.loft.ts (asymmetric ring loft), kraken.nacelle.ts, kraken.gantry.ts, kraken.layout.ts.
 */
import * as THREE from 'three/webgpu';
import { PaintCode } from '../kit/codes';
import { canopy, ledBar } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { xf } from '../kit/grid';
import { ellipsoid, fuselage, plate, wing, type SectionStation } from '../kit/shapes';
import { fnOf, type Knots, type V3 } from '../kit/spline';
import type { CraftDef } from './CraftDef';
import { buildBrace, buildGantry } from './kraken.gantry';
import {
  B0, GANTRY_ANGLE, GANTRY_LIFT, GANTRY_SLIDE_X, HS, NAC_REL, NX, NY, PM, Z_BOW, Z_FAN, Z_LIP, Z_STERN,
} from './kraken.layout';
import { ringLoft, type RingLoftOpts, type RingPoint } from './kraken.loft';
import { buildCradles, buildNacelle } from './kraken.nacelle';

const T25 = Array.from({ length: 25 }, (_, i) => i / 24);
const KN = (f: (t: number) => number): Knots => T25.map((t) => [t, f(t)] as const);
const V = (p: V3): THREE.Vector3 => new THREE.Vector3(p[0], p[1], p[2]);

export const krakenCraft: CraftDef = {
  build(c: CraftBuilder): void {
    // ═════════════════════════ sidehull (asymmetric ring loft) ═════════════════════════
    const mC = fnOf([[0, 1.24], [0.08, 1.29], [0.22, 1.39], [0.4, 1.44], [1, 1.44]]);
    const hW = fnOf([[0, 0], [0.025, 0.06], [0.09, 0.3], [0.2, 0.49], [0.32, 0.555], [0.88, 0.56], [1, 0.54]]);
    const yDk = fnOf([[0, 1.12], [0.04, 1.04], [0.12, 0.96], [0.26, 0.91], [0.55, 0.86], [0.8, 0.83], [1, 0.8]]);
    const yMid = fnOf([[0, 0.7], [0.1, 0.52], [0.3, 0.42], [1, 0.4]]);
    const yCh = fnOf([[0, 0.5], [0.05, 0.22], [0.14, 0.04], [0.4, -0.03], [1, -0.03]]);
    const yKl = fnOf([[0, 0.45], [0.05, 0.2], [0.14, -0.2], [0.3, -0.48], [0.62, -0.58], [1, -0.5]]);
    const pts: RingPoint[] = [
      { x: KN((t) => mC(t)), y: KN(yDk) },
      { x: KN((t) => mC(t) + 0.9 * hW(t)), y: KN((t) => yDk(t) - 0.05), sharp: true },
      { x: KN((t) => mC(t) + hW(t)), y: KN(yMid) },
      { x: KN((t) => mC(t) + 0.6 * hW(t)), y: KN(yCh), sharp: true },
      { x: KN(mC), y: KN(yKl), sharp: true },
      { x: KN((t) => mC(t) - 0.8 * hW(t)), y: KN(yCh), sharp: true },
      { x: KN((t) => mC(t) - hW(t)), y: KN(yMid) },
      { x: KN((t) => mC(t) - 0.9 * hW(t)), y: KN((t) => yDk(t) - 0.07), sharp: true },
    ];
    const nSt = c.seg(34, 26);
    const hullOpts: RingLoftOpts = {
      z0: Z_BOW, z1: Z_STERN, points: pts, stations: nSt, capStern: true,
      stationsT: Array.from({ length: nSt }, (_, i) => Math.pow(i / (nSt - 1), 1.3)),
      spans: [c.hero ? 4 : 3, 2, 2, 1, 1, 2, 2, 2],
    };
    c.addMirrored('paint', ringLoft(hullOpts), { code: PaintCode.LIVERY });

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

    // ═════════════════════════ rig: gantry swing arms, nacelles, jaws, fans, brace links ═════════════════════════
    const gantry = c.pair({
      name: 'gantry', pivot: HS, axis: [0, 1, 0], angle: GANTRY_ANGLE, slide: [GANTRY_SLIDE_X, GANTRY_LIFT, 0], window: [0.08, 0.74], ease: 'smooth',
    });
    const nac = c.pair({
      name: 'nacelle', pivot: PM, axis: [0, 1, 0], angle: NAC_REL, window: [0.16, 0.86], ease: 'smooth', parentPair: gantry,
    });
    const link = solveLink(c, nac.R);
    const brace = c.pair({
      name: 'brace', pivot: link.A, axis: [0, 1, 0], angle: link.angle, slide: [0, GANTRY_LIFT, 0], window: [0.08, 0.74], ease: 'smooth',
    });
    const jawU = c.pair({
      name: 'jawU', pivot: [NX, NY + 0.42, Z_LIP - 0.1], axis: [1, 0, 0], angle: 0.85, window: [0.0, 0.4], ease: 'out', parentPair: nac,
    });
    const jawL = c.pair({
      name: 'jawL', pivot: [NX, NY - 0.42, Z_LIP - 0.1], axis: [1, 0, 0], angle: -0.6, window: [0.04, 0.44], ease: 'out', parentPair: nac,
    });
    const fan = c.pair({ name: 'fan', pivot: [NX, NY, Z_FAN], spin: { axis: [0, 0, 1], rate: 30 }, parentPair: nac });

    buildCradles(c, 0.8);
    for (const sx of [1, -1] as const) {
      const k = sx > 0 ? 'R' : 'L';
      buildNacelle(c, sx, { nac: nac[k], jawU: jawU[k], jawL: jawL[k], fan: fan[k] });
      buildGantry(c, sx, gantry[k]);
      buildBrace(c, sx, brace[k], link.A);
    }

    // ═════════════════════════ anchors ═════════════════════════
    c.sternAnchor([0, 0.1, 4.85]);
    c.chines([-1.78, 0.0, -2.9], [1.78, 0.0, -2.9]);
    c.cockpit([0, 1.95, zc - 1.25]);
  },
};

// ───────────────────────────── four-bar link solver ─────────────────────────────

/** Find the hull anchor A and the rotation of the aft brace link so that its end meets the nacelle lug B at morph 1. */
function solveLink(c: CraftBuilder, nacR: number): { A: V3; angle: number } {
  c.rig.evaluate(1, 0, 0, 0);
  const b1 = new THREE.Vector3();
  c.rig.transformPoint(nacR, V(B0), b1);
  c.rig.evaluate(0, 0, 0, 0);
  // perpendicular bisector of B0 -> B1 in the XZ plane; pick the point forward of the lug (on the hull deck)
  const mx = (B0[0] + b1.x) / 2;
  const mz = (B0[2] + b1.z) / 2;
  const dx = b1.x - B0[0];
  const dz = b1.z - B0[2];
  const dl = Math.hypot(dx, dz);
  const px = -dz / dl;
  const pz = dx / dl;
  const s = -0.95;
  const A: V3 = [mx + px * s, B0[1], mz + pz * s];
  const a0 = Math.atan2(B0[0] - A[0], B0[2] - A[2]);
  const a1 = Math.atan2(b1.x - A[0], b1.z - A[2]);
  return { A, angle: a1 - a0 };
}
