/**
 * OUTFLOW RAPIDS DRESSING (spline s 3520 -> ~3875). The canyon is a pair of steep, leaning rock walls (the terrain pass), so
 * everything is mounted ON the walls (positions come from the real rock face via wallFace / wallMount) or floats at the very
 * edge of the water; nothing stands in the racing channel and anything below 6 m above the water stays outside |u| = half width.
 *
 *   outfalls      concrete headwalls with big steel pipe mouths, sloping scour aprons with deflector teeth, training curbs and
 *                 white-water sheets (fx.waterfall geometry merged into one mesh) plus free-falling pipe outfalls; mist + audio
 *   catwalks      rusted railed catwalks on cantilever brackets, pipelines with flanges / valves / clamps, pump station
 *   shelves       service shelves bolted to the wall carrying beached oil barges with tank domes, manifold pipes, deckhouses
 *   flares        wall-mounted flare burners with animated flames and flickering lights
 *   rock gardens  noise-displaced wet boulders and toppled slabs at the wall feet
 *   booms         orange-float oil booms along both water edges, drifting hazard-lane buoys (instanced, bobbing)
 *   spray         ctx.mist volumes over the whitewater, steam vents
 */
import * as THREE from 'three/webgpu';
import { xf } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';
import { rockBlob } from '../dynamic/propGeo';
import { buildRapidsEdge } from './outflowEdge';
import type { OutflowReg } from './outflowReg';
import {
  HALF_PI, Pose, SEC, TAU, dens, keep, segs, wallFace, wallMount,
} from './outflowKit';

const S0 = SEC.rapids0 + 10;
const S1 = SEC.mouth - 66; // the covered hall starts around here

export function buildRapids(ctx: BuildContext, reg: OutflowReg): void {
  const rnd = ctx.rng('outflow:rapids');
  // big outfalls: [s, side, pipe height above the edge water]
  const big: Array<[number, -1 | 1, number]> = [[3552, 1, 21], [3640, -1, 20], [3676, 1, 24], [3724, -1, 21], [3768, 1, 19]];
  big.forEach(([s, side, h], i) => { if (keep(ctx, i, 0.25)) outfall(ctx, reg, s, side, h, rnd); });
  ([[3566, -1, 13], [3612, 1, 12], [3698, -1, 12], [3747, 1, 14], [3800, 1, 13]] as const).forEach(([s, side, h], i) => {
    if (keep(ctx, i + 1, 0.0)) pipeOutfall(ctx, reg, s, side, h, rnd);
  });
  // catwalk runs and pipelines
  const runs: Array<[-1 | 1, number, number, number]> = [[-1, 3530, 3596, 11.5], [1, 3628, 3716, 12.5], [-1, 3652, 3740, 12.0], [1, 3736, 3806, 13]];
  runs.forEach(([side, a, b, h], i) => { if (keep(ctx, i, 0.15)) catwalk(ctx, side, a, b, h, rnd); });
  const pipes: Array<[-1 | 1, number, number, number, number]> = [[-1, 3524, 3612, 5.2, 0.55], [1, 3556, 3650, 6.0, 0.7], [-1, 3686, 3796, 5.6, 0.62], [1, 3690, 3802, 5.0, 0.5]];
  pipes.forEach(([side, a, b, h, r], i) => { if (keep(ctx, i + 2, 0.15)) pipeline(ctx, reg, side, a, b, h, r, rnd); });
  pumpStation(ctx, reg, 3592, 1, rnd);
  shelfBarge(ctx, reg, 3588, -1, 9.5, 0, rnd);
  if (ctx.q.density >= 0.75) shelfBarge(ctx, reg, 3742, -1, 10.5, 1, rnd);
  ([[3560, -1, 8.5], [3624, 1, 8.8], [3702, -1, 8.2], [3784, 1, 9]] as const).forEach(([s, side, h], i) => {
    if (keep(ctx, i, 0.15)) flareBurner(ctx, reg, s, side, h, rnd);
  });
  rockGardens(ctx, reg, rnd);
  churn(ctx, reg, rnd);
  booms(ctx, reg, rnd);
  spray(ctx, rnd);
  buildRapidsEdge(ctx, reg, S1, big);
}

// ───────────────────────────── helpers ─────────────────────────────

const _v = new THREE.Vector3();

/** Water-level height at (s, u). */
const waterAt = (ctx: BuildContext, s: number, u: number): number => ctx.frame(0, s, u, 0).y;

/** A yaw-only pose facing the channel from a wall point: +Z into the channel, +X along the wall. */
function shelfPose(ctx: BuildContext, s: number, side: -1 | 1, h: number, push: number): { pose: Pose; x: number; y: number; z: number; nx: number; nz: number } {
  const f = wallFace(ctx, s, side, h);
  const yaw = Math.atan2(f.nx!, f.nz!);
  const x = f.x! + f.nx! * push;
  const z = f.z! + f.nz! * push;
  return { pose: new Pose(ctx, x, f.y!, z, yaw), x, y: f.y!, z, nx: f.nx!, nz: f.nz! };
}

// ───────────────────────────── outfalls ─────────────────────────────

function outfall(ctx: BuildContext, reg: OutflowReg, s: number, side: -1 | 1, h: number, rnd: () => number): void {
  const { pose: W, face } = wallMount(ctx, s, side, h);
  const conc = W.surf('concrete');
  const rust = W.surf('rustSteel');
  const steel = W.surf('paintedSteel');
  const titanium = W.surf('titanium', false);
  const haz = W.surf('hazard', false);
  const amber = W.emi('amber');
  const width = 8.6 + rnd() * 2;
  const Lp = Math.max(4, h - 9.4) / Math.cos(Math.atan(face.lean! * 0.85));
  // headwall: spout block with cornice, wing walls angled out. (No black concrete here: under the storm it reads as holes
  // and floating beams.)
  W.box(conc, 0, 0.4, 0.9, width, 7.4, 2.8);
  W.box(rust, 0, 4.35, 1.2, width + 0.8, 0.55, 3.4);
  W.box(conc, 0, -3.5, 1.2, width + 0.6, 0.5, 3.2);
  for (const sx of [-1, 1]) {
    const wing = W.sub(sx * (width / 2 + 1.6), -0.2, 1.7, -sx * 0.5);
    wing.box(conc, 0, 0, 0, 0.9, 7.0, 4.6);
    wing.box(rust, 0, 3.7, 0, 1.2, 0.35, 4.9);
  }
  // pipe mouth: steel throat, flange, bolt heads, gusset ribs
  W.pipe(rust, [0, 0, 0.6], [0, 0, 3.6], 1.7, 1.7, segs(ctx, 14));
  W.cyl(steel, 0, 0, 3.4, 2.15, 2.15, 0.45, segs(ctx, 14), 'both', 0, HALF_PI, 0);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + 0.4;
    W.box(titanium, Math.cos(a) * 1.95, Math.sin(a) * 1.95, 3.9, 0.34, 0.34, 0.22);
  }
  for (const sx of [-1, 1]) W.box(rust, sx * 1.6, -1.4, 3.0, 0.3, 2.4, 1.8, 0, 0, sx * 0.0);
  // scour apron: a slab parallel to the rock, curbs and staggered deflector teeth
  const ay = -(Lp / 2) - 2.6;
  W.box(conc, 0, ay, 2.3, 6.4, Lp, 0.7);
  for (const sx of [-1, 1]) {
    W.box(conc, sx * 3.3, ay, 2.9, 0.7, Lp, 1.1);
    W.box(rust, sx * 3.3, ay, 3.5, 0.34, Lp - 0.3, 0.16);
  }
  // the chute stands on a solid pier built back into the face: its back is found on the real rock at both ends
  const inv = W.base.clone().invert();
  const rockZ = (y: number): number => {
    const f = wallFace(ctx, s, side, Math.max(1.5, h + y));
    return Math.max(-8, Math.min(-0.8, new THREE.Vector3(f.x!, f.y!, f.z!).applyMatrix4(inv).z - 0.9));
  };
  const yTop = -3.2;
  const yBot = -Lp - 2.4;
  W.prism(conc, [rockZ(yTop), yTop, 2.0, yTop, 2.0, yBot, rockZ(yBot), yBot], 5.6, 0, 0, 0, -HALF_PI);
  const teeth = Math.max(3, Math.round(Lp / 2.6));
  for (let i = 0; i < teeth; i++) {
    const y = -3.6 - ((i + 0.5) * (Lp - 2)) / teeth;
    const xs = i % 2 ? [-1.5, 1.5] : [0];
    for (const x of xs) W.prism(conc, [0, 0, 1.2, 0, 0, 1.6], 1.5, x, y, 2.65, -HALF_PI);
  }
  W.box(rust, 0, -Lp - 2.6, 2.6, 7.2, 0.6, 1.6); // iron scour lip at the foot
  W.box(haz, 0, -Lp - 2.6, 3.43, 7.0, 0.3, 0.08);
  // lamp over the mouth
  W.box(steel, -width / 2 + 0.4, 3.0, 2.6, 0.3, 0.3, 0.9);
  W.box(amber, -width / 2 + 0.4, 3.0, 3.1, 0.5, 0.35, 0.35);
  // water sheet laid on the apron, white churn at the foot
  const m = new THREE.Matrix4().multiplyMatrices(W.base, xf(0, -1.7, 2.72, 1, 1, 1, 0, 0, 0));
  reg.sheets.add({ width: 5.8, height: Lp + 0.4, flow: 1.4, foam: 0.8, tint: '#d4ecee', opacity: 0.86, bow: 0.8 }, m);
  // free-falling tail from the scour lip to the whitewater
  const lip = W.pt(0, -Lp - 2.8, 3.4, new THREE.Vector3());
  const wy = waterAt(ctx, s, face.u! - side * 6);
  const tail = Math.max(2, lip.y - wy);
  reg.sheets.add({ width: 5.2, height: tail, flow: 1.6, foam: 0.85, tint: '#d9eef0', opacity: 0.78, bow: 2.2 }, new THREE.Matrix4().multiplyMatrices(new Pose(ctx, lip.x, lip.y, lip.z, W.yaw).base, xf(0, 0, 0)));
  const foot = W.pt(0, -Lp - 2.6, 5, _v);
  ctx.mist.push({ x: foot.x, y: wy, z: foot.z, radius: 10, height: 9, density: 0.85 });
  ctx.waterfalls.push({ x: foot.x, y: wy, z: foot.z, radius: 60, kind: 'waterfall' });
  const wl = W.pt(0, 0, 6, _v);
  ctx.lights.add({ x: wl.x, y: wl.y - 1, z: wl.z, color: '#ffa030', intensity: 260, distance: 28 });
}

function pipeOutfall(ctx: BuildContext, reg: OutflowReg, s: number, side: -1 | 1, h: number, rnd: () => number): void {
  const { pose: W, face } = wallMount(ctx, s, side, h);
  const conc = W.surf('concrete');
  const rust = W.surf('rustSteel');
  const steel = W.surf('paintedSteel');
  const r = 0.7 + rnd() * 0.35;
  W.box(conc, 0, 0, 0.6, r * 3.6, r * 3.6, 1.6);
  W.pipe(rust, [0, 0, 0.5], [0, 0, 2.5], r, r, segs(ctx, 10));
  W.cyl(steel, 0, 0, 2.3, r * 1.3, r * 1.3, 0.3, segs(ctx, 10), 'both', 0, HALF_PI, 0);
  // vertical free-falling sheet from the pipe lip to the water
  const mouth = W.pt(0, -r, 2.8, _v);
  const base = waterAt(ctx, s, face.u! - side * 3);
  const fall = Math.max(2, mouth.y - base);
  const m = new THREE.Matrix4().multiplyMatrices(new Pose(ctx, mouth.x, mouth.y, mouth.z, W.yaw).base, xf(0, 0, 0));
  reg.sheets.add({ width: r * 2.2, height: fall, flow: 1.7, foam: 0.7, tint: '#cfe9ec', opacity: 0.78, bow: 1.4 + rnd() }, m);
  ctx.mist.push({ x: mouth.x, y: base, z: mouth.z, radius: 6, height: 6, density: 0.7 });
  ctx.waterfalls.push({ x: mouth.x, y: base, z: mouth.z, radius: 40, kind: 'waterfall' });
}

// ───────────────────────────── catwalks and pipelines ─────────────────────────────

/** Points along a wall at height h (spacing `step` m of spline distance): face position pushed `push` m into the channel. */
function wallLine(ctx: BuildContext, side: -1 | 1, sA: number, sB: number, h: number, step: number, push: number, clear = 0): Array<{ x: number; y: number; z: number; nx: number; nz: number; s: number }> {
  const out: Array<{ x: number; y: number; z: number; nx: number; nz: number; s: number }> = [];
  const n = Math.max(1, Math.round((sB - sA) / step));
  for (let i = 0; i <= n; i++) {
    const s = sA + ((sB - sA) * i) / n;
    const f = wallFace(ctx, s, side, h);
    let p = push;
    if (clear > 0) {
      // keep a pipe of radius `clear` outside the channel edge: its inner surface at |u| >= half width + 0.08
      const hw = ctx.frame(0, s, 0, 0).halfWidth;
      p = Math.min(push, Math.max(-clear, Math.abs(f.u!) - hw - 0.08 - clear));
    }
    out.push({ x: f.x! + f.nx! * p, y: f.y!, z: f.z! + f.nz! * p, nx: f.nx!, nz: f.nz!, s });
  }
  return out;
}

function catwalk(ctx: BuildContext, side: -1 | 1, sA: number, sB: number, h: number, rnd: () => number): void {
  const pts = wallLine(ctx, side, sA, sB, h, 8, 0.85);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const L = Math.hypot(dx, dz);
    // local +Z = into the channel: X runs with the travel direction on the left wall, against it on the right
    const dirx = side < 0 ? dx / L : -dx / L;
    const dirz = side < 0 ? dz / L : -dz / L;
    const yaw = Math.atan2(-dirz, dirx);
    const droop = (rnd() - 0.5) * 0.05;
    const P = new Pose(ctx, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, yaw, 0, droop + Math.atan2((b.y - a.y) * (side < 0 ? 1 : -1), L));
    const rust = P.surf(i % 3 === 0 ? 'paintedSteel' : 'rustSteel');
    const steel = P.surf('paintedSteel', false);
    // grating deck, toe plate, stringers
    P.box(steel, 0, 0, 0, L, 0.12, 1.7);
    P.box(rust, 0, -0.3, 0.8, L, 0.3, 0.16);
    // railing: posts at the ends and the middle, two rails (some sections have lost theirs)
    if (rnd() > 0.2) {
      for (const x of [-L / 2, 0, L / 2]) P.box(steel, x, 0.62, 0.82, 0.1, 1.1, 0.1);
      P.box(steel, 0, 1.12, 0.82, L, 0.08, 0.08);
      P.box(steel, 0, 0.7, 0.82, L, 0.06, 0.06);
    } else {
      P.box(steel, -L / 2, 0.55, 0.82, 0.1, 1.0, 0.1, 0, 0, 0.5);
    }
    // cantilever bracket: diagonal strut down to the wall with a base plate
    for (const x of i === pts.length - 2 ? [-L / 2, L / 2] : [-L / 2]) {
      P.beam(rust, [x, -0.15, 0.7], [x, -2.9, -0.9], 0.22);
      P.box(rust, x, -2.9, -0.95, 0.9, 0.9, 0.25);
    }
  }
  // access ladder down the face at the downstream end of the run
  const e = pts[side < 0 ? pts.length - 1 : 0]!;
  const yaw = Math.atan2(e.nx, e.nz);
  const LP = new Pose(ctx, e.x, e.y - 3, e.z, yaw);
  const steel = LP.surf('paintedSteel', false);
  for (const x of [-0.3, 0.3]) LP.box(steel, x, 0, 0.1, 0.07, 6, 0.07);
  for (let y = -2.7; y < 2.9; y += 0.5) LP.box(steel, 0, y, 0.1, 0.6, 0.05, 0.05);
}

function pipeline(ctx: BuildContext, reg: OutflowReg, side: -1 | 1, sA: number, sB: number, h: number, r: number, rnd: () => number): void {
  const pts = wallLine(ctx, side, sA, sB, h, 7, r + 0.2, r * 1.4);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const P = new Pose(ctx, a.x, a.y, a.z);
    const rust = P.surf(i % 4 === 1 ? 'paintedSteel' : 'rustSteel');
    const steel = P.surf('paintedSteel', false);
    const dx = b.x - a.x; const dy = b.y - a.y; const dz = b.z - a.z;
    P.pipe(rust, [0, 0, 0], [dx, dy, dz], r, r, segs(ctx, 8), 'none');
    // flange pair at the joint, support clamp to the wall
    const f = new Pose(ctx, b.x, b.y, b.z);
    const len = Math.hypot(dx, dy, dz) || 1;
    _v.set(dx / len, dy / len, dz / len);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), _v);
    const fm = new THREE.Matrix4().compose(new THREE.Vector3(0, 0, 0), q, new THREE.Vector3(1, 1, 1));
    steel.cyl(f.mm(fm), r * 1.4, r * 1.4, 0.28, 6, 'both');
    if (i % 2 === 0) {
      const wy = Math.atan2(b.nx, b.nz);
      const cp = new Pose(ctx, b.x - b.nx * (r + 0.25), b.y, b.z - b.nz * (r + 0.25), wy);
      cp.box(cp.surf('rustSteel', false), 0, 0, 0.35, r * 2.3, 0.4, 0.8);
    }
    // gate valve: body box, bonnet, handwheel
    if (i % 4 === 2) {
      const vm = new Pose(ctx, (a.x + b.x) / 2, (a.y + b.y) / 2 + r, (a.z + b.z) / 2, Math.atan2(b.nx, b.nz));
      vm.box(vm.surf('paintedSteel'), 0, 0.4, 0, r * 1.5, r * 1.4, r * 1.5);
      vm.cyl(vm.surf('titanium', false), 0, 1.0, 0, 0.14, 0.14, 1.0, 8, 'both');
      vm.cyl(vm.surf('rustSteel', false), 0, 2.0, 0, 0.55, 0.55, 0.09, 12, 'both');
    }
    // steam vent on some joints
    if (i === 3 && side < 0) {
      const mist = ctx.fx.mist({ radius: 0.7, height: 7, density: 0.55, tint: '#e6f2f4' });
      mist.position.set(b.x + b.nx * 0.5, b.y + r + 0.2, b.z + b.nz * 0.5);
      mist.userData['nonSolid'] = true;
      reg.owner.obj(mist, ctx.root);
      ctx.mist.push({ x: b.x + b.nx * 2, y: b.y, z: b.z + b.nz * 2, radius: 4, height: 8, density: 0.45 });
    }
  }
  void rnd;
}

// ───────────────────────────── shelves with beached barges, pump station ─────────────────────────────

/** Brace trusses and a deck bolted to the wall: local +Z into the channel, deck top at y = 0. */
function shelf(F: Pose, lowLocal: THREE.Vector3, halfLen: number, depth: number, rnd: () => number): void {
  const conc = F.surf('concrete');
  const rust = F.surf('rustSteel');
  const steel = F.surf('paintedSteel', false);
  F.box(conc, 0, -0.45, depth / 2 - 1.6, halfLen * 2, 0.9, depth);
  F.box(rust, 0, 0.2, depth - 1.6, halfLen * 2 + 0.4, 0.55, 0.6);
  F.box(rust, 0, -1.2, depth - 1.9, halfLen * 2 - 0.6, 0.5, 0.5);
  // hazard nosing and work lamps under the front edge: the deck reads as a structure hung on the wall
  F.box(F.surf('hazard', false), 0, -0.55, depth - 1.55, halfLen * 2 - 0.3, 0.4, 0.1);
  for (const x of [-halfLen * 0.62, 0, halfLen * 0.62]) F.box(F.emi('amber'), x, -1.55, depth - 1.9, 0.7, 0.16, 0.3);
  const n = Math.max(3, Math.round((halfLen * 2) / 7));
  // the braces land on the rock no lower than 6.3 m above the water (nothing solid below that height over the channel)
  const tie = Math.max(lowLocal.y + 6.3, -9.5);
  for (let i = 0; i <= n; i++) {
    const x = -halfLen + 1 + ((halfLen * 2 - 2) * i) / n;
    F.beam(rust, [x, -0.9, depth - 2.2], [x, tie, lowLocal.z - 0.3], 0.5);
    F.beam(rust, [x, -0.9, depth * 0.45], [x, tie * 0.6, lowLocal.z * 0.2 - 0.3], 0.38);
    F.box(rust, x, tie, lowLocal.z - 0.3, 1.0, 1.0, 0.3);
    F.box(conc, x, -1.0, depth - 2.0, 0.7, 0.4, 0.9);
  }
  // railing along the front edge with a few missing sections
  for (let x = -halfLen; x <= halfLen; x += 3) {
    if (rnd() < 0.15) continue;
    F.box(steel, x, 0.85, depth - 1.7, 0.09, 1.2, 0.09);
  }
  F.box(steel, 0, 1.4, depth - 1.7, halfLen * 2, 0.07, 0.07);
}

/** Wall point at h = 1.2 m above the water, in the shelf pose's local coordinates. */
function lowAnchor(ctx: BuildContext, F: Pose, s: number, side: -1 | 1): THREE.Vector3 {
  const f = wallFace(ctx, s, side, 1.4);
  return new THREE.Vector3(f.x!, f.y!, f.z!).applyMatrix4(F.base.clone().invert());
}

function tank(B: Pose, x: number, y: number, z: number, r: number, h: number, white: boolean, detail: number): void {
  const body = B.surf(white ? 'plaster' : 'paintedSteel');
  const rust = B.surf('rustSteel', false);
  const seg = Math.max(8, Math.round(14 * detail));
  body.cyl(B.m(x, y, z), r, r, h, seg, 'both');
  body.sphere(B.m(x, y + h, z, r, r * 0.55, r), seg, 4, 0, HALF_PI);
  for (const f of [0.28, 0.62]) rust.cyl(B.m(x, y + h * f, z), r * 1.025, r * 1.025, 0.14, seg, 'none');
  B.cyl(body, x, y + h + r * 0.5, z, 0.34, 0.28, 0.3, 8, 'both');
  B.cyl(B.surf('hazard', false), x + r * 0.45, y + h + r * 0.28, z, 0.22, 0.22, 0.45, 8, 'both', 0, 0, 0.5);
}

function shelfBarge(ctx: BuildContext, reg: OutflowReg, s: number, side: -1 | 1, h: number, variant: number, rnd: () => number): void {
  const { pose: F } = shelfPose(ctx, s, side, h, 0);
  const low = lowAnchor(ctx, F, s, side);
  const halfLen = 20;
  const depth = 11.5;
  shelf(F, low, halfLen, depth, rnd);
  // the barge lies along the shelf, listing hard toward the channel
  const L = 27 - variant * 3;
  const b = 3.5;
  const H = 2.5;
  const list = 0.15 * (variant ? -1 : 1);
  const yaw = HALF_PI + (variant ? 0.08 : -0.06);
  const B = F.sub(variant ? -3 : 2, 0.55 + Math.abs(Math.sin(list)) * b, depth * 0.48 - 1.6, yaw, 0.04, list);
  const rust = B.surf('rustSteel');
  const painted = B.surf('paintedSteel');
  const dark = B.surf('darkConcrete');
  const haz = B.surf('hazard', false);
  const glass = B.surf('glass', false);
  const bowL = 5.2;
  const mainL = L - bowL;
  const zc = (bowL - 0.0) / 2;
  // hull: flared prism, bow wedge, hazard waterline band, sheer strake, deck and coaming
  B.prism(rust, [-b * 0.8, 0, b * 0.8, 0, b, H, -b, H], mainL, 0, 0, zc);
  B.prism(rust, [-b, 0, b, 0, b * 0.46, bowL, -b * 0.46, bowL], H, 0, H / 2, -L / 2 + bowL, 0, -HALF_PI);
  for (const sx of [-1, 1]) {
    B.box(haz, sx * (b * 0.9 + 0.03), H * 0.62, zc, 0.07, 0.45, mainL - 0.3, 0, 0, sx * 0.12);
    B.box(painted, sx * (b - 0.08), H + 0.28, zc, 0.15, 0.56, mainL - 0.2);
  }
  B.box(dark, 0, H + 0.04, zc, b * 1.96, 0.12, mainL - 0.15);
  for (let z = -L / 2 + bowL + 1.5; z < L / 2 - 1; z += 2.7) {
    for (const sx of [-1, 1]) B.box(rust, sx * (b * 0.88 + 0.08), H * 0.5, z, 0.16, H + 0.1, 0.3, 0, 0, sx * -0.11);
  }
  // cargo tanks with domes, hatches, weld bands and a manifold
  const tz = [-L / 2 + bowL + 3.6, -L / 2 + bowL + 9.0];
  for (const z of tz) for (const sx of [-1, 1]) tank(B, sx * (b * 0.5), H + 0.1, z, 1.55, 2.2, variant === 1 && sx > 0, ctx.q.detail);
  const my = H + 3.0;
  B.pipe(painted, [-b * 0.5, my, tz[0]!], [b * 0.5, my, tz[0]!], 0.16, 0.16, 6);
  B.pipe(painted, [0, my, tz[0]!], [0, my, tz[1]! + 3.2], 0.2, 0.2, 6);
  B.pipe(painted, [-b * 0.5, my, tz[1]!], [b * 0.5, my, tz[1]!], 0.16, 0.16, 6);
  for (const z of [tz[0]! + 1.8, tz[1]! + 1.8]) B.box(rust, 0, my, z, 0.6, 0.6, 0.6);
  // stern deckhouse, funnel, radar mast, nav lamps
  const zs = L / 2 - 2.6;
  B.box(painted, 0, H + 0.1 + 1.4, zs, b * 1.5, 2.8, 3.6);
  B.box(rust, 0, H + 0.1 + 3.3, zs, b * 1.3, 1.6, 3.0);
  B.box(glass, 0, H + 0.1 + 3.4, zs - 1.52, b * 1.15, 0.8, 0.06);
  B.box(glass, 0, H + 0.1 + 1.9, zs - 1.82, b * 0.9, 0.7, 0.06);
  B.cyl(haz, b * 0.35, H + 0.1 + 4.1, zs + 0.7, 0.55, 0.42, 2.1, 10, 'both');
  B.pipe(painted, [-b * 0.3, H + 4.1, zs - 0.5], [-b * 0.3, H + 8.2, zs - 0.5], 0.07, 0.05, 5);
  B.box(painted, -b * 0.3, H + 8.0, zs - 0.5, 1.4, 0.12, 0.4);
  B.box(B.emi('amber'), -b * 0.3, H + 8.4, zs - 0.5, 0.3, 0.3, 0.3);
  B.box(B.emi('crimson'), b * 0.72, H + 3.0, zs - 1.7, 0.3, 0.3, 0.3);
  for (const sx of [-1, 1]) for (const z of [-L / 2 + bowL + 0.6, L / 2 - 0.6]) B.cyl(painted, sx * (b - 0.5), H + 0.1, z, 0.28, 0.22, 0.6, 8, 'both');
  const lp = B.pt(-b * 0.3, H + 8.4, zs - 0.5, new THREE.Vector3());
  ctx.lights.add({ x: lp.x, y: lp.y, z: lp.z, color: '#ffa030', intensity: 360, distance: 36, pulse: (t) => 0.8 + 0.2 * Math.sin(t * 2.2 + s) });
  // flare stack on the shelf end beside the barge
  const fx = variant ? halfLen - 2.5 : -(halfLen - 2.5);
  flareStack(ctx, reg, F, fx, depth - 3.5, 12 + rnd() * 3);
  // catwalk gangway from the shelf to the barge deck
  F.box(F.surf('paintedSteel', false), fx * 0.3, 0.9, depth * 0.55, 1.0, 0.1, 5.0, 0.2);
}

function flareStack(ctx: BuildContext, reg: OutflowReg, F: Pose, x: number, z: number, hgt: number): void {
  const steel = F.surf('paintedSteel');
  const rust = F.surf('rustSteel', false);
  const sg = F.surf('hazard', false);
  const seg = segs(ctx, 10);
  F.cyl(steel, x, 0, z, 0.55, 0.38, hgt, seg, 'both');
  F.cyl(sg, x, hgt * 0.35, z, 0.5, 0.5, 0.8, seg, 'none');
  F.cyl(sg, x, hgt * 0.62, z, 0.43, 0.43, 0.8, seg, 'none');
  F.cyl(rust, x, hgt - 0.1, z, 0.6, 0.42, 0.5, seg, 'both');
  for (const a of [0.6, 2.7, 4.8]) {
    F.beam(rust, [x + Math.cos(a) * 2.8, 0, z + Math.sin(a) * 2.8], [x, hgt * 0.78, z], 0.07);
  }
  const tip = F.pt(x, hgt + 0.3, z, new THREE.Vector3());
  const flame = ctx.fx.flame({ height: 6.5, width: 2.6, color: '#ff7a1a', intensity: 1.7 });
  flame.position.copy(tip);
  flame.userData['nonSolid'] = true;
  reg.owner.obj(flame, ctx.root);
  ctx.lights.add({ x: tip.x, y: tip.y + 3, z: tip.z, color: '#ff8a2a', intensity: 520, distance: 42, pulse: (t) => 0.82 + 0.18 * Math.sin(t * 9 + x) * Math.sin(t * 3.1) });
  ctx.mist.push({ x: tip.x, y: tip.y - hgt, z: tip.z, radius: 3, height: 4, density: 0.3 });
}

function pumpStation(ctx: BuildContext, reg: OutflowReg, s: number, side: -1 | 1, rnd: () => number): void {
  const h = 11;
  const { pose: F } = shelfPose(ctx, s, side, h, 0);
  const low = lowAnchor(ctx, F, s, side);
  shelf(F, low, 11, 9.5, rnd);
  const conc = F.surf('concrete');
  const dark = F.surf('darkConcrete');
  const steel = F.surf('paintedSteel');
  const rust = F.surf('rustSteel');
  const haz = F.surf('hazard', false);
  const glass = F.surf('glass', false);
  const amber = F.emi('amber');
  const cyan = F.emi('cyanSoft');
  // pump house with a gable roof, louvres and a glowing window band
  F.box(conc, -2.2, 3.0, 3.6, 12, 6, 6.6);
  F.prism(dark, [-6.4, 0, 6.4, 0, 0, 2.6], 7.0, -2.2, 6.0, 3.6, HALF_PI * 0);
  F.box(dark, -2.2, 6.1, 3.6, 12.8, 0.3, 7.2);
  F.box(glass, -2.2, 4.0, 0.25, 9.0, 0.9, 0.08);
  F.box(cyan, -2.2, 4.0, 0.2, 9.2, 0.14, 0.06);
  for (let i = 0; i < 6; i++) F.box(rust, -6.8 + i * 1.3, 2.0, 0.3, 0.9, 0.12, 0.08, 0, 0, 0.35);
  F.box(steel, 3.5, 2.0, 0.35, 1.7, 3.6, 0.2);
  F.box(haz, 3.5, 0.15, 0.4, 2.0, 0.3, 0.25);
  // surge tank and vent stack with steam
  F.cyl(steel, 7.4, 0, 4.2, 1.9, 1.9, 5.4, segs(ctx, 14), 'both');
  F.surf('paintedSteel').sphere(F.m(7.4, 5.4, 4.2, 1.9, 1.0, 1.9), segs(ctx, 14), 4, 0, HALF_PI);
  F.cyl(steel, -9.0, 6.1, 5.2, 0.4, 0.3, 4.0, 8, 'both');
  const vent = F.pt(-9.0, 10.3, 5.2, new THREE.Vector3());
  const steam = ctx.fx.mist({ radius: 1.0, height: 9, density: 0.6, tint: '#e9f4f6' });
  steam.position.copy(vent);
  steam.userData['nonSolid'] = true;
  reg.owner.obj(steam, ctx.root);
  ctx.mist.push({ x: vent.x, y: vent.y, z: vent.z, radius: 5, height: 9, density: 0.5 });
  // intake risers: pipes hugging the rock down to the waterline, with strainer cans
  for (const x of [-7.5, 8.5]) {
    F.pipe(rust, [x, -0.6, 0.3], [x, low.y + 0.4, low.z - 0.8], 0.55, 0.55, segs(ctx, 10));
    F.cyl(steel, x, low.y + 0.2, low.z - 1.05, 0.9, 0.9, 0.5, segs(ctx, 10), 'both');
    for (const k of [1, 3]) {
      const y = -0.6 + ((low.y + 0.4 + 0.6) * k) / 4;
      F.cyl(steel, x, y, 0.3 + (low.z - 1.1) * (k / 4), 0.8, 0.8, 0.3, 6, 'both');
    }
  }
  F.box(amber, -2.2, 6.9, 7.1, 0.8, 0.4, 0.4);
  const lp = F.pt(-2.2, 7.4, 7.5, new THREE.Vector3());
  ctx.lights.add({ x: lp.x, y: lp.y, z: lp.z, color: '#ffa030', intensity: 420, distance: 34 });
}

// ───────────────────────────── flare burners ─────────────────────────────

function flareBurner(ctx: BuildContext, reg: OutflowReg, s: number, side: -1 | 1, h: number, rnd: () => number): void {
  const { pose: W } = wallMount(ctx, s, side, h);
  const rust = W.surf('rustSteel');
  const steel = W.surf('paintedSteel', false);
  const seg = segs(ctx, 8);
  W.box(rust, 0, 0, 0.1, 1.4, 1.4, 0.4);
  W.pipe(rust, [0, 0, 0.2], [0, 0, 3.6], 0.3, 0.3, seg);
  W.pipe(rust, [0, 0, 3.6], [0, 3.3, 3.6], 0.26, 0.26, seg);
  W.beam(rust, [0, -0.2, 0.3], [0, 0.0, 3.4], 0.2);
  W.cyl(steel, 0, 3.3, 3.6, 0.28, 0.46, 0.55, seg, 'both');
  W.cyl(steel, 0, 1.6, 3.6, 0.36, 0.36, 0.2, seg, 'both');
  const tip = W.pt(0, 3.9, 3.6, new THREE.Vector3());
  const flame = ctx.fx.flame({ height: 4.6 + rnd() * 1.5, width: 2.0, color: '#ff7a1a', intensity: 1.7 });
  flame.position.copy(tip);
  flame.userData['nonSolid'] = true;
  reg.owner.obj(flame, ctx.root);
  ctx.lights.add({ x: tip.x, y: tip.y + 2.4, z: tip.z, color: '#ff8a2a', intensity: 480, distance: 40, pulse: (t) => 0.8 + 0.2 * Math.sin(t * 8 + s) * Math.sin(t * 2.7) });
}

// ───────────────────────────── rock gardens ─────────────────────────────

function rockGardens(ctx: BuildContext, reg: OutflowReg, rnd: () => number): void {
  const clusters = dens(ctx, 8, 5);
  for (let c = 0; c < clusters; c++) {
    const s = S0 + 6 + ((S1 - S0 - 12) * (c + rnd() * 0.8)) / clusters;
    const side: -1 | 1 = rnd() < 0.5 ? -1 : 1;
    const n = 2 + Math.floor(rnd() * 2.4);
    for (let k = 0; k < n; k++) {
      // varied sizes: mostly mid-sized, the odd big one; lighter weathered kinds so they never read as black
      const rr = 0.9 + rnd() * rnd() * 4.6;
      const ss = s + (rnd() - 0.5) * 12;
      const f = ctx.frame(0, ss, 0, 0);
      const u = side * (f.halfWidth + rr * 1.4 + rnd() * 1.2);
      const e = ctx.frame(0, ss, u, 0);
      const wy = ctx.frame(0, ss, side * f.halfWidth, 0).y;
      const pick = rnd();
      const g = ctx.kit.terrain(pick < 0.4 ? 'rock' : pick < 0.72 ? 'mossRock' : 'concrete', e.x, e.z);
      g.waterY = wy;
      const sx = rr * (0.9 + rnd() * 0.3);
      const sz = rr * (0.9 + rnd() * 0.3);
      rockBlob(g, xf(e.x, wy + rr * 0.3, e.z, sx, rr * 0.7, sz, rnd() * TAU, (rnd() - 0.5) * 0.3, (rnd() - 0.5) * 0.3), {
        seed: c * 17 + k * 5 + 3, seg: 11, rings: 7, amp: 0.3, freq: 1.3 + rnd() * 0.5, strata: 0.05 + rnd() * 0.05, detail: ctx.q.detail,
      });
      // breaking water: a foam ring at the waterline, a churned tail downstream and a spray puff
      const rad = Math.max(sx, sz) * 1.25;
      reg.strips.ring(e.x, wy + 0.3, e.z, rad, 0.7 + rr * 0.25, c * 3 + k);
      const dl = Math.hypot(f.tx, f.tz) || 1;
      reg.strips.tail(e.x, wy + 0.3, e.z, f.tx / dl, f.tz / dl, 5 + rr * 3.4, 1.0 + rr * 0.7, c * 5 + k, 'foam', (x, z) => ctx.frame(0, ss, 0, 0).y * 0 + wy + 0.3 + 0 * (x + z));
      ctx.mist.push({ x: e.x, y: wy, z: e.z, radius: 3 + rr, height: 2.5 + rr * 0.4, density: 0.5 });
    }
    // a toppled concrete slab at some feet
    if (rnd() < 0.45) {
      const ss = s + (rnd() - 0.5) * 14;
      const f = ctx.frame(0, ss, 0, 0);
      const e = ctx.frame(0, ss, side * (f.halfWidth + 3.4), 0);
      const wy = ctx.frame(0, ss, side * f.halfWidth, 0).y;
      const g = ctx.kit.terrain('concrete', e.x, e.z);
      g.waterY = wy;
      g.boxAt(e.x, wy + 0.5, e.z, 3.6, 0.9, 2.4, rnd() * TAU, (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.4);
      reg.strips.ring(e.x, wy + 0.3, e.z, 2.6, 0.7, ss);
    }
  }
}

/** Breaking-wave churn: stream-aligned foam streaks across the whole channel plus rings round the gameplay rocks and barges. */
function churn(ctx: BuildContext, reg: OutflowReg, rnd: () => number): void {
  const n = dens(ctx, 34, 12);
  for (let i = 0; i < n; i++) {
    const s = S0 + (S1 - S0 - 30) * ((i + rnd() * 0.9) / n);
    const f = ctx.frame(0, s, 0, 0);
    const u = (rnd() * 2 - 1) * (f.halfWidth - 3);
    const e = ctx.frame(0, s, u, 0);
    const dl = Math.hypot(f.tx, f.tz) || 1;
    reg.strips.tail(e.x, e.y + 0.3, e.z, f.tx / dl, f.tz / dl, 7 + rnd() * 15, 0.5 + rnd() * 1.1, i * 1.7, 'foam', (x, z) => e.y + 0.3 + 0 * (x + z));
  }
  // the gameplay rocks, reef and oil barges sit in the stream: rings and wakes round them (obstacle / ramp positions from the layout)
  for (const [s, u, r] of [[3570, -21, 9], [3705, 21, 9], [3600, 8, 6], [3780, -14, 4]] as const) {
    const f = ctx.frame(0, s, u, 0);
    const dl = Math.hypot(f.tx, f.tz) || 1;
    reg.strips.ring(f.x, f.y + 0.3, f.z, r * 1.05, 1.1, s);
    reg.strips.tail(f.x, f.y + 0.3, f.z, f.tx / dl, f.tz / dl, r * 2.4, r * 0.8, s * 0.1, 'foam');
    ctx.mist.push({ x: f.x, y: f.y, z: f.z, radius: r + 3, height: 3, density: 0.55 });
  }
}

// ───────────────────────────── booms, buoys, spray ─────────────────────────────

function booms(ctx: BuildContext, reg: OutflowReg, rnd: () => number): void {
  for (const side of [-1, 1] as const) {
    let s = S0;
    while (s < S1 - 8) {
      // runs of 40 - 90 m with gaps between them
      const run = 40 + rnd() * 50;
      const end = Math.min(S1 - 4, s + run);
      for (let a = s; a < end - 7; a += 8) {
        const fa = ctx.frame(0, a, side * (ctx.frame(0, a, 0, 0).halfWidth - 0.7), 0);
        const fb = ctx.frame(0, a + 8, side * (ctx.frame(0, a + 8, 0, 0).halfWidth - 0.7), 0);
        const P = new Pose(ctx, fa.x, fa.y, fa.z);
        P.pipe(P.surf('rubber', false), [0, 0.12, 0], [fb.x - fa.x, fb.y - fa.y + 0.12, fb.z - fa.z], 0.16, 0.16, 5, 'none');
        const mx = (fb.x - fa.x) / 2;
        const mz = (fb.z - fa.z) / 2;
        const my = (fb.y - fa.y) / 2;
        P.cyl(P.surf('hazard', false), mx, my - 0.1, mz, 0.4, 0.34, 0.6, 5, 'top');
      }
      s = end + 18 + rnd() * 36;
    }
    // lane buoys riding a little inside the boom
    for (let b = S0 + rnd() * 14; b < S1 - 4; b += (18 + rnd() * 12) / Math.max(0.5, ctx.q.density)) {
      const hw = ctx.frame(0, b, 0, 0).halfWidth;
      const u = side * (hw - 2.7 - rnd() * 3);
      const f = ctx.frame(0, b, u, 0);
      reg.buoys.add({ x: f.x, y: f.y, z: f.z, phase: rnd() * TAU, scale: 0.9 + rnd() * 0.4, yaw: rnd() * TAU });
    }
  }
}

function spray(ctx: BuildContext, rnd: () => number): void {
  for (let s = S0 + 6; s < S1; s += 22) {
    for (const side of [-1, 1] as const) {
      const hw = ctx.frame(0, s, 0, 0).halfWidth;
      const f = ctx.frame(0, s + (rnd() - 0.5) * 8, side * hw * (0.25 + rnd() * 0.55), 0);
      ctx.mist.push({ x: f.x, y: f.y, z: f.z, radius: 10 + rnd() * 7, height: 5 + rnd() * 3, density: 0.45 + rnd() * 0.35 });
    }
  }
}
