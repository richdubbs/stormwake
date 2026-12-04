/**
 * The dark rock of the cathedral: basalt buttresses breaking out of the glacier walls from under the water, each a main mass
 * with a shoulder to either side. They are the cliff's only rock (the ice material paints none), so where stone meets ice there
 * is a hard broken edge, snow lies on their beds, and they stand proud of the face. Each is laid over the face itself, bedded in
 * it all round its edge, so it is one mass of the cliff and never loose blocks hung on it. Never over the racing water.
 */
import * as THREE from 'three/webgpu';
import type { BuildContext } from '../kit/types';
import { mainFrame, shared } from './kit';
import { wallPoint } from './props';
import { horn } from './secrets/headland';
import { sharedOf, type Clearance } from './secrets/kit';
import { facets } from './shapes';

/** Main distance, side, summit over the water (m), half length along the wall, half depth into it. */
export const OUTCROPS: ReadonlyArray<readonly [s: number, side: 1 | -1, high: number, along: number, deep: number]> = [
  [566, 1, 14, 7, 3.4], [652, -1, 18, 8.5, 3.8], [746, 1, 10, 6, 3], [872, -1, 15, 8, 3.6], [906, 1, 22, 9, 4],
  [1044, 1, 12, 7, 3.2], [1136, -1, 21, 10, 4.2], [1196, 1, 9, 5.5, 2.8], [1238, -1, 16, 7.5, 3.6], [1348, -1, 12, 7, 3.2],
  [1452, -1, 19, 8, 3.8], [1668, 1, 14, 8, 3.6], [1744, -1, 10, 6.5, 3], [1862, 1, 17, 8.5, 3.8],
];

/** How far an outcrop stays outside the channel's edge at the least (m). */
export const OUTCROP_CLEAR_M = 0.12;

/** How far beyond its half length along the wall an outcrop's shoulders reach, as a multiple of it. */
const SPREAD = 1.4;
const FOOT = -4;

type P = [number, number, number];

export function buildOutcrops(ctx: BuildContext, skipped: (s: number, side: 1 | -1, margin: number) => boolean): number {
  const clear = sharedOf(ctx).clear;
  const mats = shared(ctx);
  const rnd = ctx.rng('fjord:outcrops');
  const coarse = ctx.q.quality === 'low';
  const cols = coarse ? 8 : 12;
  let built = 0;
  for (const [s, side, high, along, deep] of OUTCROPS) {
    // (the draws are made whether the outcrop stands or not, so one skipped does not move the others)
    const draw = Array.from({ length: 700 }, rnd);
    let n = 0;
    const next = (): number => draw[n++ % draw.length]!;
    if (skipped(s, side, along + 4) || skipped(s - along, side, 3) || skipped(s + along, side, 3)) continue;
    const f = mainFrame(ctx, s, 0, 0);
    const L = along * SPREAD;
    if ([-0.7, 0, 0.7].some((t) => {
      const at = s + t * along;
      const face = wallPoint(ctx, at, side, high * 0.4);
      if (!face) return true;
      const q = mainFrame(ctx, at, side * (mainFrame(ctx, at, 0, 0).halfWidth + Math.max(0.6 + deep, face.d - deep * 0.4)), 0);
      return clear.blockedColumn(q.x, q.z, f.cy + FOOT, f.cy + high, deep + 0.6, 0, at);
    })) continue;

    // the outline: a main summit off the middle and a lower shoulder either side, each its own height
    const summit = 0.42 + next() * 0.16;
    const left = 0.34 + next() * 0.3;
    const right = 0.34 + next() * 0.3;
    const lump = (u: number, at: number, half: number): number => Math.pow(Math.max(0, 1 - ((u - at) / half) ** 2), 0.62);
    const topAt = (u: number): number => high * Math.max(lump(u, summit, 0.3), left * lump(u, 0.2, 0.2), right * lump(u, 0.8, 0.2));
    // the beds: each stands out its own distance, with a short sharp step between one and the next
    const beds = high > 15 ? 6 : 4;
    const levels: Array<{ h: number; out: number }> = [];
    const cuts = Array.from({ length: beds + 1 }, (_, k) => k / beds + (k > 0 && k < beds ? (next() - 0.5) * 0.6 / beds : 0));
    const span = high * 1.04 - FOOT;
    for (let k = 0; k < beds; k++) {
      const stands = 0.62 + next() * 0.62 - (k / beds) * 0.18;
      const lo = FOOT + span * cuts[k]!;
      const hi = FOOT + span * cuts[k + 1]!;
      // (a bed leans out over the one below it; only the narrow ledge between two takes the snow)
      levels.push({ h: lo, out: stands * 0.88 }, { h: hi - Math.min(0.45, (hi - lo) * 0.2), out: stands * 1.1 });
    }
    const rows = levels.length;
    const tilt = (next() - 0.5) * 0.22;
    const columns = Array.from({ length: cols }, (_, c) => {
      const u = c / (cols - 1);
      // (each rib stops at its own height: under one even outline the mass stood as a box)
      return { u: u + (c > 0 && c < cols - 1 ? (next() - 0.5) * 0.7 / (cols - 1) : 0), rib: 0.6 + next() * 0.75, reach: 0.74 + next() * 0.4 };
    });
    const pts: P[] = [];
    let missing = false;
    for (let r = 0; r < rows && !missing; r++) {
      for (let c = 0; c < cols; c++) {
        const { u, rib, reach } = columns[c]!;
        const level = levels[r]!;
        const top = topAt(u) * reach;
        const h = level.h + (u - 0.5) * L * 2 * tilt + (next() - 0.5) * high * 0.05;
        const at = s + (u - 0.5) * 2 * L + (next() - 0.5) * 0.5;
        const edge = mainFrame(ctx, at, side * mainFrame(ctx, at, 0, 0).halfWidth, 0).y - mainFrame(ctx, at, 0, 0).cy;
        const w = wallPoint(ctx, at, side, Math.max(edge + 0.35, h));
        if (!w) { missing = true; break; }
        // full where the mass is well under its outline there, drawn back into the face toward it and at the two ends
        const body = top > 0 ? Math.pow(Math.min(1, Math.max(0, (top - h) / (high * 0.17))), 0.45) : 0;
        const ends = c === 0 || c === cols - 1 ? 0 : Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, u))), 0.6);
        const stand = deep * (0.5 + 0.55 * lump(u, summit, 0.4)) * level.out * rib * (0.82 + next() * 0.4);
        // (the face found lies up to three quarters of a metre inside the ice's own: what stands at all stands past that)
        const full = body * ends;
        const proud = Math.min(-0.9 + (Math.max(stand, 0.8) + 0.9) * full, w.d - OUTCROP_CLEAR_M);
        pts.push([w.x + w.nx * proud, mainFrame(ctx, at, 0, 0).cy + h, w.z + w.nz * proud]);
      }
    }
    if (missing) continue;
    const at = (r: number, c: number): P => pts[r * cols + c]!;
    // one winding for the whole sheet, turned to look out of the wall
    const mid = wallPoint(ctx, s, side, high * 0.4);
    if (!mid) continue;
    const mr = rows >> 1; const mc = cols >> 1;
    const a = at(mr, mc - 1); const b = at(mr, mc + 1); const d = at(mr - 2, mc); const e = at(mr + 1, mc);
    const ux = b[0] - a[0]; const uy = b[1] - a[1]; const uz = b[2] - a[2];
    const vx = e[0] - d[0]; const vy = e[1] - d[1]; const vz = e[2] - d[2];
    const outward = (uy * vz - uz * vy) * mid.nx + (ux * vy - uy * vx) * mid.nz >= 0;
    const tris: number[] = [];
    const tri = (p: P, q: P, t: P): void => { tris.push(...p, ...(outward ? q : t), ...(outward ? t : q)); };
    for (let r = 0; r + 1 < rows; r++) {
      for (let c = 0; c + 1 < cols; c++) {
        // (the diagonal turns about from cell to cell, so the facets do not all lean one way)
        if ((r + c) % 2 === 0) { tri(at(r, c), at(r, c + 1), at(r + 1, c + 1)); tri(at(r, c), at(r + 1, c + 1), at(r + 1, c)); }
        else { tri(at(r, c), at(r, c + 1), at(r + 1, c)); tri(at(r, c + 1), at(r + 1, c + 1), at(r + 1, c)); }
      }
    }
    const place = mainFrame(ctx, s, side * f.halfWidth, 0);
    const g = ctx.kit.customTerrain(mats.outcrop, place.x, place.z);
    g.waterY = f.cy;
    facets(g, new THREE.Matrix4(), tris);
    if (!coarse) roots(ctx, clear, s, side, high, along);
    built++;
  }
  return built;
}

/** Where the ice closes over a mass of rock: a pinnacle's place along it (in half lengths) and its height (of the summit's). */
const ROOTS: ReadonlyArray<readonly [along: number, high: number]> = [[-1.08, 0.92], [-0.72, 0.4], [0.8, 0.34], [1.12, 0.66]];

/**
 * The glacier closes over the ends of an outcrop in pinnacles standing up from under the water against the face: the rock comes
 * out of the cliff between them, where its own edge alone showed it as a block stuck on.
 */
function roots(ctx: BuildContext, clear: Clearance, s: number, side: 1 | -1, high: number, along: number): void {
  const rnd = ctx.rng(`fjord:outcrops:roots:${s}`);
  const cy = mainFrame(ctx, s, 0, 0).cy;
  for (const [t, tall] of ROOTS) {
    const at = s + t * along + (rnd() - 0.5) * 1.6;
    const top = high * tall * (0.82 + rnd() * 0.4);
    const r = 0.9 + tall * 1.1 + rnd() * 0.5;
    const w = wallPoint(ctx, at, side, Math.max(1.5, top * 0.4));
    if (!w) continue;
    // always outside the channel's edge; never sunk so far back into the cliff that nothing of it shows
    const proud = Math.min(0.9, w.d - r * 1.12 - 0.15);
    if (proud < -r * 0.7) continue;
    const x = w.x + w.nx * proud;
    const z = w.z + w.nz * proud;
    if (clear.blockedColumn(x, z, cy, cy + top, r * 1.2, 0, at)) continue;
    const g = ctx.kit.terrain('yachtWhite', x, z);
    g.waterY = cy;
    horn(g, x, z, cy - 2.5, cy + top, r, (at * 29) | 0, -w.nx * top * 0.09 + (rnd() - 0.5), -w.nz * top * 0.09 + (rnd() - 0.5), 8, 8);
  }
}
