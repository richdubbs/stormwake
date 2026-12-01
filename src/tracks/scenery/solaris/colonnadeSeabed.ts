/**
 * The drowned temple on the channel floor. Everything here sits INSIDE the racing channels, so every object is capped to
 * stay at least 1.6 m under the local water surface (the cap is measured from the real terrain height under it): mosaic
 * carpets and flagstone patches, column bases and stumps, toppled shafts, fallen capitals, entablature blocks, amphorae
 * and bronze braziers whose coals still glow under the keel (emissive + a pooled warm light; flames only exist above
 * water). Floors and ruins alike are drawn with the terrain materials at their local water height (`Out.terr` /
 * `Out.submerged`), so the caustics play over all of them.
 */
import type { MaterialKind } from '../../../core/contracts';
import { drum, entablature, fallenCapital, lyingShaft, stumpColumn } from './colonnadeColumns';
import {
  LF, SUBMERGE, type Shared, TAU, groundAt, newHit, rr,
} from './colonnadeKit';
import { addLight, amphora, bowl, brazier, rubble } from './colonnadeProps';
import { tilePanel } from './colonnadeTiles';

const hit = newHit();

export interface Spot { x: number; z: number; y: number; water: number; cap: number; yaw: number }

/** Seabed spot at track coordinates (branch, s, u); `cap` = free height under the water minus the 1.6 m rule. */
export function spotAt(sh: Shared, branch: number, s: number, u: number): Spot | null {
  const { ctx, field } = sh;
  const f = ctx.frame(branch, s, u, 0);
  field.hit(f.x, f.z, hit);
  if (hit.clearance > -0.8) return null;
  const y = groundAt(ctx, f.x, f.z, hit.water - 4);
  return { x: f.x, z: f.z, y, water: hit.water, cap: hit.water - y - SUBMERGE, yaw: f.yaw };
}

/** Tile rules: inside a channel only, and the tile top (ground + lift) stays 1.6 m under the water. */
function noTile(sh: Shared, x: number, z: number): boolean {
  sh.field.hit(x, z, hit);
  return hit.clearance > -1.5;
}

function tileLimit(sh: Shared, x: number, z: number): number {
  sh.field.hit(x, z, hit);
  return hit.water - SUBMERGE;
}

function groundFn(sh: Shared, lift: number): (x: number, z: number) => number {
  return (x, z) => groundAt(sh.ctx, x, z, -4) + lift;
}

export function buildSeabed(sh: Shared): void {
  const { ctx, out } = sh;
  const rnd = ctx.rng('colonnade:seabed');
  const detail = sh.detail;
  const mats: Array<readonly [MaterialKind, MaterialKind, MaterialKind]> = [
    ['mosaic', 'marble', 'terracotta'], ['marble', 'mosaic', 'limestone'], ['mosaic', 'terracotta', 'marble'],
  ];

  // ── mosaic carpets and flagstone patches on the main channel floor
  const carpets: Array<{ s: number; u: number; pattern: 'meander' | 'medallion' | 'checker'; w: number; l: number; mats: number }> = [
    { s: 522, u: -5, pattern: 'meander', w: 13, l: 24, mats: 0 },
    { s: 640, u: 7, pattern: 'medallion', w: 17, l: 17, mats: 1 },
    { s: 738, u: -7, pattern: 'meander', w: 11, l: 21, mats: 2 },
  ];
  for (const c of carpets) {
    const sp = spotAt(sh, 0, c.s, c.u);
    if (!sp) continue;
    const g = groundFn(sh, 0.2);
    tilePanel(out, {
      x: sp.x, z: sp.z, yaw: sp.yaw, w: c.w, l: c.l, tile: 1.7, pattern: c.pattern, mats: mats[c.mats]!, y: g, water: sp.water,
      skip: (x, z) => noTile(sh, x, z), limit: (x, z) => tileLimit(sh, x, z),
    });
  }
  for (const [s, u, seed] of [[500, 12, 1], [612, -10, 3], [668, -12, 4], [758, 10, 6]] as const) {
    const sp = spotAt(sh, 0, s, u);
    if (!sp) continue;
    tilePanel(out, {
      x: sp.x, z: sp.z, yaw: sp.yaw + rr(rnd, -0.2, 0.2), w: 9, l: 12, tile: 2.3, pattern: 'flags', mats: ['marble', 'limestone', 'mosaic'],
      y: groundFn(sh, 0.18), water: sp.water, seed, skip: (x, z) => noTile(sh, x, z), limit: (x, z) => tileLimit(sh, x, z),
    });
  }

  // ── the drowned colonnade: bases and stumps, toppled shafts, drums and fallen capitals on both flanks
  let idx = 0;
  for (let s = 484; s <= 778; s += 20) {
    for (const side of [(Math.round(s / 20) % 2 === 0 ? -1 : 1)] as const) {
      idx++;
      const sp = spotAt(sh, 0, s + (rnd() - 0.5) * 2, side * (15 + (rnd() - 0.5) * 4));
      if (!sp || sp.cap < 1.4) continue;
      const F = new LF(sp.x, sp.y, sp.z, rnd() * TAU);
      const k = rnd();
      out.submerged(sp.water, () => {
        if (k < 0.45) {
          const h = Math.min(rr(rnd, 1.4, 2.6), sp.cap - 0.1);
          stumpColumn(out, F, { R: 1.25, H: 12, seed: 70 + idx }, Math.max(1.2, h), detail);
        } else if (k < 0.7 && sp.cap >= 2.5) {
          const F2 = new LF(sp.x, sp.y, sp.z, sp.yaw + rr(rnd, -0.5, 0.5));
          const len = rr(rnd, 3.5, 6);
          lyingShaft(out, F2, 1.05, 0, 0.95, 0, len, 90 + idx, detail, { taperFrom: 0.3, taperTo: 0.9 });
          if (rnd() < 0.7) lyingShaft(out, F2, 1.0, 0.2, 0.9, len + 0.5, len + 2.8, 91 + idx, detail, { ragged: true, taperFrom: 0.9, taperTo: 1 });
        } else if (k < 0.82 && sp.cap >= 2.5) {
          // lying on its side the abacus corners reach 1.4 x the half size above the axis
          fallenCapital(out, new LF(sp.x, sp.y + 0.7, sp.z, rnd() * TAU, Math.PI / 2, rnd() * 0.6), 0.78, detail);
        } else if (sp.cap >= 2.3) {
          drum(out, new LF(sp.x, sp.y - 0.15, sp.z, rnd() * TAU, (rnd() - 0.5) * 0.4, rnd() < 0.5 ? Math.PI / 2 : 0), 1.1, rr(rnd, 1.0, 1.6), 100 + idx, detail, 'limestone');
        }
      });
      if (rnd() < 0.3) {
        const rs = spotAt(sh, 0, s + rr(rnd, -3, 3), side * 15 + rr(rnd, -3, 3));
        if (rs && rs.cap >= 1.3) out.submerged(rs.water, () => rubble(out, new LF(rs.x, rs.y, rs.z, rnd() * TAU), rnd, 1.4, Math.round(4 * sh.density) + 2, 'limestone'));
      }
    }
  }
  // entablature blocks and lying column shafts mid channel
  for (const [s, u] of [[508, 2], [606, 4], [700, 3]] as const) {
    const sp = spotAt(sh, 0, s, u);
    if (!sp || sp.cap < 2) continue;
    out.submerged(sp.water, () => entablature(out, new LF(sp.x, sp.y, sp.z, sp.yaw + rr(rnd, -0.6, 0.6)), rr(rnd, 4, 6), Math.min(0.5, (sp.cap - 0.1) / 4), detail));
  }

  // ── amphora clusters and bowls
  const nCl = Math.round(4 * Math.max(0.5, sh.density));
  for (let i = 0; i < nCl; i++) {
    const sp = spotAt(sh, 0, rr(rnd, 480, 780), rr(rnd, -24, 24));
    if (!sp || sp.cap < 1.3) continue;
    const F = new LF(sp.x, sp.y, sp.z, rnd() * TAU);
    const n = 3;
    out.submerged(sp.water, () => {
      for (let a = 0; a < n; a++) {
        const lie = a % 2 === 0;
        amphora(out, F.child(rr(rnd, -1, 1) + a * 0.5, lie ? 0.25 : 0, rr(rnd, -1, 1), rnd() * TAU, lie ? Math.PI / 2 : (rnd() - 0.5) * 0.3, 0), detail);
      }
      if (i % 4 === 0) bowl(out, F.child(1.5, 0, 1.2, rnd() * 3, 0.4, 0), detail);
    });
  }

  // ── bronze braziers whose coals still glow under the keel (emissive coals + pooled warm lights)
  const spots: Array<[number, number, number]> = [[498, -9, 0], [560, 8, 1], [622, -18, 2], [676, 14, 3], [740, -10, 4]];
  for (const [s, u, i] of spots) {
    const sp = spotAt(sh, 0, s, u);
    if (!sp || sp.cap < 1.45) continue;
    const F = new LF(sp.x, sp.y - 0.05, sp.z, rnd() * TAU, 0, (rnd() - 0.5) * 0.12);
    out.submerged(sp.water, () => brazier(out, F, { scale: Math.min(1.0, sp.cap / 1.35), glow: 7.5 }, detail));
    if (i % 2 === 0) addLight(sh, sp.x, sp.y + 1.2, sp.z, '#ff9440', 340, 20, i * 1.3);
  }
}
