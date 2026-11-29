/**
 * THE ELEVATOR LOCK (spline s ~ 3800 -> 3874): the rapids channel runs into a covered lock hall and dives into the
 * vortex silo through a monumental portal.
 *
 *   hall      a concrete soffit at +44 m spanning the canyon between the rock faces (it also hides the open underside of
 *             the lift's second pass that crosses over the approach), transverse beams with cyan light strips
 *   lock      steel gate leaves parked against both canyon walls (ribbed plate, hazard chevron panels, depth numerals,
 *             hydraulic rams with rods and hoses), concrete copings with railed galleries and amber lamps
 *   portal    headwall with the round-vault opening: vestibule lining, concrete surround, steel lattice portal arch,
 *             keystone blocks, turbine bays with spinning rotors, "+72" altitude sign, crimson beacons, pulsing lamps
 *
 * Local frame `L` sits at the mouth (s = vortexLift.s0): +X right, +Y up from the approach water, +Z back toward the
 * approach (-Z = forward, into the silo).
 */
import * as THREE from 'three/webgpu';
import { clamp } from '../../../core/math';
import { latticeArch, LocalFrame } from '../dynamic/gateKit';
import type { BuildContext } from '../kit/types';
import { IRONVALE_STRUCTURES } from '../../layouts/ironvale';
import type { OutflowReg } from './outflowReg';
import {
  CRIMSON, HALF_PI, Pose, SEC, TAU, blockText, chevronPanel, facedGrid, ringBand, segs, wallFace,
} from './outflowKit';
import { createPulseMaterial } from './outflowFx';

export interface LockInfo {
  L: Pose;
  yaw: number;
  y0: number;
  /** Headwall plane (local +Z, m in front of the mouth plane). */
  zv: number;
  roofY: number;
  /** First and last spline distance of the covered hall. */
  sIn: number;
  sFace: number;
  /** Opening outline in local (x, y) and its best-fit circle. */
  op: Array<[number, number]>;
  cyc: number;
  rc: number;
}

const ZV = 8;
const ROOF_H = 44;
/** Gate leaf boundaries relative to the headwall plane: two leaves per side, 15 m each. */
const I_SA0 = -30;
const I_SA1 = -14.5;
const I_SA2 = 1;

export function buildLock(ctx: BuildContext, reg: OutflowReg): LockInfo {
  const rnd = ctx.rng('outflow:lock');
  const C = IRONVALE_STRUCTURES.vortexSilo;
  const M = ctx.frame(0, SEC.mouth, 0, 0);
  const y0 = ctx.frame(0, SEC.mouth - 14, 0, 0).y;
  const L = new Pose(ctx, M.x, y0, M.z, M.yaw);
  const lf = new LocalFrame(M.x, y0, M.z, M.yaw);
  const roofY = ROOF_H;

  // the shell opening at the mouth, in local (x right, y up)
  const shell = ctx.terrain.tunnels.find((t) => t.def.kind === 'vortex' && t.def.branch === 0);
  const pts = new Float32Array(25 * 3);
  if (shell) shell.outline(SEC.mouth + 0.4, 24, pts);
  const op: Array<[number, number]> = [];
  for (let i = 0; i <= 24; i++) {
    op.push([(pts[i * 3]! - M.x) * M.rx + (pts[i * 3 + 2]! - M.z) * M.rz, pts[i * 3 + 1]! - y0]);
  }
  const crown = Math.max(...op.map((p) => p[1]));
  const foot = (op[0]![1] + op[24]![1]) / 2;
  const hwf = (op[24]![0] - op[0]![0]) / 2;
  const rc = (hwf * hwf + (crown - foot) ** 2) / (2 * (crown - foot));
  const cyc = crown - rc;
  // the channel funnels in toward the mouth: the headwall opening is as wide as the channel at the headwall plane
  const ratio = ctx.frame(0, SEC.mouth - ZV, 0, 0).halfWidth / M.halfWidth;
  const opF: Array<[number, number]> = op.map((p) => [p[0] * Math.max(1, ratio), p[1]]);
  const rMax = Math.max(...opF.map((p) => Math.hypot(p[0], p[1] - cyc)));

  // hall extent: from where the channel centre line enters the silo circle to the headwall
  let sIn = SEC.mouth - 70;
  for (let s = SEC.mouth - 120; s < SEC.mouth - ZV; s += 1) {
    const f = ctx.frame(0, s, 0, 0);
    if (Math.hypot(f.x - C.centreX, f.z - C.centreZ) < C.outerRadius - 4) { sIn = s; break; }
  }
  const sFace = SEC.mouth - ZV;
  // the track curves left into the spiral, so the true centre line back from the mouth drifts to the right of the straight local frame
  const lat = (z: number): number => {
    const c = ctx.frame(0, SEC.mouth - z, 0, 0);
    return (c.cx - M.cx) * M.rx + (c.cz - M.cz) * M.rz;
  };
  const info: LockInfo = { L, yaw: M.yaw, y0, zv: ZV, roofY, sIn, sFace, op: opF, cyc, rc };

  buildHall(ctx, reg, info, rnd);
  for (const side of [-1, 1] as const) {
    buildLockWall(ctx, reg, info, side, I_SA0, I_SA1, 0, rnd);
    buildLockWall(ctx, reg, info, side, I_SA1, I_SA2, 1, rnd);
  }
  buildPortal(ctx, reg, info, op, lf, rMax, lat, rnd);
  return info;
}

// ───────────────────────────── covered hall ─────────────────────────────

/** Robust half width of the canyon at roof height at s (both sides' rock faces, smoothed over neighbours). */
export function hallHalfWidth(ctx: BuildContext, s: number): number {
  const hw = ctx.frame(0, s, 0, 0).halfWidth;
  let best = hw + 14;
  for (const ds of [-8, 0, 8]) {
    for (const side of [-1, 1] as const) {
      const u = Math.abs(wallFace(ctx, s + ds, side, ROOF_H).u!);
      if (u > hw + 8 && u < 70) best = Math.max(best, u);
    }
  }
  return best + 3.5;
}

function buildHall(ctx: BuildContext, reg: OutflowReg, I: LockInfo, rnd: () => number): void {
  const { L, y0 } = I;
  const conc = L.surf('concrete');
  const dark = L.surf('darkConcrete');
  const steel = L.surf('paintedSteel');
  const cyan = L.emi('cyan');
  const amber = L.emi('amber');
  const rows = Math.max(6, Math.ceil((I.sFace - I.sIn) / 4));
  const cols = 13;
  const P = new Float32Array(rows * cols * 3);
  const widths: number[] = [];
  for (let k = 0; k < rows; k++) {
    const s = I.sIn + ((I.sFace - I.sIn) * k) / (rows - 1);
    const w = hallHalfWidth(ctx, s);
    widths.push(w);
    for (let c = 0; c < cols; c++) {
      const u = -w + (2 * w * c) / (cols - 1);
      const f = ctx.frame(0, s, u, 0);
      const o = (k * cols + c) * 3;
      P[o] = f.x; P[o + 1] = y0 + ROOF_H; P[o + 2] = f.z;
    }
  }
  facedGrid(dark, rows, cols, P, 0, -1, 0);
  // the soffit's leading edge: a deep fascia beam (the silo drum comes down to meet it)
  // transverse beams, longitudinal beams and light strips
  const nBeam = Math.max(3, Math.round(6 * ctx.q.density));
  for (let b = 0; b < nBeam; b++) {
    const t = (b + 0.7) / (nBeam + 0.3);
    const s = I.sIn + (I.sFace - I.sIn) * t;
    const w = hallHalfWidth(ctx, s);
    const f = ctx.frame(0, s, 0, 0);
    const bp = new Pose(ctx, f.x, y0 + ROOF_H, f.z, f.yaw);
    conc.box(bp.m(0, -1.5, 0, w * 2, 3, 2.4));
    bp.box(dark, 0, -3.1, 0, w * 2 - 6, 0.3, 3.3);
    bp.box(cyan, 0, -3.35, 0, w * 2 - 8, 0.16, 0.5);
    for (const sx of [-1, 1]) {
      // gussets at the rock
      bp.prism(conc, [0, 0, 5, 0, 0, -4.5], 2.2, sx * (w - 5), -3.0, 0, sx > 0 ? 0 : 0, 0, 0, sx, 1, 1);
      bp.box(amber, sx * (w * 0.55), -3.15, 0, 0.7, 0.3, 0.7);
    }
  }
  for (const u of [-14, 0, 14]) {
    const f = ctx.frame(0, I.sIn + 2, u, 0);
    const g = ctx.frame(0, I.sFace - 2, u, 0);
    const len = Math.hypot(g.x - f.x, g.z - f.z);
    const yaw = Math.atan2(-(g.x - f.x), -(g.z - f.z));
    const lp = new Pose(ctx, (f.x + g.x) / 2, y0 + ROOF_H - 0.8, (f.z + g.z) / 2, yaw);
    lp.box(steel, 0, 0, 0, u === 0 ? 1.8 : 1.2, 1.6, len);
    lp.box(cyan, 0, -0.85, 0, 0.3, 0.12, len - 1);
  }
  // lights under the roof
  for (let i = 0; i < 3; i++) {
    const s = I.sIn + ((I.sFace - I.sIn) * (i + 0.5)) / 3;
    const f = ctx.frame(0, s, 0, 0);
    ctx.lights.add({ x: f.x, y: y0 + ROOF_H - 5, z: f.z, color: '#2fe8ff', intensity: 900, distance: 60, pulse: (t) => 0.9 + 0.1 * Math.sin(t * 2.3 + i) });
  }
  void widths;
  void rnd;
  void reg;
}

// ───────────────────────────── lock walls with gate leaves ─────────────────────────────

function buildLockWall(ctx: BuildContext, reg: OutflowReg, I: LockInfo, side: -1 | 1, oa: number, ob: number, idx: number, rnd: () => number): void {
  const sa = I.sFace + oa;
  const sb = I.sFace + ob;
  const edge = (s: number, off: number): { x: number; z: number; y: number } => {
    const hw = ctx.frame(0, s, 0, 0).halfWidth;
    const f = ctx.frame(0, s, side * (hw + off), 0);
    return { x: f.x, z: f.z, y: f.y };
  };
  const A = edge(sa, 0.1);
  const B = edge(sb, 0.1);
  const len = Math.hypot(B.x - A.x, B.z - A.z);
  // local X along the wall, +Z into the channel
  const dx = (B.x - A.x) / len;
  const dz = (B.z - A.z) / len;
  const xT = side < 0 ? [dx, dz] : [-dx, -dz];
  const yaw = Math.atan2(-xT[1]!, xT[0]!);
  // the channel edge funnels in, so the straight chord may cut inside the true edge: slide the whole leaf outward by the worst
  // overshoot so every plate, rib and rail stays at or behind the water edge
  const nInX = Math.sin(yaw);
  const nInZ = Math.cos(yaw);
  let minD = 0;
  for (let k = 1; k < 8; k++) {
    const q = edge(sa + ((sb - sa) * k) / 8, 0.1);
    minD = Math.min(minD, (q.x - A.x) * nInX + (q.z - A.z) * nInZ);
  }
  const mid = { x: (A.x + B.x) / 2 + nInX * minD, z: (A.z + B.z) / 2 + nInZ * minD };
  const P = new Pose(ctx, mid.x, I.y0, mid.z, yaw);
  const forwardSign = side < 0 ? 1 : -1; // +1 when local +X is the travel direction
  const steel = P.surf('paintedSteel');
  const rust = P.surf('rustSteel');
  const dark = P.surf('darkConcrete');
  const conc = P.surf('concrete');
  const haz = P.surf('hazard');
  const rubber = P.surf('rubber');
  const white = P.surf('plaster', false);
  const titanium = P.surf('titanium', false);
  const cyan = P.emi('cyan');
  const amber = P.emi('amber');
  const H = 21;
  const half = len / 2;

  // gate leaf: ribbed plate with seams, rim girders and hinge posts. Everything stands at or behind the channel edge
  // (nothing protrudes into |u| < half width below 6 m): the plate front is at z = -0.5.
  const zp = -0.5;
  const plateM = P.surf('concrete');
  P.box(plateM, 0, H / 2 - 1, zp - 0.35, len, H + 2, 0.7);
  for (let k = 0; k <= 6; k++) {
    const x = -half + 0.6 + ((len - 1.2) * k) / 6;
    P.box(rust, x, H / 2 - 1, zp + 0.18, 0.7, H + 1.6, 0.36);
  }
  for (const y of [3.2, 8.6, 14.2, 19.4]) {
    P.box(rust, 0, y, zp + 0.22, len - 0.6, 0.55, 0.44);
    P.box(dark, 0, y + 0.42, zp + 0.14, len - 0.7, 0.12, 0.2);
  }
  // hinge post with cap and end plates
  for (const sx of [-1, 1] as const) {
    P.cyl(rust, sx * (half - 0.2), -2.4, -0.95, 0.82, 0.82, H + 4.6, 12, 'both');
    P.cyl(titanium, sx * (half - 0.2), 4.0, -0.95, 0.95, 0.95, 0.5, 12, 'both');
    P.cyl(titanium, sx * (half - 0.2), 14.0, -0.95, 0.95, 0.95, 0.5, 12, 'both');
  }
  // chevron panels pointing in the travel direction (two between the ribs), depth numerals
  const bays = [-0.28, 0.28];
  for (const b of bays) {
    chevronPanel(P, rubber, haz, b * len, 8.5, zp + 0.46, 9.4, 5.4, 4, 0.3, forwardSign > 0 ? -HALF_PI : HALF_PI);
  }
  const marks: Array<[number, string]> = [[5, '5'], [10, '10'], [15, '15'], [20, '20']];
  const lean = ctx.q.density < 0.75 && idx === 0; // medium and below: the upstream leaves are plainer
  for (const [y, t] of lean ? [] : marks) {
    blockText(P, white, t, -half + 2.2, y, zp + 0.42, 0.28, 0.12);
    P.box(white, -half + 3.4 + (t.length * 6 * 0.28) / 2, y, zp + 0.42, 1.0 + t.length * 0.5, 0.1, 0.1);
  }
  // hydraulic rams: cylinder body, polished rod, clevis lugs, hoses (rams ride at 6.4 m and above)
  const rk = len / 26;
  for (const [y, z0] of [[7.4, 0.4], [16.2, 0.4]] as const) {
    const dir = (y > 10 ? 1 : -1) * (idx ? -1 : 1);
    const x0 = dir * (half * 0.5);
    P.box(rust, x0 - dir * 1.2, y, z0 - 0.35, 1.2, 1.5, 1.6); // anchor block
    P.cyl(steel, x0 - dir * 0.6, y, z0, 0.62, 0.62, 7.4 * rk * dir, 12, 'both', 0, 0, dir > 0 ? -HALF_PI : HALF_PI);
    P.cyl(titanium, x0 + dir * 6.8 * rk, y, z0, 0.3, 0.3, 6.2 * rk * dir, 10, 'both', 0, 0, dir > 0 ? -HALF_PI : HALF_PI);
    P.box(rust, x0 + dir * 13.2 * rk, y, z0 - 0.3, 1.1, 1.3, 1.5);
    P.cyl(titanium, x0 + dir * 7.0 * rk, y, z0, 0.86, 0.86, 0.34 * dir, 12, 'both', 0, 0, dir > 0 ? -HALF_PI : HALF_PI);
    P.pipe(rubber, [x0 - dir * 0.2, y + 0.7, z0 + 0.3], [x0 - dir * 0.2, y + 2.4, z0 + 0.1], 0.1, 0.1, 6);
    P.pipe(rubber, [x0 - dir * 0.2, y + 2.4, z0 + 0.1], [x0 + dir * 3.2, y + 2.7, z0 + 0.1], 0.1, 0.1, 6);
  }
  // coping and gallery (reaches back to the rock), railing, lamps
  P.box(conc, 0, H + 0.6, 0.5, len + 1.4, 1.5, 3.0);
  P.box(dark, 0, H + 1.45, -4.2, len + 1.4, 0.35, 9.8);
  const posts = Math.max(8, Math.round(len / 2.4));
  for (let i = 0; i <= posts; i++) {
    const x = -half + (len * i) / posts;
    P.box(steel, x, H + 2.35, 1.8, 0.12, 1.1, 0.12);
  }
  P.box(steel, 0, H + 2.85, 1.8, len, 0.1, 0.1);
  P.box(steel, 0, H + 2.4, 1.8, len, 0.08, 0.08);
  for (let i = 0; i < 3; i++) {
    const x = -half + ((i + 0.5) * len) / 3;
    P.box(steel, x, H + 3.1, 1.6, 0.5, 2.2, 0.5);
    P.box(amber, x, H + 4.4, 1.9, 0.9, 0.5, 0.5);
  }
  // pulsing light strip along the coping edge
  P.box(cyan, 0, H - 0.3, 2.1, len - 1.2, 0.14, 0.14);
  const wp = P.pt(0, H + 4.5, 1.9, new THREE.Vector3());
  ctx.lights.add({ x: wp.x, y: wp.y, z: wp.z, color: '#ffa030', intensity: 700, distance: 50, pulse: (t) => 0.9 + 0.1 * Math.sin(t * 4.1 + side) });
  if (!lean) galleryPlant(ctx, reg, P, len, H, side, rnd);
}

/** Generator sets, transformers with arcing bushings and a penstock manifold on a lock wall's top gallery. */
function galleryPlant(ctx: BuildContext, reg: OutflowReg, P: Pose, len: number, H: number, side: -1 | 1, rnd: () => number): void {
  const gy = H + 1.65;
  const steel = P.surf('paintedSteel');
  const rust = P.surf('rustSteel', false);
  const white = P.surf('plaster', false);
  const dark = P.surf('darkConcrete', false);
  const cyan = P.emi('cyanSoft');
  const amber = P.emi('amber');
  const half = len / 2;
  // penstock manifold along the rock side, with branches down to the generators
  P.pipe(rust, [-half + 1, gy + 1.7, -8.0], [half - 1, gy + 1.7, -8.0], 1.0, 1.0, segs(ctx, 10));
  const gens = len > 20 ? [-0.55, -0.12, 0.31] : [-0.3, 0.22];
  const tseg = segs(ctx, 12);
  for (const g of gens) {
    const x = g * len;
    for (const dx of [-2.4, 2.4]) P.box(dark, x + dx, gy + 0.4, -4.2, 0.7, 0.8, 2.6);
    P.cyl(steel, x - 3.5, gy + 1.9, -4.2, 1.75, 1.75, 7.0, tseg, 'none', 0, 0, -HALF_PI);
    for (const dx of [-3.5, 3.5]) P.cyl(rust, x + dx, gy + 1.9, -4.2, 1.5, 1.3, 0.8 * Math.sign(dx || 1), tseg, 'top', 0, 0, -HALF_PI);
    for (const dx of [-1.4, 1.4]) P.cyl(white, x + dx, gy + 1.9, -4.2, 1.8, 1.8, 0.22, tseg, 'none', 0, 0, -HALF_PI);
    P.box(steel, x, gy + 3.9, -4.2, 1.8, 1.0, 1.6);
    P.box(cyan, x, gy + 3.9, -3.35, 1.2, 0.2, 0.08);
    P.pipe(rust, [x, gy + 1.7, -8.0], [x, gy + 3.4, -4.6], 0.4, 0.4, 6);
  }
  // transformers with cooling fins, bushings and arcing between the terminals
  const trx = len > 20 ? [-0.3 * len, 0.46 * len] : [0.42 * len * (side < 0 ? -1 : 1)];
  trx.forEach((x, k) => {
    P.box(steel, x, gy + 1.7, -5.5, 3.2, 3.2, 2.6);
    for (let f = 0; f < 4; f++) P.box(rust, x + 1.75, gy + 1.7, -6.5 + f * 0.65, 0.16, 2.6, 0.4);
    P.cyl(steel, x, gy + 3.6, -6.9, 0.55, 0.55, 3.0, 8, 'both', 0, 0, -HALF_PI);
    const tips: THREE.Vector3[] = [];
    for (let b = 0; b < 3; b++) {
      const bx = x - 1.0 + b * 1.0;
      P.cyl(white, bx, gy + 3.3, -5.0, 0.3, 0.2, 1.8, 6, 'both');
      P.cyl(amber, bx, gy + 5.0, -5.0, 0.24, 0.24, 0.14, 6, 'both');
      tips.push(P.pt(bx, gy + 5.2, -5.0, new THREE.Vector3()));
    }
    // arcs jump terminal-to-terminal and to a grounding rod
    reg.arcs.add(tips[0]!, tips[1]!, 0.35, rnd, 6);
    reg.arcs.add(tips[1]!, tips[2]!, 0.35, rnd, 6);
    const earth = P.pt(x + 2.2, gy + 4.4, -5.0, new THREE.Vector3());
    P.pipe(steel, [x + 2.2, gy + 3.2, -5.0], [x + 2.2, gy + 4.8, -5.0], 0.08, 0.08, 5);
    reg.arcs.add(tips[2]!, earth, 0.5, rnd, 7);
    if (k === 0 && len > 14) ctx.lights.add({ x: tips[1]!.x, y: tips[1]!.y + 0.5, z: tips[1]!.z, color: '#6aa8ff', intensity: 500, distance: 32, pulse: (t) => (Math.sin(t * 17.0 + side) > 0.2 ? 1.3 : 0.25) });
  });
}

// ───────────────────────────── portal ─────────────────────────────

function buildPortal(ctx: BuildContext, reg: OutflowReg, I: LockInfo, opMouth: Array<[number, number]>, lf: LocalFrame, rMax: number, lat: (z: number) => number, rnd: () => number): void {
  const { L, op, cyc, roofY } = I;
  const conc = L.surf('concrete');
  const dark = L.surf('darkConcrete');
  const steel = L.surf('paintedSteel');
  const rust = L.surf('rustSteel');
  const haz = L.surf('hazard');
  const rubber = L.surf('rubber');
  const titanium = L.surf('titanium', false);
  const cyan = L.emi('cyan');
  const cyanSoft = L.emi('cyanSoft');
  const amber = L.emi('amber');
  const ice = L.emi('ice');
  const W = 52;
  const yb = -6;

  // headwall face with the round-vault opening cut out of it
  const outer = [new THREE.Vector2(-W, yb), new THREE.Vector2(W, yb), new THREE.Vector2(W, roofY), new THREE.Vector2(-W, roofY)];
  const shape = new THREE.Shape(outer);
  const lz = lat(I.zv);
  const hole = op.map((p) => new THREE.Vector2(p[0] + lz, p[1]));
  const first = op[0]!;
  const last = op[24]!;
  hole.push(new THREE.Vector2(last[0] + lz, -2.2), new THREE.Vector2(first[0] + lz, -2.2));
  shape.holes.push(new THREE.Path(hole));
  const face = new THREE.ShapeGeometry(shape);
  conc.add(face, L.m(0, 0, I.zv));
  face.dispose();
  // vestibule lining (z 0 .. zv): the opening outline extruded toward the approach, faces inward
  const lin = new Float32Array(2 * 25 * 3);
  for (let i = 0; i <= 24; i++) {
    lin[i * 3] = opMouth[i]![0]; lin[i * 3 + 1] = opMouth[i]![1]; lin[i * 3 + 2] = 0;
    lin[(25 + i) * 3] = op[i]![0] + lz; lin[(25 + i) * 3 + 1] = op[i]![1]; lin[(25 + i) * 3 + 2] = I.zv;
  }
  facedGrid(dark, 2, 25, lin, 0, -1, 0, L.base);
  // cyan reveal rings inside the vestibule
  for (const z of [1.6, 4.4, 7.2]) {
    const ring = new Float32Array(2 * 25 * 3);
    for (let i = 0; i <= 24; i++) {
      const x = op[i]![0] * 0.992; const y = cyc + (op[i]![1] - cyc) * 0.992;
      ring[i * 3] = x; ring[i * 3 + 1] = y; ring[i * 3 + 2] = z - 0.18;
      ring[(25 + i) * 3] = x; ring[(25 + i) * 3 + 1] = y; ring[(25 + i) * 3 + 2] = z + 0.18;
    }
    facedGrid(cyan, 2, 25, ring, 0, -1, 0, L.base);
  }

  // concrete surround and keystone ring in front of the face
  const seg = segs(ctx, 36);
  ringBand(conc, L.m(lz, 0, I.zv), { rIn: rMax + 0.05, rOut: rMax + 3.6, a0: -0.06, a1: Math.PI + 0.06, z0: 0, z1: 1.6, seg, cy: cyc });
  ringBand(dark, L.m(lz, 0, I.zv), { rIn: rMax + 3.6, rOut: rMax + 4.4, a0: 0, a1: Math.PI, z0: 0, z1: 2.4, seg, cy: cyc });
  ringBand(cyan, L.m(lz, 0, I.zv), { rIn: rMax + 0.15, rOut: rMax + 0.5, a0: 0, a1: Math.PI, z0: 1.62, z1: 1.8, seg, cy: cyc, skip: ['back', 'in', 'out', 'ends'] });
  const keys = 11;
  for (let k = 1; k < keys - 1; k++) {
    const a = (Math.PI * (k + 0.5)) / keys;
    const rr = rMax + 2.75;
    const lp = L.sub(lz + Math.cos(a) * rr, cyc + Math.sin(a) * rr, I.zv + 0.9, 0, 0, a - HALF_PI);
    lp.box(k % 2 ? conc : dark, 0, 0, 0, 2.3, 3.3, 1.9);
  }
  // steel lattice portal arch standing in front of the surround
  const nLat = Math.max(14, Math.round(24 * ctx.q.detail));
  void lf;
  const lzA = lat(I.zv + 6);
  const lfA = new LocalFrame(L.x + Math.cos(I.yaw) * lzA, L.y, L.z - Math.sin(I.yaw) * lzA, I.yaw);
  latticeArch(steel, lfA, rMax + 8, rMax + 8, cyc, 2.6, nLat, 0.5, I.zv + 4.2);
  ringBand(steel, L.m(0, 0, I.zv + 7.4), { rIn: rMax + 6.7, rOut: rMax + 9.3, a0: 0, a1: Math.PI, z0: -0.25, z1: 0.25, seg: nLat, cy: cyc, skip: ['in', 'out', 'ends', 'back'] });
  for (let k = 1; k < nLat; k += 2) {
    const a = (k / nLat) * Math.PI;
    const rr = rMax + 8;
    const x = Math.cos(a) * rr; const y = cyc + Math.sin(a) * rr;
    L.beam(steel, [x, y, I.zv + 4.2], [x, y, I.zv + 7.4], 0.34);
    if (k % 4 === 1) L.box(amber, x * 0.97, y * 0.97 + cyc * 0.03, I.zv + 5.8, 0.7, 0.7, 0.7);
  }
  // the arch's feet land on massive plinths
  for (const sx of [-1, 1]) {
    L.box(dark, sx * (rMax + 8), 3, I.zv + 5.8, 5.6, 6, 6.6);
    L.box(rust, sx * (rMax + 8), 6.3, I.zv + 5.8, 4.4, 0.7, 5.4);
  }

  // altitude sign "+72" above the opening (emissive block numerals on a dark plate) and a "LIFT" slab
  const signY = cyc + rMax + 11;
  L.box(dark, 0, signY, I.zv + 0.2, 17, 8.6, 0.8);
  blockText(L, cyan, '+72', 0, signY, I.zv + 0.7, 1.15, 0.35);
  L.box(cyanSoft, 0, signY + 4.9, I.zv + 0.5, 17.4, 0.26, 0.5);
  L.box(cyanSoft, 0, signY - 4.9, I.zv + 0.5, 17.4, 0.26, 0.5);

  // turbine bays flanking the sign: housing ring, glow plate, spinning rotor
  for (const sx of [-1, 1]) {
    const bx = sx * 21;
    const by = roofY - 8;
    const R = 4.6;
    ringBand(steel, L.m(bx, by, I.zv), { rIn: R, rOut: R + 1.0, a0: 0, a1: TAU, z0: 0, z1: 1.8, seg: segs(ctx, 28) });
    ringBand(titanium, L.m(bx, by, I.zv), { rIn: R + 1.0, rOut: R + 1.3, a0: 0, a1: TAU, z0: 0, z1: 2.1, seg: segs(ctx, 28), skip: ['back'] });
    L.cyl(cyan, bx, by, I.zv + 0.2, R, R, 0.16, segs(ctx, 28), 'top', 0, HALF_PI);
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI + 0.4;
      L.beam(rust, [bx + Math.cos(a) * R, by + Math.sin(a) * R, I.zv + 1.0], [bx - Math.cos(a) * R, by - Math.sin(a) * R, I.zv + 1.0], 0.3, 0.6);
    }
    reg.rotors.add(L.m(bx, by, I.zv + 1.35), R * 0.93, sx * 1.6, rnd() * TAU);
    ctx.lights.add({ ...(() => { const p = L.pt(bx, by, I.zv + 4, new THREE.Vector3()); return { x: p.x, y: p.y, z: p.z }; })(), color: '#00f0ff', intensity: 520, distance: 40 });
  }

  // hazard chevrons climbing the surround flanks and crimson beacons at the keystone
  for (const sx of [-1, 1]) {
    chevronPanel(L, rubber, haz, sx * (rMax + 6.8), 15, I.zv + 0.4, 5.0, 20, 6, 0.3, 0);
  }
  const beaconMat = createPulseMaterial(ctx, CRIMSON, 0.5, 6, 3.4);
  reg.owner.mat(beaconMat);
  for (const sx of [-1, 1]) {
    const bp = L.pt(sx * (rMax + 6.8), roofY - 5.2, I.zv + 1.4, new THREE.Vector3());
    L.cyl(steel, sx * (rMax + 6.8), roofY - 7.6, I.zv + 1.4, 0.8, 0.8, 1.6, 10, 'both');
    ctx.kit.custom(beaconMat, bp.x, bp.z).sphereAt(bp.x, bp.y, bp.z, 0.95, 0.95, 0.95, 10, 7);
    ctx.lights.add({ x: bp.x, y: bp.y, z: bp.z, color: CRIMSON, intensity: 900, distance: 55, pulse: (t) => 0.25 + 0.75 * Math.pow(Math.sin(t * 3.4) * 0.5 + 0.5, 3) });
  }
  void ice;
  void clamp;
}
