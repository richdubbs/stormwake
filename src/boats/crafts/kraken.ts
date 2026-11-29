/**
 * 08 KRAKEN-9: twin-turbine heavy cyber-cat.
 * Morph (spec): two colossal side-mounted jet nacelles swivel outward on heavy gantries with spinning glowing intake
 * blades and twin crimson-orange incandescent afterburners.
 *
 * Layout (starboard shown, port mirrored): two asymmetric armoured sidehulls, a central armoured pod carrying the
 * smoked-glass cockpit, a bow bridge and a stern bridge. Each nacelle rides on a swing-arm gantry (lofted truss,
 * vertical hinge tower on the hull deck, turntable under the nacelle) and a four-bar brace link on the aft collar.
 */
import * as THREE from 'three/webgpu';
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import { canopy, conduit, ledBar, nozzleBell } from '../kit/components';
import type { CraftBuilder } from '../kit/craftBuilder';
import { mirrorX, xf } from '../kit/grid';
import { ROOT, type PartId } from '../kit/rig';
import { cylinderZ, ellipsoid, fuselage, lathe, pillow, plate, torusZ, tube, wing, type SectionStation } from '../kit/shapes';
import { fnOf, type Knots, type V3 } from '../kit/spline';
import type { CraftDef } from './CraftDef';
import { ringLoft, ringPath, type RingLoftOpts, type RingPoint } from './kraken.loft';

// ───────────────────────────── layout constants (rest pose, starboard side) ─────────────────────────────

const Z_BOW = -4.9;
const Z_STERN = 4.9;
/** Nacelle axis (x, y) and its length stations. */
const NX = 1.05;
const NY = 1.3;
const Z_LIP = -1.28;
const Z_EXIT = 3.65;
const Z_FAN = -0.78;
/** Gantry hinge tower and the turntable under the nacelle. */
const HS: V3 = [1.58, 0.9, -0.4];
const PM: V3 = [1.05, 0.9, 0.9];
const GANTRY_ANGLE = 0.92;
const GANTRY_LIFT = 0.16;
/** Net nacelle yaw when deployed (tail outward). */
const NAC_YAW = 0.5;
/** Aft collar lug on the nacelle that the brace link grabs (rest). */
const B0: V3 = [NX + 0.3, NY - 0.3, 2.45];

const T25 = Array.from({ length: 25 }, (_, i) => i / 24);
const KN = (f: (t: number) => number): Knots => T25.map((t) => [t, f(t)] as const);

const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

/** Cylinder with its axis along +Y, base at `at`. */
function cylY(r0: number, r1: number, h: number, segs: number, at: V3, caps = true): THREE.BufferGeometry {
  return xf(cylinderZ(r0, r1, h, segs, caps), { rot: [-Math.PI / 2, 0, 0], pos: at });
}

export const krakenCraft: CraftDef = {
  build(c: CraftBuilder): void {
    // ═════════════════════════ sidehull (asymmetric ring loft) ═════════════════════════
    const mC = fnOf([[0, 1.24], [0.08, 1.29], [0.22, 1.39], [0.4, 1.44], [1, 1.44]]);
    const hW = fnOf([[0, 0], [0.025, 0.06], [0.09, 0.3], [0.2, 0.49], [0.32, 0.555], [0.88, 0.56], [1, 0.54]]);
    const yDk = fnOf([[0, 0.8], [0.05, 0.88], [0.14, 0.92], [0.3, 0.9], [0.55, 0.85], [0.8, 0.82], [1, 0.78]]);
    const yMid = fnOf([[0, 0.6], [0.1, 0.5], [0.3, 0.42], [1, 0.4]]);
    const yCh = fnOf([[0, 0.45], [0.05, 0.22], [0.14, 0.04], [0.4, -0.03], [1, -0.03]]);
    const yKl = fnOf([[0, 0.4], [0.05, 0.2], [0.14, -0.2], [0.3, -0.48], [0.62, -0.58], [1, -0.5]]);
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
      { z: -4.55, cx: 0, cy: 0.56, rx: 0.04, rt: 0.05, rb: 0.05, n: 2 },
      { z: -4.25, cy: 0.6, rx: 0.2, rt: 0.14, rb: 0.17, n: 2.4 },
      { z: -3.8, cy: 0.66, rx: 0.38, rt: 0.22, rb: 0.26, n: 2.8 },
      { z: -3.0, cy: 0.7, rx: 0.5, rt: 0.28, rb: 0.32, n: 3.2 },
      { z: -1.6, cy: 0.72, rx: 0.54, rt: 0.3, rb: 0.34, n: 3.4 },
      { z: 0.6, cy: 0.74, rx: 0.55, rt: 0.3, rb: 0.36, n: 3.4 },
      { z: 2.6, cy: 0.74, rx: 0.55, rt: 0.3, rb: 0.36, n: 3.4 },
      { z: 3.9, cy: 0.72, rx: 0.52, rt: 0.27, rb: 0.34, n: 3.4 },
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
    const zc = -2.55;
    c.add('paint', ellipsoid(0.52, 0.12, 1.15, c.seg(14, 10), { pos: [0, 0.94, zc] }), { code: PaintCode.SECONDARY });
    canopy(c, { at: [0, 0.99, zc], length: 1.9, width: 0.84, height: 0.5, rake: 0.65 });

    // ═════════════════════════ rig: gantry swing arms, nacelles, jaws, fans, brace links ═════════════════════════
    const gantry = c.pair({
      name: 'gantry', pivot: HS, axis: [0, 1, 0], angle: GANTRY_ANGLE, slide: [0, GANTRY_LIFT, 0], window: [0.1, 0.75], ease: 'smooth',
    });
    const nac = c.pair({
      name: 'nacelle', pivot: PM, axis: [0, 1, 0], angle: NAC_YAW - GANTRY_ANGLE, window: [0.18, 0.88], ease: 'smooth', parentPair: gantry,
    });
    // brace link anchor from the four-bar closing condition (solved from the evaluated rig)
    const link = solveLink(c, nac.R);
    const brace = c.pair({
      name: 'brace', pivot: link.A, axis: [0, 1, 0], angle: link.angle, slide: [0, GANTRY_LIFT, 0], window: [0.1, 0.75], ease: 'smooth',
    });
    const jawU = c.pair({
      name: 'jawU', pivot: [NX, NY + 0.34, Z_LIP - 0.1], axis: [1, 0, 0], angle: 0.8, window: [0.0, 0.4], ease: 'out', parentPair: nac,
    });
    const jawL = c.pair({
      name: 'jawL', pivot: [NX, NY - 0.34, Z_LIP - 0.1], axis: [1, 0, 0], angle: -0.55, window: [0.04, 0.44], ease: 'out', parentPair: nac,
    });
    const fanP = c.pair({
      name: 'fan', pivot: [NX, NY, Z_FAN], spin: { axis: [0, 0, 1], rate: 30 }, parentPair: nac,
    });

    for (const sx of [1, -1] as const) {
      const side = sx > 0 ? 'R' : 'L';
      const P = (pair: { R: PartId; L: PartId }): PartId => pair[side];
      buildNacelle(c, sx, P(nac), P(jawU), P(jawL), P(fanP));
      buildGantry(c, sx, P(gantry), P(nac));
      buildBrace(c, sx, P(brace), link.A);
    }

    // ═════════════════════════ anchors ═════════════════════════
    c.sternAnchor([0, 0.1, 4.85]);
    c.chines([-1.78, 0.0, -2.9], [1.78, 0.0, -2.9]);
    c.cockpit([0, 1.95, zc - 1.25]);
    void ROOT; void conduit; void pillow; void lathe; void torusZ; void tube; void mirrorX; void ringPath; void V; void cylY;
    void EmissiveCode; void TrimCode; void nozzleBell;
  },
};

// ───────────────────────────── four-bar link solver ─────────────────────────────

/** Find the hull anchor A and the rotation of the aft brace link so that its end meets the nacelle lug B at morph 1. */
function solveLink(c: CraftBuilder, nacR: PartId): { A: V3; angle: number } {
  c.rig.evaluate(1, 0, 0, 0);
  const b1 = new THREE.Vector3();
  c.rig.transformPoint(nacR, V(...B0), b1);
  c.rig.evaluate(0, 0, 0, 0);
  // perpendicular bisector of B0 -> B1 in the XZ plane; pick the point forward of the lug (inside the hull deck)
  const mx = (B0[0] + b1.x) / 2;
  const mz = (B0[2] + b1.z) / 2;
  const dx = b1.x - B0[0];
  const dz = b1.z - B0[2];
  const dl = Math.hypot(dx, dz);
  const px = -dz / dl;
  const pz = dx / dl;
  const s = -0.95;
  const A: V3 = [mx + px * s, 1.0, mz + pz * s];
  const a0 = Math.atan2(B0[0] - A[0], B0[2] - A[2]);
  const a1 = Math.atan2(b1.x - A[0], b1.z - A[2]);
  return { A, angle: a1 - a0 };
}

// ───────────────────────────── nacelle ─────────────────────────────

function buildNacelle(c: CraftBuilder, sx: 1 | -1, nac: PartId, jawU: PartId, jawL: PartId, fanP: PartId): void {
  const add = (g: THREE.BufferGeometry, group: Parameters<CraftBuilder['add']>[0], part: PartId, opts: { code?: number; aux?: readonly [number, number] } = {}): void => {
    c.add(group, sx > 0 ? g : mirrorX(g), { part, ...opts });
  };
  const around = c.seg(22, 14);
  // outer body, split in two so the middle can be an exposed turbine
  const fore = fuselage({
    stations: [
      { z: Z_LIP, cx: NX, cy: NY, rx: 0.44, n: 2 },
      { z: Z_LIP + 0.16, cx: NX, cy: NY, rx: 0.465, n: 2 },
      { z: -0.55, cx: NX, cy: NY, rx: 0.48, n: 2 },
      { z: 0.2, cx: NX, cy: NY, rx: 0.455, n: 2 },
      { z: 1.0, cx: NX, cy: NY, rx: 0.46, n: 2 },
      { z: 1.6, cx: NX, cy: NY, rx: 0.44, n: 2 },
    ],
    around, subdivide: c.hero ? 1 : 0, capEnd: true,
  });
  add(fore, 'paint', nac, { code: PaintCode.PRIMARY });
  const aft = fuselage({
    stations: [
      { z: 2.3, cx: NX, cy: NY, rx: 0.43, n: 2 },
      { z: 2.7, cx: NX, cy: NY, rx: 0.43, n: 2 },
      { z: 3.15, cx: NX, cy: NY, rx: 0.37, n: 2 },
      { z: Z_EXIT - 0.3, cx: NX, cy: NY, rx: 0.34, n: 2 },
    ],
    around, capStart: true,
  });
  add(aft, 'paint', nac, { code: PaintCode.PRIMARY });
  // exposed turbine core between the halves
  add(lathe({ profile: [[1.55, 0.3], [1.7, 0.32], [1.95, 0.3], [2.2, 0.32], [2.35, 0.3]], segs: around, center: [NX, NY, 0], capStart: true, capEnd: true }), 'trim', nac, { code: TrimCode.GUNMETAL });
  add(torusZ(0.33, 0.025, 5, around, { pos: [NX, NY, 1.95] }), 'emissive', nac, { code: EmissiveCode.RAMP, aux: [0.3, 4] });

  // nozzle (plume rides the nacelle part)
  // lip ring + inner duct + glow core + fan
  add(torusZ(0.455, 0.03, 6, around, { pos: [NX, NY, Z_LIP + 0.02] }), 'trim', nac, { code: TrimCode.TITANIUM });
  add(lathe({ profile: [[Z_LIP, 0.43], [Z_FAN + 0.05, 0.4], [Z_FAN + 0.15, 0.36]], segs: around, center: [NX, NY, 0], flip: true }), 'trim', nac, { code: TrimCode.GUNMETAL });
  add(lathe({ profile: [[Z_FAN + 0.14, 0.01], [Z_FAN + 0.14, 0.36]], segs: c.seg(16, 10), center: [NX, NY, 0], flip: true }), 'emissive', nac, { code: EmissiveCode.RAMP, aux: [0.25, 4.2] });

  // fan (spinning part)
  const blades = c.hero ? 14 : 10;
  const hub = ellipsoid(0.085, 0.085, 0.16, c.seg(12, 8), { pos: [NX, NY, Z_FAN - 0.04] });
  add(hub, 'trim', fanP, { code: TrimCode.TITANIUM });
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2;
    const blade = wing({ span: 0.3, rootChord: 0.16, tipChord: 0.12, thickness: 0.08, tipThickness: 0.06, twist: -0.5, stations: 3, half: 4 });
    xf(blade, { pos: [0.06, 0, -0.07], rot: [0.95, 0, 0] });
    xf(blade, { axisAngle: [[0, 0, 1], a], pos: [NX, NY, Z_FAN] });
    add(blade, 'trim', fanP, { code: TrimCode.GUNMETAL });
  }
  add(torusZ(0.355, 0.016, 4, c.seg(24, 16), { pos: [NX, NY, Z_FAN] }), 'emissive', fanP, { code: EmissiveCode.RAMP, aux: [0.4, 5] });

  // jaws (closed nose in the rest pose)
  const jaw = (up: boolean): THREE.BufferGeometry => {
    const e = (z: number, r: number): SectionStation => ({ z, cx: NX, cy: NY, rx: r, rt: up ? r : 0, rb: up ? 0 : r, n: 2.3 });
    return fuselage({
      stations: [e(Z_LIP - 0.95, 0.03), e(Z_LIP - 0.85, 0.13), e(Z_LIP - 0.62, 0.27), e(Z_LIP - 0.32, 0.38), e(Z_LIP - 0.04, 0.44), e(Z_LIP + 0.02, 0.44)],
      around, capEnd: true,
    });
  };
  add(jaw(true), 'paint', jawU, { code: PaintCode.SECONDARY });
  add(jaw(false), 'paint', jawL, { code: PaintCode.SECONDARY });

  // afterburner nozzle + plume
  nozzleBellSide(c, sx, nac);
}

function nozzleBellSide(c: CraftBuilder, sx: 1 | -1, part: PartId): void {
  nozzleBell(c, { at: [sx * NX, NY, Z_EXIT], radius: 0.43, length: 0.62, part, plumeLength: 7, shock: 6 });
}

// ───────────────────────────── gantry swing arm ─────────────────────────────

function buildGantry(c: CraftBuilder, sx: 1 | -1, part: PartId, nacPart: PartId): void {
  const add = (g: THREE.BufferGeometry, group: Parameters<CraftBuilder['add']>[0], p: PartId, opts: { code?: number; aux?: readonly [number, number] } = {}): void => {
    c.add(group, sx > 0 ? g : mirrorX(g), { part: p, ...opts });
  };
  const seg = c.seg(10, 8);
  // hinge boss and turntable
  add(cylY(0.22, 0.22, 0.2, seg, [HS[0], HS[1] - 0.06, HS[2]]), 'trim', part, { code: TrimCode.HAZARD });
  add(cylY(0.16, 0.16, 0.1, seg, [HS[0], HS[1] + 0.14, HS[2]]), 'trim', part, { code: TrimCode.CHROME });
  add(cylY(0.3, 0.3, 0.1, seg, [PM[0], PM[1] - 0.06, PM[2]]), 'trim', part, { code: TrimCode.GUNMETAL });
  // truss arm
  const a: V3 = [HS[0], HS[1] + 0.02, HS[2]];
  const b: V3 = [PM[0], PM[1] + 0.02, PM[2]];
  add(tube({ path: [a, b], radius: 0.06, radial: 8, along: 3, capStart: true, capEnd: true }), 'trim', part, { code: TrimCode.TITANIUM });
  void nacPart;
}

// ───────────────────────────── brace link ─────────────────────────────

function buildBrace(c: CraftBuilder, sx: 1 | -1, part: PartId, A: V3): void {
  const add = (g: THREE.BufferGeometry, group: Parameters<CraftBuilder['add']>[0], p: PartId, opts: { code?: number } = {}): void => {
    c.add(group, sx > 0 ? g : mirrorX(g), { part: p, ...opts });
  };
  add(cylY(0.17, 0.17, 0.3, c.seg(10, 8), [A[0], 0.86, A[2]]), 'trim', ROOT, { code: TrimCode.HAZARD });
  add(tube({ path: [A, [B0[0], B0[1], B0[2]]], radius: 0.045, radial: 8, along: 3, capStart: true, capEnd: true }), 'trim', part, { code: TrimCode.CHROME });
}
