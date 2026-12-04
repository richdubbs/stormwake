/**
 * Ironvale reservoir: concrete shipyard quays / piers beside the channels (outside every channel's water edge).
 *
 * `findPiers` scans both banks of the reservoir for stretches where the generic terrain leaves room for a quay
 * (rock not yet reaching deck height, no other channel such as the inside lane within reach) and returns
 * non-overlapping sites. `buildPier` raises a caisson from the seabed to a deck 3.6 m above the local water, with a
 * battered fender face, coping, bollards, rubber fenders, rails, joints and a working deck (container stacks, skips,
 * drums, a work shed, yard lamps) on the terrain-free part of the deck.
 */
import * as THREE from 'three/webgpu';
import { LFrame } from '../dynamic/propGeo';
import type { BuildContext } from '../kit/types';
import type { LatticeSet } from './reservoirCranes';
import { ChannelGuard, Rig, TAU, groundAt, tube } from './reservoirKit';

export interface PierSite {
  s: number;
  side: 1 | -1;
  len: number;
  /** Usable depth from the front edge to the rock (m). */
  depth: number;
  gap: number;
  deckY: number;
  /** Water level at the channel edge next to the pier. */
  wy: number;
  baseY: number;
  /** Front-centre at deck height; local -Z along the channel, outward = side * local X. */
  F: LFrame;
  x: number; z: number; yaw: number;
}

const DECK_H = 3.6;
const _p = new THREE.Vector3();

export function evalPier(
  ctx: BuildContext, guard: ChannelGuard, s: number, side: 1 | -1, len: number, minDepth: number, maxDepth: number,
): PierSite | null {
  const hw = ctx.frame(0, s, 0, 0).halfWidth;
  const wy = ctx.frame(0, s, side * hw, 0).y;
  const deckY = wy + DECK_H;
  for (const gap of [5, 7.5, 10, 13]) {
    const fc = ctx.frame(0, s, side * (hw + gap), 0);
    const F = new LFrame(fc.x, deckY, fc.z, fc.yaw);
    let ok = true;
    let depth = maxDepth;
    let baseY = deckY - 4;
    for (let zi = -3; zi <= 3 && ok; zi++) {
      const z = (zi * len) / 6;
      F.point(0, 0, z, _p);
      if (guard.clearance(_p.x, _p.z, wy) < 2.2) { ok = false; break; }
      let t = 0;
      for (; t < maxDepth; t += 2) {
        F.point(side * t, 0, z, _p);
        const gh = groundAt(ctx, _p.x, _p.z);
        if (!Number.isNaN(gh)) baseY = Math.min(baseY, gh);
        if (!Number.isNaN(gh) && gh > deckY - 0.4) break;
        if (guard.clearance(_p.x, _p.z, wy) < 2.2) break;
      }
      depth = Math.min(depth, t);
    }
    if (ok && depth >= minDepth) {
      return { s, side, len, depth: Math.min(depth, maxDepth), gap, deckY, wy, baseY: baseY - 1.5, F, x: fc.x, z: fc.z, yaw: fc.yaw };
    }
  }
  return null;
}

/** Greedy selection of non-overlapping pier sites, preferring the requested centres. */
export function findPiers(
  ctx: BuildContext, guard: ChannelGuard, want: ReadonlyArray<{ s: number; side: 1 | -1; len: number }>, minDepth: number,
  rnd: () => number,
): PierSite[] {
  const out: PierSite[] = [];
  const taken: Array<{ a: number; b: number; side: number }> = [];
  const free = (s: number, side: number, len: number): boolean => taken.every((t) => t.side !== side || s - len / 2 > t.b + 6 || s + len / 2 < t.a - 6);
  for (const w of want) {
    const len = w.len;
    let best: PierSite | null = null;
    // search outward from the preferred centre
    for (let d = 0; d <= 50 && !best; d += 10) {
      for (const sg of d === 0 ? [0] : [-1, 1]) {
        const s = w.s + sg * d + (rnd() - 0.5) * 4;
        if (s < 560 + len / 2 || s > 1400 - len / 2 || !free(s, w.side, len)) continue;
        const site = evalPier(ctx, guard, s, w.side, len, minDepth, 46);
        if (site) { best = site; break; }
      }
    }
    if (best) {
      out.push(best);
      taken.push({ a: best.s - len / 2, b: best.s + len / 2, side: best.side });
    }
  }
  return out;
}

// ───────────────────────────── deck props ─────────────────────────────

const CONTAINER_KINDS = ['paintedSteel', 'rustSteel', 'terracotta', 'concrete', 'paintedSteel', 'rustSteel'] as const;
const LIVERY: ReadonlyArray<readonly [number, number, number]> = [[2.2, 0.62, 0.34], [2.3, 1.55, 0.4], [0.55, 1.15, 2.1], [1.75, 1.85, 1.9]];

/** Is local deck point (o, z) free of rock (the slope reaches the deck at the back of the pier)? */
function deckFree(ctx: BuildContext, site: PierSite, o: number, z: number, margin = 3): boolean {
  for (const dz of [-margin, 0, margin]) {
    for (const dox of [-margin, 0, margin]) {
      site.F.point(site.side * (o + dox), 0, z + dz, _p);
      const gh = groundAt(ctx, _p.x, _p.z);
      if (!Number.isNaN(gh) && gh > site.deckY - 0.35) return false;
    }
  }
  return true;
}

export interface PierBuild {
  /** Deck-local centre (o, z) where a crane may stand, or null. */
  craneO: number;
  occupied: Array<{ o0: number; o1: number; z0: number; z1: number }>;
}

export function buildPier(
  ctx: BuildContext, rig: Rig, site: PierSite, rnd: () => number, withCrane: boolean, lat?: LatticeSet,
): PierBuild {
  const { F, side, len, depth, deckY } = site;
  rig.at(site.x, site.z);
  const conc = rig.g('concrete');
  const dark = rig.g('darkConcrete');
  const steel = rig.g('rustSteel');
  const hazard = rig.g('hazard');
  const rubber = rig.g('rubber', false);
  const thin = 1 / Math.pow(ctx.q.density, 0.8);
  const D = depth + 2.5; // the back of the deck sinks into the slope
  const yb = site.baseY - deckY;

  // caisson from the seabed to the deck
  conc.prism(F.m(0, 0, 0), [0, yb, side * D, yb, side * D, 0, 0, 0], len);
  // weathered quay face: rusted sheet piling through the tide range under a poured-concrete lift (it used to be one dark
  // slab the height of the quay, which read as a black wall from the boats), a pour joint, and the tide stain below water
  steel.box(F.m(side * -0.06, -2.85, 0, 0.14, 1.5, len + 0.1));
  dark.box(F.m(side * -0.05, -1.1, 0, 0.12, 0.14, len + 0.1));
  dark.box(F.m(side * -0.05, -DECK_H - 0.6, 0, 0.12, 1.4, len + 0.1));
  // sheet-pile ribs, rust bleeding down the lift and the sodium way-lamps tucked under the coping
  const facing = (g: typeof conc, z0: number, z1: number, y0: number, y1: number, out: number): void => {
    const pts: number[] = [];
    for (const z of [z0, z1]) for (const y of [y0, y1]) { F.point(side * -out, y, z, _p); pts.push(_p.x, _p.y, _p.z); }
    g.grid(2, 2, pts, { flip: side > 0 });
  };
  const ribPitch = 3.1 * thin;
  for (let z = -len / 2 + 1.2, k = 0; z < len / 2 - 1; z += ribPitch, k++) {
    facing(conc, z, z + 0.34, -3.55, -2.1, 0.15);
    if (k % 3 === 1) facing(steel, z + 1.1, z + 1.45 + (k % 5) * 0.12, -2.1, -0.1 - (k % 4) * 0.12, 0.012);
  }
  const lamp = rig.e('#ffb23a', 2.6);
  for (let z = -len / 2 + 6.5; z < len / 2 - 3; z += 10.5 * thin) facing(lamp, z - 0.55, z + 0.55, -0.56, -0.3, 0.16);
  // coping, hazard edge line and kerb
  dark.box(F.m(side * 0.55, 0.14, 0, 1.1, 0.34, len));
  hazard.box(F.m(side * 1.35, 0.03, 0, 0.35, 0.06, len - 0.4));
  conc.box(F.m(side * (D - 0.4), 0.45, 0, 0.8, 0.9, len + 0.2));
  // expansion joints and drains across the deck
  const nJ = Math.floor(len / (12 * thin));
  for (let k = 0; k <= nJ; k++) dark.box(F.m(side * (D * 0.5 + 0.5), 0.02, -len / 2 + (k * len) / nJ, D - 2, 0.05, 0.16));
  for (let k = 0; k < 3; k++) dark.box(F.m(side * (3 + k * (D - 6) * 0.45), 0.02, 0, 0.16, 0.05, len - 0.5));
  // bollards, rubber fenders, ladders and mooring rings along the face (spacing grows as quality drops)
  for (let z = -len / 2 + 6; z < len / 2 - 2; z += 12 * thin) {
    tube(steel, F.base, side * 2.2, 0, z, side * 2.2, 0.85, z, 0.5, 0.36, 8, 'top');
    steel.cyl(F.m(side * 2.2, 0.82, z), 0.55, 0.55, 0.14, 8, 'both');
  }
  for (let z = -len / 2 + 3; z < len / 2 - 1; z += 7 * thin) {
    rubber.box(F.m(side * -0.36, -1.3, z, 0.5, 2.3, 0.62));
    facing(hazard, z - 0.34, z + 0.34, -0.62, -0.14, 0.63);
  }
  for (const z of ctx.q.density > 0.6 ? [-len * 0.3, len * 0.2] : [len * 0.2]) {
    for (const dz of [-0.3, 0.3]) steel.box(F.m(side * -0.05, -DECK_H / 2, z + dz, 0.06, DECK_H + 0.4, 0.08));
    for (let y = -DECK_H + 0.4; y < -0.2; y += 0.5) steel.box(F.m(side * -0.05, y, z, 0.06, 0.06, 0.6));
  }

  // working deck
  const occupied: PierBuild['occupied'] = [];
  const craneO = Math.max(13.2, Math.min(16.5, depth * 0.52));
  const lz = len >= 70 ? 30 : 22;
  // the crane keeps its two rail strips and the zones in front of its leg shoes free; the corridor between the rails is cargo space
  if (withCrane) {
    for (const sg of [-1, 1]) occupied.push({ o0: craneO + sg * 9.5 - 2.6, o1: craneO + sg * 9.5 + 2.6, z0: -len / 2, z1: len / 2 });
  }
  const placeOk = (o: number, z: number, hx: number, hz: number): boolean => {
    for (const r of occupied) if (o + hx > r.o0 && o - hx < r.o1 && z + hz > r.z0 && z - hz < r.z1) return false;
    return deckFree(ctx, site, o, z, Math.max(hx, hz)) && o - hx > 2.0;
  };
  const claim = (o: number, z: number, hx: number, hz: number): void => { occupied.push({ o0: o - hx, o1: o + hx, z0: z - hz, z1: z + hz }); };

  // container stacks (some toppled) along the back
  const nStacks = Math.round(ctx.q.density * 5) + 1;
  for (let n = 0, tries = 0; n < nStacks && tries < 40; tries++) {
    const inner = withCrane && rnd() < 0.85;
    const o = inner ? craneO + (rnd() - 0.5) * 8 : depth - 7 - rnd() * (depth * 0.5);
    const z = inner ? (rnd() - 0.5) * 2 * (lz - 10) : (rnd() - 0.5) * (len - 14);
    const long = inner || rnd() < 0.7; // container long axis along the pier (z) or across it (x)
    const hx = long ? 1.4 : 6.2;
    const hz = long ? 6.2 : 1.4;
    if (!placeOk(o, z, hx + 0.6, hz + 0.6)) continue;
    claim(o, z, hx + 0.6, hz + 0.6);
    n++;
    const cols = 1 + Math.floor(rnd() * 2);
    const levels = 1 + Math.floor(rnd() * 3);
    for (let c = 0; c < cols; c++) {
      const off = (c - (cols - 1) / 2) * (long ? 2.7 : 2.7);
      for (let l = 0; l < levels; l++) {
        const kind = CONTAINER_KINDS[Math.floor(rnd() * CONTAINER_KINDS.length)]!;
        const jx = (rnd() - 0.5) * 0.25;
        const yaw = long ? 0 : Math.PI / 2;
        const cxo = long ? off : 0;
        const czo = long ? 0 : off;
        rig.g(kind).box(F.m(side * (o + cxo + jx), 1.3 + l * 2.62, z + czo, 2.45, 2.55, 12.2, yaw + (long ? 0 : 0)));
        // corrugated, painted face toward the water: ribs and frame rails in one of four freight liveries
        if (lat && (long ? c === 0 : true)) {
          const tint = LIVERY[(n * 3 + c * 2 + l) % LIVERY.length]!;
          const fx = side * (o + cxo + jx - (long ? 1.27 : 6.15));
          const hz2 = long ? 6.05 : 1.2;
          const y0 = 0.06 + l * 2.62;
          lat.grey.panel(F, [fx, y0, z + czo - hz2], [fx, y0, z + czo + hz2], [fx, y0 + 2.46, z + czo + hz2], [fx, y0 + 2.46, z + czo - hz2],
            long ? 22 : 4, 1, { mode: 3, member: 0.2, lo: 0.8, hi: 1.05, r: tint[0], g: tint[1], b: tint[2] });
        }
      }
    }
  }
  // skips, drums, cable reels, a work shed with a lit window
  for (let n = 0, tries = 0; n < 5 && tries < 40; tries++) {
    const o = 4 + rnd() * (depth - 8);
    const z = (rnd() - 0.5) * (len - 6);
    if (!placeOk(o, z, 2.2, 2.2)) continue;
    claim(o, z, 2.2, 2.2);
    n++;
    const kind = n % 3;
    if (kind === 0) {
      rig.g('paintedSteel').prism(F.m(side * o, 0, z, 1, 1, 1, rnd() * TAU), [-1.2, 0, 1.2, 0, 1.5, 1.1, -1.5, 1.1], 2.4);
      steel.box(F.m(side * o, 1.12, z, 3.0, 0.12, 2.5, 0));
    } else if (kind === 1) {
      for (let k = 0; k < 4; k++) {
        const dx = (k % 2) * 0.75 - 0.4;
        const dz = Math.floor(k / 2) * 0.75 - 0.4;
        rig.g(k % 2 ? 'rustSteel' : 'paintedSteel').cyl(F.m(side * (o + dx), 0, z + dz), 0.36, 0.36, 0.95, 8, 'both');
      }
    } else {
      conc.box(F.m(side * o, 1.7, z, 4.2, 3.4, 3.4, rnd() * 0.3));
      rig.g('paintedSteel').box(F.m(side * o, 3.5, z, 4.7, 0.3, 3.9, 0));
      rig.e('#ffb23a', 2.4).box(F.m(side * (o - side * 2.14), 2.0, z, 0.06, 0.8, 1.0));
      claim(o, z, 3.2, 3.2);
    }
  }
  // yard lamps on short poles (emissive heads; a few real lights)
  for (let k = 0; k < 3; k++) {
    const o = 6 + k * Math.max(8, depth * 0.3);
    const z = -len / 2 + 4 + k * (len / 3);
    if (!deckFree(ctx, site, o, z, 1)) continue;
    tube(steel, F.base, side * o, 0, z, side * o, 8.4, z, 0.14, 0.09, 6, 'top');
    steel.box(F.m(side * o, 8.5, z, 0.5, 0.12, 1.4));
    rig.e('#ffb23a', 3.4).box(F.m(side * o, 8.38, z, 0.4, 0.08, 1.2));
    if (k === 1) {
      F.point(side * o, 8.0, z, _p);
      ctx.lights.add({ x: _p.x, y: _p.y, z: _p.z, color: '#ffa94a', intensity: 700, distance: 55 });
    }
  }
  return { craneO, occupied };
}
