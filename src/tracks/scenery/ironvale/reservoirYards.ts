/**
 * Ironvale reservoir: the decaying shipyard bank above the quays. Flat-enough pads are found on the terrain behind the
 * embankments (never near a channel) and each receives one industrial feature: tank farm, silo cluster with a
 * conveyor gantry, power substation, pump house, pipe rack, container yard, a graving dock with a ship's hull on
 * blocks, rusting hull sections on slipways, workshops, abandoned vehicles, chain-link fences, yard lamps.
 */
import * as THREE from 'three/webgpu';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { LFrame } from '../dynamic/propGeo';
import type { BuildContext } from '../kit/types';
import type { LatticeSet } from './reservoirCranes';
import { ChannelGuard, Rig, TAU, bar, groundAt, latticeBeam, tube } from './reservoirKit';

export interface Pad {
  x: number; z: number; yaw: number;
  /** Top surface of the pad slab and the lowest ground under it. */
  top: number; low: number;
  w: number; d: number;
  F: LFrame;
}

export type YardKind = 'tanks' | 'silos' | 'substation' | 'pumps' | 'pipes' | 'containers' | 'dock' | 'slipway' | 'workshop' | 'vehicles';

const _p = new THREE.Vector3();

/** Find the pad nearest the channel (offset `u0..u1` beyond the water edge) whose terrain relief is within `tol`. */
export function findPad(
  ctx: BuildContext, guard: ChannelGuard, taken: Pad[], s: number, side: 1 | -1, w: number, d: number, u0: number, u1: number, tol: number,
): Pad | null {
  const hw = ctx.frame(0, s, 0, 0).halfWidth;
  for (let off = u0; off <= u1; off += 8) {
    const f = ctx.frame(0, s, side * (hw + off + d / 2), 0);
    const F = new LFrame(f.x, 0, f.z, f.yaw);
    let lo = Infinity;
    let hi = -Infinity;
    let ok = true;
    for (let i = -2; i <= 2 && ok; i++) {
      for (let j = -2; j <= 2 && ok; j++) {
        F.point(i * d / 4, 0, j * w / 4, _p);
        const gh = groundAt(ctx, _p.x, _p.z);
        if (Number.isNaN(gh)) { ok = false; break; }
        lo = Math.min(lo, gh);
        hi = Math.max(hi, gh);
        if (hi - lo > tol) { ok = false; break; }
      }
    }
    if (!ok) continue;
    let clear = true;
    for (const [i, j] of [[-2, -2], [2, -2], [2, 2], [-2, 2], [0, 0]] as const) {
      F.point(i * d / 4, 0, j * w / 4, _p);
      if (guard.clearance(_p.x, _p.z) < 22) { clear = false; break; }
    }
    if (!clear) continue;
    // keep clear of previously placed pads (circle test on the footprint diagonals)
    const r = Math.hypot(w, d) / 2;
    if (taken.some((t) => Math.hypot(t.x - f.x, t.z - f.z) < r + Math.hypot(t.w, t.d) / 2 + 4)) continue;
    const pad: Pad = { x: f.x, z: f.z, yaw: f.yaw, top: hi + 0.12, low: lo, w, d, F: new LFrame(f.x, hi + 0.12, f.z, f.yaw), };
    return pad;
  }
  return null;
}

/** Flat pad nearest a world target (spiral search in 8 m steps), used for the island inside the reservoir U. */
export function findPadAround(
  ctx: BuildContext, guard: ChannelGuard, taken: Pad[], tx: number, tz: number, radius: number, w: number, d: number, yaw: number, tol: number,
): Pad | null {
  const F = new LFrame(0, 0, 0, yaw);
  let best: Pad | null = null;
  let bestScore = Infinity;
  for (let dx = -radius; dx <= radius; dx += 8) {
    for (let dz = -radius; dz <= radius; dz += 8) {
      const cx = tx + dx;
      const cz = tz + dz;
      F.base.setPosition(cx, 0, cz);
      let lo = Infinity;
      let hi = -Infinity;
      let ok = true;
      for (let i = -2; i <= 2 && ok; i++) {
        for (let j = -2; j <= 2 && ok; j++) {
          F.point(i * d / 4, 0, j * w / 4, _p);
          const gh = groundAt(ctx, _p.x, _p.z);
          if (Number.isNaN(gh)) { ok = false; break; }
          lo = Math.min(lo, gh);
          hi = Math.max(hi, gh);
          if (hi - lo > tol) { ok = false; break; }
        }
      }
      if (!ok) continue;
      let clear = true;
      for (const [i, j] of [[-2, -2], [2, -2], [2, 2], [-2, 2], [0, 0]] as const) {
        F.point(i * d / 4, 0, j * w / 4, _p);
        if (guard.clearance(_p.x, _p.z) < 20) { clear = false; break; }
      }
      if (!clear) continue;
      const r = Math.hypot(w, d) / 2;
      if (taken.some((t) => Math.hypot(t.x - cx, t.z - cz) < r + Math.hypot(t.w, t.d) / 2 + 4)) continue;
      const score = Math.hypot(dx, dz) + (hi - lo) * 8;
      if (score < bestScore) {
        bestScore = score;
        best = { x: cx, z: cz, yaw, top: hi + 0.12, low: lo, w, d, F: new LFrame(cx, hi + 0.12, cz, yaw) };
      }
    }
  }
  return best;
}

/** Concrete slab from the lowest ground up to the pad top, with a kerb and apron markings. */
export function padSlab(rig: Rig, pad: Pad): void {
  const { F, w, d, low, top } = pad;
  const conc = rig.g('concrete');
  const dark = rig.g('darkConcrete');
  const depth = top - low + 0.6;
  conc.box(F.m(0, -depth / 2 + 0.02, 0, d, depth, w));
  dark.box(F.m(0, 0.05, 0, d - 1.2, 0.04, w - 1.2));
  for (let k = -1; k <= 1; k += 2) dark.box(F.m(k * (d / 2 - 0.3), 0.18, 0, 0.5, 0.36, w + 0.4));
  for (let k = -1; k <= 1; k += 2) dark.box(F.m(0, 0.18, k * (w / 2 - 0.3), d + 0.4, 0.36, 0.5));
}

// ───────────────────────────── features ─────────────────────────────
// Local frame of every feature: pad centre on the slab surface, +X across, -Z along the channel.

function fenceRect(L: LatticeSet, rig: Rig, F: LFrame, d: number, w: number, h = 2.4): void {
  const post = rig.g('rustSteel', false);
  const hx = d / 2;
  const hz = w / 2;
  const edge = (x0: number, z0: number, x1: number, z1: number): void => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    L.grey.panel(F, [x0, 0.1, z0], [x1, 0.1, z1], [x1, h, z1], [x0, h, z0], Math.max(4, Math.round(len / 0.6)), 4, { mode: 2, member: 0.05, lo: 0.8, hi: 1.0 });
  };
  edge(-hx, -hz, hx, -hz);
  edge(hx, -hz, hx, hz);
  edge(hx, hz, -hx, hz);
  edge(-hx, hz, -hx, -hz);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) tube(post, F.base, sx * hx, 0, sz * hz, sx * hx, h + 0.3, sz * hz, 0.09, 0.07, 3, 'none');
}

function tankFarm(ctx: BuildContext, L: LatticeSet, rig: Rig, pad: Pad, rnd: () => number): void {
  const { F } = pad;
  const seg = Math.max(7, Math.round(10 * ctx.q.detail));
  const body = rig.g('plaster');
  const rust = rig.g('rustSteel');
  const dark = rig.g('darkConcrete');
  const conc = rig.g('concrete');
  const cols = pad.w > 58 ? 3 : 2;
  const rows = 2;
  const cw = pad.w / cols;
  const cd = pad.d / rows;
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const r = Math.min(cw, cd) * (0.3 + rnd() * 0.08);
      const h = 9 + rnd() * 9;
      const x = (j - 0.5) * cd + (rnd() - 0.5) * 2;
      const z = (i - (cols - 1) / 2) * cw + (rnd() - 0.5) * 2;
      conc.cyl(F.m(x, 0, z), r + 0.8, r + 0.5, 0.9, seg, 'top');
      (rnd() < 0.35 ? rust : body).cyl(F.m(x, 0.9, z), r, r * 0.995, h, seg, 'top');
      // floating roof deck sunk below the rim, wind girder ring, roof stair landing
      const sink = rnd() * 2.2;
      rust.cyl(F.m(x, 0.9 + h - 0.3 - sink, z), r * 0.97, r * 0.97, 0.25, seg, 'top');
      dark.cyl(F.m(x, 0.9 + h * 0.5, z), r * 1.012, r * 1.012, 0.2, seg, 'none');
      for (let k = 0; k < 2; k++) {
        const a = rnd() * TAU;
        const hh = 2 + rnd() * 5;
        dark.box(F.m(x + Math.cos(a) * r * 0.998, 0.9 + h - 1.3 - hh / 2, z + Math.sin(a) * r * 0.998, 0.05, hh, 0.7, -a));
      }
      const a = rnd() * TAU;
      L.grey.panel(F, [x + Math.cos(a) * (r + 0.3) - 0.5, 1, z + Math.sin(a) * (r + 0.3)], [x + Math.cos(a) * (r + 0.3) + 0.5, 1, z + Math.sin(a) * (r + 0.3)], [x + Math.cos(a) * (r + 0.3) + 0.5, h + 0.9, z + Math.sin(a) * (r + 0.3)], [x + Math.cos(a) * (r + 0.3) - 0.5, h + 0.9, z + Math.sin(a) * (r + 0.3)], 1, Math.round(h * 1.6), { mode: 1, member: 0.06 });
      // pipe stub to the manifold
      tube(rust, F.base, x, 1.3, z, x * 0.1, 0.7, z + (rnd() - 0.5) * 6, 0.35, 0.35, 5, 'none');
    }
  }
  // bund wall and manifold pipes
  const wallH = 1.6;
  for (const sg of [-1, 1]) {
    conc.box(F.m(sg * (pad.d / 2 - 0.9), wallH / 2, 0, 0.8, wallH, pad.w - 1.6));
    conc.box(F.m(0, wallH / 2, sg * (pad.w / 2 - 0.9), pad.d - 1.6, wallH, 0.8));
  }
  tube(rust, F.base, 0, 0.9, -pad.w / 2 + 3, 0, 0.9, pad.w / 2 - 3, 0.45, 0.45, 6, 'none');
  fenceRect(L, rig, F, pad.d + 3, pad.w + 3);
}

function siloCluster(ctx: BuildContext, L: LatticeSet, rig: Rig, pad: Pad, rnd: () => number): void {
  const { F } = pad;
  const seg = Math.max(7, Math.round(9 * ctx.q.detail));
  const conc = rig.g('concrete');
  const dark = rig.g('darkConcrete');
  const rust = rig.g('rustSteel');
  const n = pad.w > 36 ? 4 : 3;
  const spacing = (pad.w - 8) / (n - 1 || 1);
  let tallest = 0;
  const tops: Array<[number, number, number]> = [];
  for (let i = 0; i < n; i++) {
    const r = 3.2 + rnd() * 1.0;
    const h = 22 + rnd() * 10;
    const x = (rnd() - 0.5) * 3;
    const z = -pad.w / 2 + 4 + i * spacing;
    // hopper on legs, tapering shaft with form-work bands, conical roof with a vent
    conc.cyl(F.m(x, 5.2, z), r, r * 0.97, h, seg, 'bottom');
    rust.cyl(F.m(x, 1.0, z), 0.9, r * 0.98, 4.2, seg, 'none');
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * TAU + Math.PI / 4;
      tube(rust, F.base, x + Math.cos(a) * r * 0.85, 0, z + Math.sin(a) * r * 0.85, x + Math.cos(a) * r * 0.9, 5.4, z + Math.sin(a) * r * 0.9, 0.2, 0.2, 4, 'none');
    }
    for (let y = 9; y < h + 4; y += 9) dark.cyl(F.m(x, y, z), r * 1.012, r * 1.012, 0.35, seg, 'none');
    for (let k = 0; k < 3; k++) {
      const a = rnd() * TAU;
      const hh = 3 + rnd() * 9;
      dark.box(F.m(x + Math.cos(a) * r * 0.99, 5.2 + h - 2 - hh / 2, z + Math.sin(a) * r * 0.99, 0.05, hh, 0.45, -a));
    }
    rust.cyl(F.m(x, 5.2 + h, z), r * 1.02, 0.5, 2.4, seg, 'top');
    tube(rust, F.base, x, 5.2 + h + 2.3, z, x, 5.2 + h + 4.2, z, 0.2, 0.15, 5, 'top');
    const topY = 5.2 + h;
    tallest = Math.max(tallest, topY);
    tops.push([x, topY, z]);
    const a = rnd() * TAU;
    const lx = x + Math.cos(a) * (r + 0.35);
    const lz = z + Math.sin(a) * (r + 0.35);
    L.grey.panel(F, [lx - 0.4, 5.2, lz], [lx + 0.4, 5.2, lz], [lx + 0.4, topY + 0.9, lz], [lx - 0.4, topY + 0.9, lz], 1, Math.round(h * 1.4), { mode: 1, member: 0.06 });
  }
  // conveyor gantry: lattice beam rising from a loading shed to the first silo, with a head house on top
  const t0 = tops[0]!;
  conc.box(F.m(pad.d / 2 - 5, 3, -pad.w / 2 + 1, 8, 6, 8));
  rig.g('paintedSteel').box(F.m(pad.d / 2 - 5, 6.25, -pad.w / 2 + 1, 8.6, 0.5, 8.6));
  latticeBeam(L.rust, F, [pad.d / 2 - 5, 5.8, -pad.w / 2 + 3], [t0[0] + 1.5, t0[1] + 0.8, t0[2]], [0, 1, 0], 2.0, 2.3, 2.0, 2.3, 10, { member: 0.2, lo: 0.8, hi: 1.0, chords: rust, chordR: 0.12 });
  rig.g('paintedSteel').box(F.m(t0[0], t0[1] + 3.1, t0[2], 5.2, 2.6, 5.2));
  // aircraft-warning lamp on the tallest roof
  rig.e('#ff2a1a', 4.2).box(F.m(tops[0]![0], tallest + 4.4, tops[0]![2], 0.5, 0.5, 0.5));
  fenceRect(L, rig, F, pad.d + 2, pad.w + 2);
}

function substation(ctx: BuildContext, L: LatticeSet, rig: Rig, pad: Pad, rnd: () => number): void {
  const { F } = pad;
  const steel = rig.g('rustSteel');
  const paint = rig.g('paintedSteel');
  const conc = rig.g('concrete');
  const dark = rig.g('darkConcrete');
  const glass = rig.g('glass', false);
  const seg = Math.max(6, Math.round(8 * ctx.q.detail));
  // three oil-filled transformers with radiator banks, conservator tanks and porcelain bushings
  for (let i = 0; i < 3; i++) {
    const x = -pad.d * 0.18;
    const z = (i - 1) * (pad.w * 0.28);
    conc.box(F.m(x, 0.25, z, 6.4, 0.5, 5.2));
    paint.box(F.m(x, 2.6, z, 4.6, 4.1, 3.6));
    for (let k = -2; k <= 2; k += 1) paint.box(F.m(x + 2.7, 2.4, z + k * 0.62, 0.7, 3.4, 0.14));
    paint.cyl(F.m(x - 1.4, 4.4, z - 0.5, 1, 1, 1, 0, 0, Math.PI / 2), 0.7, 0.7, 3.4, seg, 'both');
    for (let k = -1; k <= 1; k++) {
      steel.cyl(F.m(x + k * 1.3, 4.6, z + 1.0), 0.28, 0.16, 1.5, seg, 'top');
      rig.g('terracotta').cyl(F.m(x + k * 1.3, 6.0, z + 1.0), 0.17, 0.14, 0.9, seg, 'none');
    }
  }
  // steel busbar gantry: four lattice posts, two beams, insulator strings
  const gx = pad.d * 0.18;
  const gz = pad.w * 0.34;
  for (const sg of [-1, 1]) {
    for (const sz of [-1, 1]) {
      tube(steel, F.base, gx + sg * 5, 0, sz * gz, gx + sg * 4.4, 13, sz * gz, 0.28, 0.2, 4, 'none');
    }
    bar(steel, F.base, gx + sg * 4.4, 13, -gz, gx + sg * 4.4, 13, gz, 0.4);
  }
  bar(steel, F.base, gx - 4.4, 12, 0, gx + 4.4, 12, 0, 0.3);
  for (let k = -3; k <= 3; k++) {
    for (const sg of [-1, 1]) rig.g('terracotta').cyl(F.m(gx + sg * 4.4, 11.0, k * gz * 0.3), 0.12, 0.12, 1.9, 5, 'both');
  }
  for (let k = -1; k <= 1; k++) tube(rig.g('carbon', false), F.base, gx - 4.4, 11.0, k * gz * 0.6, gx + 4.4, 11.0, k * gz * 0.6, 0.04, 0.04, 3, 'none');
  // control building with a lit window and a flat roof plant
  conc.box(F.m(pad.d * 0.34, 2.4, -pad.w * 0.32, 7, 4.8, 9));
  dark.box(F.m(pad.d * 0.34, 4.9, -pad.w * 0.32, 7.6, 0.3, 9.6));
  glass.box(F.m(pad.d * 0.34 - 3.52, 2.8, -pad.w * 0.32, 0.06, 1.2, 4.2));
  rig.e('#ffb23a', 2.6).box(F.m(pad.d * 0.34 - 3.55, 2.8, -pad.w * 0.32 + (rnd() - 0.5), 0.04, 0.7, 1.3));
  fenceRect(L, rig, F, pad.d + 1.5, pad.w + 1.5, 2.8);
}

function pumpHouse(ctx: BuildContext, L: LatticeSet, rig: Rig, pad: Pad, rnd: () => number): void {
  const { F } = pad;
  const conc = rig.g('concrete');
  const dark = rig.g('darkConcrete');
  const steel = rig.g('rustSteel');
  const paint = rig.g('paintedSteel');
  const seg = Math.max(6, Math.round(10 * ctx.q.detail));
  const bw = Math.min(pad.d - 4, 12);
  const bl = Math.min(pad.w - 4, 18);
  conc.box(F.m(0, 3.2, 0, bw, 6.4, bl));
  // saw-tooth gable roof, louvres and a roller door
  steel.prism(F.m(0, 6.4, 0, 1, 1, 1, 0, 0, 0), [-bw / 2 - 0.4, 0, bw / 2 + 0.4, 0, 0, 2.6], bl + 0.6);
  dark.box(F.m(bw / 2 + 0.02, 2.2, bl * 0.2, 0.08, 4.0, 3.6));
  for (let k = 0; k < 3; k++) dark.box(F.m(-bw / 2 - 0.03, 4.6, -bl / 2 + 3 + k * 3.4, 0.08, 1.0, 1.6));
  // header tank on a lattice stand, suction/discharge pipes, vent stack
  tube(paint, F.base, bw / 2 + 5, 0, -bl * 0.2, bw / 2 + 5, 9, -bl * 0.2, 0.7, 0.5, 4, 'none');
  paint.cyl(F.m(bw / 2 + 5, 9, -bl * 0.2), 2.4, 2.4, 3.2, seg, 'both');
  steel.cyl(F.m(bw / 2 + 5, 12.2, -bl * 0.2), 2.5, 0.2, 1.0, seg, 'top');
  for (let k = 0; k < 3; k++) tube(steel, F.base, bw / 2, 1.2 + k * 0.6, -bl * 0.35 + k * 1.4, bw / 2 + 14, 1.0, -bl * 0.35 + k * 1.4 + (rnd() - 0.5) * 6, 0.32, 0.32, 5, 'none');
  tube(steel, F.base, -bw * 0.25, 8.4, bl * 0.3, -bw * 0.25, 14, bl * 0.3, 0.5, 0.4, 6, 'top');
  rig.e('#ffb23a', 2.6).box(F.m(bw / 2 + 0.07, 5.4, -bl * 0.3, 0.05, 0.5, 1.0));
  fenceRect(L, rig, F, pad.d + 1, pad.w + 1);
}

function pipeRack(ctx: BuildContext, L: LatticeSet, rig: Rig, pad: Pad, rnd: () => number): void {
  const { F } = pad;
  const steel = rig.g('rustSteel');
  const paint = rig.g('paintedSteel');
  const dark = rig.g('darkConcrete');
  const seg = Math.max(5, Math.round(8 * ctx.q.detail));
  const len = pad.w - 2;
  const h = 8.5;
  for (let z = -len / 2; z <= len / 2 + 0.1; z += 8) {
    for (const sx of [-3.4, 3.4]) tube(steel, F.base, sx, 0, z, sx, h, z, 0.28, 0.24, 4, 'none');
    steel.box(F.m(0, h, z, 7.6, 0.4, 0.5));
    steel.box(F.m(0, h * 0.5, z, 7.0, 0.22, 0.3));
    bar(steel, F.base, -3.4, 0.4, z, 3.4, h * 0.5, z, 0.16);
  }
  const kinds = [paint, steel, dark, rig.g('hazard')];
  for (let k = 0; k < 5; k++) {
    const x = -2.8 + k * 1.4;
    const y = h + 0.6 + (k % 2) * 0.1;
    kinds[(k + Math.floor(rnd() * 3)) % kinds.length]!.cyl(F.m(x, y, -len / 2, 1, 1, 1, 0, Math.PI / 2, 0), 0.42 + (k % 3) * 0.1, 0.42 + (k % 3) * 0.1, len, seg, 'none');
  }
  // an expansion loop and a cable tray
  tube(steel, F.base, -2.8, h + 0.6, 0, -2.8, h + 4.2, 0, 0.45, 0.45, 5, 'none');
  tube(steel, F.base, -2.8, h + 4.2, 0, -2.8, h + 4.2, 7.5, 0.45, 0.45, 5, 'none');
  tube(steel, F.base, -2.8, h + 4.2, 7.5, -2.8, h + 0.6, 7.5, 0.45, 0.45, 5, 'none');
  L.grey.panel(F, [0, h + 0.5, -len / 2], [0, h + 0.5, len / 2], [0, h + 1.4, len / 2], [0, h + 1.4, -len / 2], Math.round(len / 2), 2, { mode: 2, member: 0.06 });
}

const CONT = ['paintedSteel', 'rustSteel', 'terracotta', 'hazard', 'paintedSteel', 'rustSteel'] as const;

function containerYard(ctx: BuildContext, L: LatticeSet, rig: Rig, pad: Pad, rnd: () => number): void {
  const { F } = pad;
  const dark = rig.g('darkConcrete');
  const n = Math.max(6, Math.round((pad.w * pad.d) / 150 * ctx.q.density));
  const rows = Math.floor(pad.d / 3.2);
  for (let r = 0; r < rows; r++) {
    const x = -pad.d / 2 + 1.8 + r * 3.2;
    const lanes = Math.floor((pad.w - 4) / 13);
    for (let l = 0; l < lanes; l++) {
      if (rnd() > n / (rows * lanes)) continue;
      const z = -pad.w / 2 + 8 + l * 13;
      const levels = 1 + Math.floor(rnd() * 3);
      for (let k = 0; k < levels; k++) {
        const kind = CONT[Math.floor(rnd() * CONT.length)]!;
        rig.g(kind).box(F.m(x + (rnd() - 0.5) * 0.2, 1.3 + k * 2.62, z + (rnd() - 0.5) * 0.8, 2.45, 2.55, 12.2, (rnd() - 0.5) * 0.03));
        if (k === levels - 1) dark.box(F.m(x, 2.64 + k * 2.62, z, 2.2, 0.08, 11.6));
      }
    }
  }
  // gantry reach stacker (portal) parked in the aisle
  const gx = pad.d / 2 - 2.6;
  for (const sz of [-1, 1]) for (const sx of [-1, 1]) tube(rig.g('hazard'), F.base, gx + sx * 4, 0, sz * 9, gx + sx * 4, 11, sz * 9, 0.4, 0.3, 4, 'none');
  latticeBeam(L.yellow, F, [gx - 4.5, 11.6, 0], [gx + 4.5, 11.6, 0], [0, 1, 0], 1.6, 1.8, 1.6, 1.8, 4, { member: 0.2 });
  bar(rig.g('hazard'), F.base, gx, 11.6, -9.5, gx, 11.6, 9.5, 0.9);
  fenceRect(L, rig, F, pad.d + 2, pad.w + 2);
}

/** Lofted ship hull (bow toward local +X) lying on keel blocks. */
function hullGeometry(g: GeoBuilder, F: LFrame, length: number, beam: number, depth: number, sections = 13, cols = 11): void {
  const pts = new Float32Array(sections * cols * 3);
  for (let i = 0; i < sections; i++) {
    const t = (i / (sections - 1)) * 2 - 1;
    const bow = Math.max(0, (t - 0.35) / 0.65);
    const stern = Math.max(0, (-t - 0.7) / 0.3);
    const B = (beam / 2) * (1 - bow * bow * 0.94) * (1 - stern * stern * 0.35);
    const D = depth * (1 + 0.12 * bow);
    for (let j = 0; j < cols; j++) {
      const a = -Math.PI / 2 + (j / (cols - 1)) * Math.PI;
      const k = (i * cols + j) * 3;
      pts[k] = t * length * 0.5;
      pts[k + 1] = D * Math.pow(1 - Math.cos(a), 0.7) * (1 - bow * 0.15) + 1.1;
      pts[k + 2] = B * Math.sin(a);
    }
  }
  g.grid(sections, cols, pts, { flip: true }, F.base);
}

function dryDock(_ctx: BuildContext, L: LatticeSet, rig: Rig, pad: Pad, rnd: () => number): void {
  const { F } = pad;
  const conc = rig.g('concrete');
  const dark = rig.g('darkConcrete');
  const steel = rig.g('rustSteel');
  const paint = rig.g('paintedSteel');
  const hazard = rig.g('hazard');
  const len = pad.w - 12;
  const beam = Math.min(pad.d - 14, 24);
  // graving dock walls with stepped altars on both sides, a floor, and a closed caisson gate at the water end
  for (const sg of [-1, 1]) {
    conc.box(F.m(sg * (beam / 2 + 2.2), 3.0, 0, 3.6, 6.0, len + 3));
    dark.box(F.m(sg * (beam / 2 + 0.8), 1.2, 0, 0.8, 0.5, len));
    dark.box(F.m(sg * (beam / 2 + 1.1), 3.4, 0, 0.7, 0.5, len));
    hazard.box(F.m(sg * (beam / 2 + 2.2), 6.04, 0, 0.5, 0.08, len + 2.8));
    for (let z = -len / 2 + 6; z < len / 2; z += 16) {
      tube(steel, F.base, sg * (beam / 2 + 2.2), 6, z, sg * (beam / 2 + 2.2), 6.9, z, 0.45, 0.32, 8, 'top');
    }
  }
  dark.box(F.m(0, 0.12, len / 2 + 1.2, beam + 4, 0.2, 0.5));
  steel.box(F.m(0, 2.8, len / 2 + 1.4, beam + 4.4, 5.6, 1.6));
  for (let x = -beam / 2; x <= beam / 2; x += beam / 4) dark.box(F.m(x, 2.8, len / 2 + 2.25, 0.5, 5.4, 0.2));
  // keel blocks and the hull on them
  for (let z = -len / 2 + 4; z < len / 2 - 4; z += 6.5) {
    conc.box(F.m(0, 0.55, z, 1.4, 1.1, 1.8));
    for (const sg of [-1, 1]) steel.box(F.m(sg * (beam * 0.26), 0.5, z, 0.7, 1.0, 1.2));
  }
  const hullLen = len - 6;
  const sink = rnd() * 0.2;
  // hull axis along local Z: rotate the lofted hull (bow +X) by 90 degrees
  const HF = new LFrame();
  HF.base.copy(F.m(0, sink, 0, 1, 1, 1, Math.PI / 2));
  hullGeometry(steel, HF, hullLen, beam - 3, 11 + rnd() * 2);
  // forecastle / deckhouse / funnel, derrick posts, scaffolding frames along the hull
  const deckY = 12.6;
  paint.box(F.m(0, deckY + 2.3, -hullLen * 0.34, beam * 0.5, 4.6, 7.5));
  paint.box(F.m(0, deckY + 5.3, -hullLen * 0.34, beam * 0.46, 1.8, 6.4));
  rig.g('glass', false).box(F.m(0, deckY + 5.3, -hullLen * 0.34 + 3.24, beam * 0.4, 1.0, 0.08));
  hazard.cyl(F.m(0, deckY + 4.6, -hullLen * 0.34 - 1.4), 1.9, 1.5, 5.8, 10, 'both');
  for (const z of [hullLen * 0.14, hullLen * 0.3]) tube(steel, F.base, 0, deckY, z, 0, deckY + 11, z, 0.35, 0.25, 5, 'none');
  bar(steel, F.base, 0, deckY + 10.5, hullLen * 0.14, 0, deckY + 10.5, hullLen * 0.3, 0.3);
  for (let z = -hullLen * 0.2; z < hullLen * 0.4; z += 9) {
    for (const sg of [-1, 1]) latticeBeam(L.rust, F, [sg * (beam / 2 + 0.2), 1, z], [sg * (beam / 2 + 0.2), 14, z], [0, 0, 1], 2.0, 1.6, 2.0, 1.6, 4, { member: 0.16, faces: [true, true, false, false], lo: 0.8, hi: 1 });
  }
  // portal crane rails and a parked travelling crane over the dock
  for (const sg of [-1, 1]) steel.box(F.m(sg * (beam / 2 + 4.6), 0.2, 0, 0.5, 0.2, len + 8));
  for (const sz of [-1, 1]) {
    for (const sg of [-1, 1]) tube(hazard, F.base, sg * (beam / 2 + 4.6), 0, sz * 6, sg * (beam / 2 + 3.4), 17, sz * 6, 0.45, 0.35, 4, 'none');
  }
  latticeBeam(L.yellow, F, [-(beam / 2 + 6), 17.4, 0], [beam / 2 + 6, 17.4, 0], [0, 1, 0], 2.4, 2.6, 2.4, 2.6, 8, { member: 0.22, lo: 0.85, hi: 1.1, chords: hazard, chordR: 0.16 });
  fenceRect(L, rig, F, pad.d + 2, pad.w + 2, 2.6);
}

/** Cut-away hull section (frames and shell plating) tilted on a slipway of timber rails. */
function slipwayHull(_ctx: BuildContext, _L: LatticeSet, rig: Rig, pad: Pad, rnd: () => number): void {
  const { F } = pad;
  const steel = rig.g('rustSteel');
  const timber = rig.g('timber');
  const dark = rig.g('darkConcrete');
  const conc = rig.g('concrete');
  const slope = 0.16;
  const len = pad.w - 8;
  // slipway rails and sleepers
  for (const sg of [-1, 1]) {
    conc.box(F.m(sg * 4.4, 0.35, 0, 1.2, 0.7, len + 6));
    steel.box(F.m(sg * 4.4, 0.8, 0, 0.3, 0.2, len + 6));
  }
  for (let z = -len / 2; z <= len / 2; z += 3) timber.box(F.m(0, 0.45, z, 9.6, 0.25, 0.5));
  const HF = new LFrame();
  HF.base.copy(F.m(0, 2.4, 0, 1, 1, 1, Math.PI / 2, 0, slope));
  hullGeometry(steel, HF, len, 12, 5.5, 9, 9);
  // exposed ribs and torn plating at the open end
  for (let i = 0; i < 6; i++) {
    const z = -len / 2 + 3 + i * (len - 6) / 5;
    for (const sg of [-1, 1]) bar(steel, F.base, sg * 5.5, 3.0 + i * 0.25, z, sg * 3.4, 8.2 + i * 0.25, z, 0.26);
  }
  for (let k = 0; k < 4; k++) dark.box(F.m((rnd() - 0.5) * 6, 2.5 + rnd() * 3, -len / 2 + rnd() * len, 2.8, 0.1, 1.8 + rnd() * 2, rnd() * 3, 0.3, 0.4));
  // cradle trolleys and a winch house
  conc.box(F.m(0, 1.4, len / 2 + 4.5, 5, 2.8, 4));
  steel.cyl(F.m(0, 3.0, len / 2 + 4.5, 1, 1, 1, 0, 0, Math.PI / 2), 0.8, 0.8, 4.2, 8, 'both');
}

function workshop(_ctx: BuildContext, L: LatticeSet, rig: Rig, pad: Pad, rnd: () => number): void {
  const { F } = pad;
  const conc = rig.g('concrete');
  const steel = rig.g('rustSteel');
  const paint = rig.g('paintedSteel');
  const dark = rig.g('darkConcrete');
  const bw = pad.d - 6;
  const bl = pad.w - 8;
  // long fabrication shed: steel portal frames, corrugated cladding, saw-tooth roof lights
  const bays = Math.max(3, Math.floor(bl / 8));
  conc.box(F.m(0, 0.5, 0, bw + 1, 1, bl + 1));
  for (let i = 0; i <= bays; i++) {
    const z = -bl / 2 + (i * bl) / bays;
    for (const sg of [-1, 1]) bar(steel, F.base, sg * bw / 2, 1, z, sg * bw / 2, 10, z, 0.4);
    bar(steel, F.base, -bw / 2, 10, z, 0, 12.2, z, 0.3);
    bar(steel, F.base, bw / 2, 10, z, 0, 12.2, z, 0.3);
  }
  paint.box(F.m(-bw / 2 + 0.1, 5.5, 0, 0.2, 9, bl));
  paint.box(F.m(0, 5.5, -bl / 2 + 0.1, bw, 9, 0.2));
  // roof sheets with missing panels
  for (let i = 0; i < bays; i++) {
    const z = -bl / 2 + ((i + 0.5) * bl) / bays;
    for (const sg of [-1, 1]) {
      if (rnd() < 0.15) continue;
      steel.box(F.m(sg * bw * 0.26, 11.25, z, bw * 0.55, 0.12, bl / bays - 0.3, 0, 0, sg * -0.22));
    }
  }
  dark.box(F.m(bw / 2 - 0.1, 4.0, bl * 0.2, 0.2, 7.0, 7.5));
  rig.e('#ffb23a', 2.4).box(F.m(bw / 2 + 0.02, 6.2, -bl * 0.25, 0.04, 0.5, 5));
  tube(steel, F.base, -bw * 0.25, 11.5, bl * 0.15, -bw * 0.25, 16, bl * 0.15, 0.45, 0.35, 6, 'top');
  L.grey.panel(F, [bw / 2 + 0.5, 0.1, -bl / 2], [bw / 2 + 0.5, 0.1, bl / 2], [bw / 2 + 0.5, 2.4, bl / 2], [bw / 2 + 0.5, 2.4, -bl / 2], Math.round(bl / 0.6), 4, { mode: 2, member: 0.05 });
}

/** Wrecked / abandoned trucks, vans and forklifts parked askew. */
function vehicles(_ctx: BuildContext, _L: LatticeSet, rig: Rig, pad: Pad, rnd: () => number): void {
  const { F } = pad;
  const n = 3 + Math.floor(rnd() * 3);
  const dark = rig.g('rubber', false);
  const glass = rig.g('glass', false);
  for (let i = 0; i < n; i++) {
    const x = (rnd() - 0.5) * (pad.d - 6);
    const z = (rnd() - 0.5) * (pad.w - 8);
    const yaw = rnd() * TAU;
    const kind = Math.floor(rnd() * 3);
    const VF = new LFrame();
    VF.base.copy(F.m(x, 0, z, 1, 1, 1, yaw, 0, (rnd() - 0.5) * 0.08));
    const col = [rig.g('hazard'), rig.g('paintedSteel'), rig.g('terracotta'), rig.g('rustSteel')][Math.floor(rnd() * 4)]!;
    if (kind === 0) {
      // flatbed lorry with a cab and a lashed load
      col.box(VF.m(0, 1.7, 1.8, 2.4, 2.1, 2.2));
      glass.box(VF.m(0, 2.2, 1.8 + 1.12, 2.0, 0.9, 0.05));
      rig.g('darkConcrete').box(VF.m(0, 1.05, -2.2, 2.5, 0.35, 6.8));
      rig.g('timber').box(VF.m(0, 1.6, -2.4, 2.3, 0.8, 5.6));
      for (const sx of [-1, 1]) for (const sz of [-2.8, -1.2, 1.8]) dark.cyl(VF.m(sx * 1.15, 0.5, sz, 1, 1, 1, 0, 0, Math.PI / 2), 0.5, 0.5, 0.35, 8, 'both');
    } else if (kind === 1) {
      // box van, nose down on a flat tyre
      col.box(VF.m(0, 1.8, 0, 2.3, 2.6, 5.4));
      glass.box(VF.m(0, 2.3, 2.72, 2.0, 0.9, 0.05));
      rig.g('rustSteel').box(VF.m(0, 3.18, 0, 2.2, 0.1, 5.2));
      for (const sx of [-1, 1]) for (const sz of [-1.7, 1.7]) dark.cyl(VF.m(sx * 1.1, 0.45, sz, 1, 1, 1, 0, 0, Math.PI / 2), 0.45, 0.45, 0.3, 8, 'both');
    } else {
      // forklift with a raised mast
      col.box(VF.m(0, 1.0, 0, 1.4, 1.3, 2.4));
      rig.g('rustSteel').box(VF.m(0, 2.3, -0.4, 1.5, 0.1, 1.4));
      for (const sx of [-0.55, 0.55]) rig.g('rustSteel').box(VF.m(sx, 2.0, 1.3, 0.12, 3.2, 0.12));
      for (const sx of [-1, 1]) dark.cyl(VF.m(sx * 0.7, 0.4, 0.6, 1, 1, 1, 0, 0, Math.PI / 2), 0.4, 0.4, 0.3, 7, 'both');
    }
  }
}

// ───────────────────────────── driver ─────────────────────────────

export interface YardPlan {
  s: number; side: 1 | -1; kind: YardKind; w: number; d: number;
  /** 1 = essential, 3 = dropped first when quality is reduced */
  prio: 1 | 2 | 3;
  /** World target on the island inside the reservoir U (s / side are then ignored). */
  at?: { x: number; z: number; yaw: number };
}

export function buildYards(
  ctx: BuildContext, guard: ChannelGuard, rig: Rig, L: LatticeSet, plan: readonly YardPlan[],
): Pad[] {
  const taken: Pad[] = [];
  const maxPrio = ctx.quality === 'low' ? 1 : ctx.quality === 'medium' ? 2 : 3;
  plan.forEach((yp, i) => {
    if (yp.prio > maxPrio) return;
    const rnd = ctx.rng(`reservoir:yard:${i}`);
    let pad: Pad | null;
    if (yp.at) {
      pad = findPadAround(ctx, guard, taken, yp.at.x, yp.at.z, 70, yp.w, yp.d, yp.at.yaw, 3.4) ?? findPadAround(ctx, guard, taken, yp.at.x, yp.at.z, 90, yp.w, yp.d, yp.at.yaw, 5.5);
    } else {
      pad = findPad(ctx, guard, taken, yp.s, yp.side, yp.w, yp.d, 62, 190, 3.2) ?? findPad(ctx, guard, taken, yp.s, yp.side, yp.w, yp.d, 62, 220, 5.5);
    }
    if (!pad) return;
    taken.push(pad);
    rig.at(pad.x, pad.z);
    padSlab(rig, pad);
    switch (yp.kind) {
      case 'tanks': tankFarm(ctx, L, rig, pad, rnd); break;
      case 'silos': siloCluster(ctx, L, rig, pad, rnd); break;
      case 'substation': substation(ctx, L, rig, pad, rnd); break;
      case 'pumps': pumpHouse(ctx, L, rig, pad, rnd); break;
      case 'pipes': pipeRack(ctx, L, rig, pad, rnd); break;
      case 'containers': containerYard(ctx, L, rig, pad, rnd); break;
      case 'dock': dryDock(ctx, L, rig, pad, rnd); break;
      case 'slipway': slipwayHull(ctx, L, rig, pad, rnd); break;
      case 'workshop': workshop(ctx, L, rig, pad, rnd); break;
      case 'vehicles': vehicles(ctx, L, rig, pad, rnd); break;
    }
    // a sodium yard lamp on the pad corner (real light on every other pad)
    const lx = pad.d / 2 - 1.5;
    const lz = pad.w / 2 - 1.5;
    tube(rig.g('rustSteel'), pad.F.base, lx, 0, lz, lx, 9, lz, 0.14, 0.1, 5, 'top');
    rig.e('#ffb23a', 3.4).box(pad.F.m(lx, 9.1, lz, 0.5, 0.1, 1.5));
    if (i % 2 === 0) {
      pad.F.point(lx, 8.8, lz, _p);
      ctx.lights.add({ x: _p.x, y: _p.y, z: _p.z, color: '#ffa94a', intensity: 900, distance: 60 });
    }
  });
  return taken;
}
