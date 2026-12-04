/**
 * Mega-spillway chute lining: poured-concrete training walls hugging both channel edges from the dam notch to the
 * stilling basin (grid-lofted along the spline), expansion-joint pilasters, lift lines, wet staining and rain
 * streaks, abrasion pits, weep slots and grated drains, cornice + walkway cap with slab joints and handrails, lamp posts,
 * crenellated cap teeth (decor-only baffle blocks). Everything stands at |u| >= halfWidth (never in the racing channel).
 */
import * as THREE from 'three/webgpu';
import { xf, type GeoBuilder } from '../kit/GeoBuilder';
import { spillRows } from '../solaris/plungeWater';
import { fbm3 } from '../kit/noise';
import { EMI, PLATEAU, clamp, lerp, loft, post, smooth, strut, type Sw } from './spillwayKit';

export const S_START = 1340;
export const S_END = 2280;

/** West-side stretch where the facing is omitted (the penstock pipe overhangs the flume there). */
export const NO_FACING = { side: 1 as const, s0: 1841, s1: 1968 };
/** West-side stretch where the gate-house wall rises all the way to the plateau (sluice #4 mouth). */
export const TALL_WALL = { side: 1 as const, s0: 1811, s1: 1840 };

/** Absolute y of the wall top at s: full height to the plateau at the crest, lower along the chute. */
export function wallTop(sw: Sw, s: number, side: 1 | -1): number {
  const h = lerp(31, 23, smooth(1480, 1570, s)) + 5 * smooth(1950, 2010, s);
  let top = Math.min(PLATEAU, sw.prof.water(s) + h);
  if (side === TALL_WALL.side) {
    const k = smooth(TALL_WALL.s0 - 6, TALL_WALL.s0, s) * (1 - smooth(TALL_WALL.s1 - 1, TALL_WALL.s1 + 3, s));
    top = lerp(top, PLATEAU, k);
  }
  return top;
}

interface RowSet { rows: number[]; joint: boolean[] }

/** Row stations: 12 m pitch (6 m on the 26 degree plunges and around the sluice), coarser at lower quality. */
export function wallRows(density: number): RowSet {
  const k = density >= 0.7 ? 1 : density >= 0.45 ? 1.5 : 2;
  const rows: number[] = [];
  const joint: boolean[] = [];
  let s = S_START;
  let phase = 0;
  while (s < S_END - 0.01) {
    const fast = (s > 1488 && s < 1625) || (s > 1852 && s < 1925) || (s > 1790 && s < 1850);
    rows.push(s);
    if (fast) { joint.push(phase % 2 === 0); phase++; } else { joint.push(true); phase = 0; }
    s += (fast ? 6 : 12) * k;
  }
  rows.push(S_END);
  joint.push(true);
  return { rows, joint };
}

const inGap = (sw: Sw, side: 1 | -1, s: number, pad = 0): boolean => sw.gaps.some((g) => g.side === side && s >= g.s0 - pad && s <= g.s1 + pad);
const skipped = (side: 1 | -1, s: number): boolean => side === NO_FACING.side && s >= NO_FACING.s0 && s <= NO_FACING.s1;

export function buildChute(sw: Sw): void {
  const { ctx, prof } = sw;
  const dens = ctx.q.density;
  const { rows, joint } = wallRows(dens);
  const nR = rows.length;
  const tmp = new THREE.Vector3();
  const rnd = ctx.rng('spillway:chute');
  const lampEvery = dens >= 0.7 ? 4 : 3;

  for (const side of [1, -1] as const) {
    const conc = (x: number, z: number): GeoBuilder => ctx.kit.surface('concrete', x, z);
    const dark = (x: number, z: number): GeoBuilder => ctx.kit.surface('darkConcrete', x, z, false);
    const carbon = (x: number, z: number): GeoBuilder => ctx.kit.surface('carbon', x, z, false);
    const steel = (x: number, z: number): GeoBuilder => ctx.kit.surface('paintedSteel', x, z, false);
    const hazard = (x: number, z: number): GeoBuilder => ctx.kit.surface('hazard', x, z, false);
    // where the penstock shortcut runs through the line of the west wall, the lining stops under its belly (a wall, rail or
    // window standing inside the pipe would be scenery boats drive through)
    const belly = rows.map((s) => (side === 1 ? pipeBelly(sw, s) : Infinity));
    const topAbs = rows.map((s, i) => Math.min(wallTop(sw, s, side), belly[i]!));
    const ok = rows.map((s) => !skipped(side, s));
    // world point at (s, offset beyond the channel edge, absolute y)
    const W = (s: number, off: number, y: number): [number, number, number] => {
      prof.p(s, side * (prof.hw(s) + off), 0, tmp);
      return [tmp.x, y, tmp.z];
    };
    const hAbove = (i: number): number => topAbs[i]! - prof.water(rows[i]!);

    // runs of consecutive usable rows, split at 400 m chunk borders so frustum culling stays effective
    const runs: Array<[number, number]> = [];
    {
      let a = -1;
      for (let i = 0; i < nR; i++) {
        if (ok[i] && a < 0) a = i;
        const last = i === nR - 1 || !ok[i + 1];
        const chunkEdge = i < nR - 1 && Math.floor(prof.z(rows[i + 1]!) / 400) !== Math.floor(prof.z(rows[i]!) / 400);
        if (a >= 0 && (last || chunkEdge)) { if (i > a) runs.push([a, i]); a = last ? -1 : i; }
      }
    }

    // ---- facing grid ---------------------------------------------------------------------------------------------------------------
    const fr = [0, 0.17, 0.34, 0.5, 0.66, 0.82];
    const COLS = fr.length + 4;
    const offAt = (j: number): number => (j < COLS - 2 ? 0.55 : j === COLS - 2 ? 0.1 : 0.0);
    const hOf = (i: number, j: number): number => {
      const H = hAbove(i);
      if (j === 0) return -1.8;
      if (j <= fr.length) return fr[j - 1]! * (H - 2.4);
      if (j === COLS - 3) return H - 2.1;
      if (j === COLS - 2) return H - 1.4;
      return H - 0.05;
    };
    for (const [a, b] of runs) {
      const g = conc(prof.x(rows[a]!), prof.z((rows[a]! + rows[b]!) / 2));
      loft(g, b - a + 1, COLS, (i, j, o) => {
        const s = rows[a + i]!;
        const w = W(s, offAt(j), prof.water(s) + hOf(a + i, j));
        o[0] = w[0]; o[1] = w[1]; o[2] = w[2];
      }, { flip: side < 0 });
    }

    // ---- cap slab (walkway) -----------------------------------------------------------------------------------------------------------
    const capW = new Float32Array(nR);
    const pinched = new Array<boolean>(nR).fill(false);
    for (let i = 0; i < nR; i++) {
      const s = rows[i]!;
      let d = 0.8;
      for (; d < 24; d += 0.5) {
        const w = W(s, d, 0);
        if (ctx.ground.heightAt(w[0], w[2]) >= topAbs[i]! - 0.4) break;
      }
      capW[i] = clamp(d + 1.5, 4, 22);
      // the walkway stops at the penstock's flank: where the pipe swings away west a wide slab sliced through its inside
      // (judged over the heights of this row and its neighbours: the slab slopes up between a clipped row and an open one)
      const near = [topAbs[i - 1] ?? topAbs[i]!, topAbs[i]!, topAbs[i + 1] ?? topAbs[i]!];
      if (side === 1) {
        const room = Math.max(0.6, W(s, 0, 0)[0] - pipeEdge(sw, prof.z(s), Math.min(...near), Math.max(...near)) - 0.3);
        pinched[i] = room < Math.min(7, capW[i]!);
        capW[i] = Math.min(capW[i]!, room);
      }
    }
    for (const [a, b] of runs) {
      const g = conc(prof.x(rows[a]!), prof.z((rows[a]! + rows[b]!) / 2));
      loft(g, b - a + 1, 3, (i, j, o) => {
        const k = a + i;
        const w = W(rows[k]!, j === 0 ? 0.0 : j === 1 ? Math.min(2.6, capW[k]!) : capW[k]!, topAbs[k]!);
        o[0] = w[0]; o[1] = w[1]; o[2] = w[2];
      }, { flip: side < 0 });
    }

    // ---- ribbons: lift lines, wet band, walkway edge stripe --------------------------------------------------------------------------------
    const ribbon = (
      g: GeoBuilder, i0: number, i1: number, lo: (i: number) => number, hi: (i: number) => number, off: number,
    ): void => {
      loft(g, i1 - i0 + 1, 2, (i, j, o) => {
        const k = i0 + i;
        const s = rows[k]!;
        const w = W(s, off, prof.water(s) + (j === 0 ? lo(k) : hi(k)));
        o[0] = w[0]; o[1] = w[1]; o[2] = w[2];
      }, { flip: side < 0 });
    };
    for (const [a, b] of runs) {
      const g = dark(prof.x(rows[a]!), prof.z((rows[a]! + rows[b]!) / 2));
      ribbon(g, a, b, () => -0.9, (k) => 1.4 + 2.6 * fbm3(rows[k]! * 0.04 + side * 9, 3.1, 0.7, 3), 0.5);
      for (const f of [0.34, 0.66]) {
        ribbon(g, a, b, (k) => f * (hAbove(k) - 2.4) - 0.04, (k) => f * (hAbove(k) - 2.4) + 0.07, 0.49);
      }
      // hazard stripe along the walkway kerb (flat on the cap)
      const hz = hazard(prof.x(rows[a]!), prof.z((rows[a]! + rows[b]!) / 2));
      loft(hz, b - a + 1, 2, (i, j, o) => {
        const k = a + i;
        const w = W(rows[k]!, j === 0 ? 0.12 : 0.5, topAbs[k]! + 0.03);
        o[0] = w[0]; o[1] = w[1]; o[2] = w[2];
      }, { flip: side < 0 });
    }

    // ---- per-bay details ------------------------------------------------------------------------------------------------------------------
    for (let i = 0; i < nR; i++) {
      const s = rows[i]!;
      if (!ok[i]) continue;
      const isJoint = joint[i]!;
      const w0 = W(s, 0, 0);
      const x = w0[0];
      const z = w0[2];
      const water = prof.water(s);
      const H = hAbove(i);
      const top = topAbs[i]!;
      const piped = belly[i]! < Infinity;
      const open = inGap(sw, side, s, 6) || piped || (belly[i + 1] ?? Infinity) < Infinity;
      const noRoom = pinched[i]! || (pinched[i + 1] ?? false); // the walkway is pinched against the penstock here
      const outX = prof.rxAt(s) * side;
      if (isJoint && (!open || piped) && !inGap(sw, side, s, 6) && s > S_START + 1 && s < S_END - 1) {
        // pilaster: a slender buttress on the joint (its front stays outside the channel edge), stepped at foot and head
        conc(x, z).boxAt(x + outX * 0.34, water + (H - 3.9) / 2, z, 0.42, H - 0.3, 1.7);
        dark(x, z).boxAt(x + outX * 0.31, water + 0.2, z, 0.46, 3.4, 2.1);
        if (dens >= 0.7) conc(x, z).boxAt(x + outX * 0.3, water + H - 2.3, z, 0.5, 0.4, 2.3);
        bayDressing(sw, W, side, i, s, H, rnd, dens);
      }
      if (isJoint && !open && !noRoom && s > S_START + 1 && s < S_END - 1) {
        // slab joint across the walkway and a grated drain in it
        const a = W(s, 0.2, top + 0.02);
        const b = W(s, 3.0, top + 0.02);
        loft(dark(x, z), 2, 2, (ii, j, o) => {
          const p = j === 0 ? a : b;
          o[0] = p[0]; o[1] = p[1]; o[2] = p[2] + (ii === 0 ? -0.12 : 0.12);
        }, { flip: side < 0 });
        const g1 = W(s, 1.2, top + 0.03);
        loft(carbon(x, z), 2, 2, (ii, j, o) => {
          o[0] = g1[0] + (j === 0 ? -0.5 : 0.5) * prof.rxAt(s) * side; o[1] = g1[1]; o[2] = g1[2] + (ii === 0 ? 1.0 : 2.4);
        }, { flip: side < 0 });
      }
      // handrail posts, lamp posts and crenellated cap teeth
      if (!open && !noRoom && s < S_END - 1) {
        const px = x + outX * 0.45;
        const k1 = Math.min(nR - 1, i + 1);
        const nxt = rows[k1]!;
        const wn = W(nxt, 0, 0);
        const pxn = wn[0] + prof.rxAt(nxt) * side * 0.45;
        if (ok[k1] && nxt - s > 0.1) {
          const st = steel(x, z);
          if (dens >= 0.7 || i % 2 === 0) post(st, px, top, z, top + 1.15, 0.1);
          strut(st, px, top + 1.15, z, pxn, topAbs[k1]! + 1.15, wn[2], 0.09);
          if (dens >= 0.7) strut(st, px, top + 0.62, z, pxn, topAbs[k1]! + 0.62, wn[2], 0.05);
        }
        // lamp posts on alternating sides
        if (i % lampEvery === (side > 0 ? 1 : (lampEvery > 3 ? 3 : 2)) && s > S_START + 20 && s < 2260) {
          const lx = x + outX * 2.0;
          steel(x, z).cylAt(lx, top, z, 0.16, 0.12, 6.2, 6, 'none');
          steel(x, z).boxAt(lx - outX * 0.6, top + 6.3, z, 1.5, 0.12, 0.2);
          ctx.kit.emissive(EMI.flood[0], EMI.flood[1], lx, z).boxAt(lx - outX * 1.2, top + 6.15, z, 0.7, 0.14, 0.5);
        }
        // staggered cap teeth: decor-only energy-dissipater blocks on the wall top
        if (isJoint && s > 1440 && s < 2200 && ((i + (side > 0 ? 1 : 0)) % 3 === 0) && rnd() < clamp(dens, 0.4, 1)) {
          const bw = 2.6 + rnd() * 1.4;
          conc(x, z).boxAt(x + outX * (3.6 + rnd() * 0.8), top + 1.0, z + 3, bw, 2.0 + rnd() * 0.8, 3.4 + rnd() * 1.2);
        }
      }
    }
  }
}

/** East edge (largest x) of the penstock shell near z, if something spanning heights lo..hi would enter it; else -Infinity. */
function pipeEdge(sw: Sw, z: number, lo: number, hi: number): number {
  const f = sw.ctx.frame(1, 0, 0, 0);
  let edge = -Infinity;
  for (let ps = 240; ps <= 440; ps += 3) {
    sw.ctx.frame(1, ps, 0, 0, f);
    if (Math.abs(f.z - z) <= 9 && hi > f.y - 3.6 && lo < f.y + 14) edge = Math.max(edge, f.x + f.halfWidth + 1.1);
  }
  return edge;
}

/** Highest the west lining may stand at s where the penstock crosses its line, else Infinity. */
function pipeBelly(sw: Sw, s: number): number {
  const wallX = sw.prof.x(s) - (sw.prof.hw(s) + 0.5);
  const z = sw.prof.z(s);
  const f = sw.ctx.frame(1, 0, 0, 0);
  let low = Infinity;
  for (let ps = 240; ps <= 390; ps += 3) {
    sw.ctx.frame(1, ps, 0, 0, f);
    if (Math.abs(f.z - z) > 13) continue;
    if (f.x - f.halfWidth - 1.4 < wallX && f.x + f.halfWidth + 1.4 > wallX) low = Math.min(low, f.y - 3.8);
  }
  return low;
}

type WallPoint = (s: number, off: number, y: number) => [number, number, number];

/** A flat plate on the lining between two (s, y) edges: `lo` and `hi` are [sFrom, sTo, absolute y]. Two triangles. */
function plate(
  sw: Sw, W: WallPoint, g: GeoBuilder, side: 1 | -1, off: number, lo: readonly [number, number, number], hi: readonly [number, number, number],
): void {
  loft(g, 2, 2, (i, j, o) => {
    const e = j === 0 ? lo : hi;
    const w = W(i === 0 ? e[0] : e[1], off, sw.prof.water(i === 0 ? e[0] : e[1]) + e[2]);
    o[0] = w[0]; o[1] = w[1]; o[2] = w[2];
  }, { flip: side < 0 });
}

/**
 * What happens in one bay of the lining, joint to joint: the waterline guide lights that mark the route edge, repair panels,
 * drain pipes that bleed rust (some still running), lit inspection-gallery windows, painted depth gauges and tapered rain
 * stains. Everything is within 0.5 m of the lining, outside the channel edge.
 */
function bayDressing(sw: Sw, W: WallPoint, side: 1 | -1, i: number, s: number, H: number, rnd: () => number, dens: number): void {
  const { ctx, prof } = sw;
  const full = dens >= 0.7;
  const mid = s + 6;
  const at = (ss: number, off: number, h: number): [number, number, number] => W(ss, off, prof.water(ss) + h);
  const c = at(mid, 0.5, 0);
  const x = c[0];
  const z = c[2];
  const outX = prof.rxAt(mid) * side;
  const kind = (i * 7 + (side > 0 ? 3 : 0)) % 6;
  const surf = (k: 'concrete' | 'darkConcrete' | 'carbon' | 'rustSteel' | 'paintedSteel' | 'hazard'): GeoBuilder => ctx.kit.surface(k, x, z, k === 'concrete' || k === 'rustSteel');

  // route edge: a run of sodium marker lamps just over the waterline, two to a bay, proud of the lining and its wet lip
  for (const ds of [1.6, 7.6]) {
    const lamp = ctx.kit.emissive(EMI.amber[0], EMI.amber[1], x, z);
    plate(sw, W, lamp, side, 0.03, [s + ds, s + ds + 2.4, 3.1], [s + ds, s + ds + 2.4, 3.5]);
    // its hood, from the lamp face back to the lining
    loft(surf('rustSteel'), 2, 2, (k, j, o) => {
      const ss = s + ds - 0.15 + k * 2.7;
      const w = W(ss, j === 0 ? 0.0 : 0.56, prof.water(ss) + 3.55);
      o[0] = w[0]; o[1] = w[1]; o[2] = w[2];
    }, { flip: side > 0 });
  }

  // bolted steel repair plates and poured concrete patches break up the lining
  if (kind === 1 && H > 13) {
    const y0 = H * (0.34 + rnd() * 0.1);
    const ds = 2 + rnd() * 3;
    plate(sw, W, surf('paintedSteel'), side, 0.5, [s + ds, s + ds + 5.2, y0], [s + ds, s + ds + 5.2, y0 + 4.2]);
    plate(sw, W, surf('hazard'), side, 0.47, [s + ds, s + ds + 5.2, y0 + 4.2], [s + ds, s + ds + 5.2, y0 + 4.65]);
    const l = at(s + ds + 2.6, 0.3, y0 + 5.1);
    ctx.kit.emissive(EMI.amber[0], EMI.amber[1], x, z).boxAt(l[0], l[1], l[2], 0.35, 0.3, 0.7);
  }
  if (kind === 4) {
    const y0 = H * 0.52;
    plate(sw, W, surf('concrete'), side, 0.49, [s + 1.4, s + 10.4, y0], [s + 1.4, s + 10.4, Math.min(H - 3, y0 + H * 0.24)]);
  }

  // drain pipe with a flange and the rust it has bled down the wall; every other one still runs
  if (kind === 0 || kind === 3 || (full && kind === 5)) {
    const h = 4.6 + rnd() * Math.max(1, H * 0.22);
    const ds = 3.5 + rnd() * 5;
    const mouth = at(s + ds, 0.28, h);
    const pipe = surf('rustSteel');
    if (dens >= 0.45) {
      pipe.cyl(xf(mouth[0] + outX * 0.12, mouth[1], mouth[2], 1, 1, 1, 0, 0, Math.PI / 2), 0.55, 0.55, 0.6, 8, 'both');
      surf('carbon').cyl(xf(mouth[0] - outX * 0.2, mouth[1], mouth[2], 1, 1, 1, 0, 0, Math.PI / 2), 0.36, 0.36, 0.08, 8, 'both');
    } else {
      // low: a square outlet reads the same at race speed for a third of the triangles
      pipe.boxAt(mouth[0] + outX * 0.12, mouth[1], mouth[2], 0.6, 1.0, 1.0);
      surf('carbon').boxAt(mouth[0] - outX * 0.2, mouth[1], mouth[2], 0.08, 0.66, 0.66);
    }
    plate(sw, W, pipe, side, 0.515, [s + ds - 0.12, s + ds + 0.3, 0.6], [s + ds - 0.75, s + ds + 0.75, h - 0.4]);
    if (kind === 3) {
      const rows = spillRows(mouth[0] - outX * 0.22, mouth[1] - 0.15, mouth[2], -outX, 0, h - 0.2, 0.35 / Math.sqrt((2 * h) / 9.81), 0.34, full ? 8 : 5);
      sw.water.fall(rows, 0, 1, [-outX, 0.2, 0], 0.5, 0.5, 0);
      sw.patches.patch(mouth[0] - outX * 1.1, prof.water(s + ds) + 0.18, mouth[2], -outX, 0, 2.2, s * 0.17);
    }
  }

  // inspection gallery: a run of small lit windows under a steel hood
  if (kind === 2 && H > 14) {
    const h = H * 0.62;
    plate(sw, W, surf('carbon'), side, 0.5, [s + 1.8, s + 10.2, h - 0.35], [s + 1.8, s + 10.2, h + 1.75]);
    const n = full ? 4 : 3;
    for (let k = 0; k < n; k++) {
      const a = s + 2.2 + (k / n) * 7.8;
      const lit = rnd() < 0.72;
      plate(sw, W, lit ? ctx.kit.emissive('#ffc46a', 1.7, x, z) : surf('paintedSteel'), side, 0.47, [a, a + 7.8 / n - 0.55, h], [a, a + 7.8 / n - 0.55, h + 1.35]);
    }
    const hood = at(mid, 0.3, h + 2.0);
    surf('paintedSteel').boxAt(hood[0], hood[1], hood[2], 0.55, 0.22, 9.0);
    const sill = at(mid, 0.34, h - 0.55);
    surf('concrete').boxAt(sill[0], sill[1], sill[2], 0.45, 0.3, 9.0);
  }

  // painted depth gauge: a white-on-black staff with metre ticks, and a floodlamp over it
  if (kind === 5 && s % 2 < 1.01) {
    plate(sw, W, surf('carbon'), side, 0.5, [s + 4.6, s + 7.0, 0.4], [s + 4.6, s + 7.0, 9.4]);
    for (let k = 0; k < 8; k++) {
      const long = k % 2 === 0;
      plate(sw, W, surf('hazard'), side, 0.48, [s + 4.85, s + (long ? 6.75 : 5.8), 1.4 + k], [s + 4.85, s + (long ? 6.75 : 5.8), 1.72 + k]);
    }
    const l = at(s + 5.8, 0.25, 10.1);
    ctx.kit.emissive(EMI.flood[0], EMI.flood[1], x, z).boxAt(l[0], l[1], l[2], 0.4, 0.28, 1.5);
  }

  // tie-back anchors under the cornice, each a bolted square head with the thin rust it has wept (never two bays alike);
  // the head matters: a bare tapered tongue read as a dark spike hanging on the wall
  if (kind !== 2 && rnd() < (full ? 0.75 : 0.4)) {
    const ds = 1.5 + rnd() * 9;
    const w = 0.18 + rnd() * 0.22;
    const len = 3.5 + rnd() * Math.max(2, H * 0.34);
    plate(sw, W, surf('rustSteel'), side, 0.535, [s + ds - w * 0.15, s + ds + w * 0.2, H - 2.5 - len], [s + ds - w / 2, s + ds + w / 2, H - 2.5]);
    plate(sw, W, surf('paintedSteel'), side, 0.5, [s + ds - 0.55, s + ds + 0.55, H - 2.6], [s + ds - 0.55, s + ds + 0.55, H - 1.5]);
  }
}
