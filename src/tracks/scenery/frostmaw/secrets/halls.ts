/**
 * The air of the hidden halls: each hall's cross-section and the stretch of its route it covers, as pure data and functions of the
 * layout. The hall modules sweep their shells from it, and the terrain style reads it before any wall is built, so that no wall of
 * the open country passes through a hall (on the inner side of a bend the far land of a route folds back over itself, and stood
 * inside the halls as flat sheets and beams).
 */
import { createTrackSample } from '../../../../core/types';
import type { TrackLayout } from '../../../../core/types';
import { buildFrostmawMain } from '../../../layouts/frostmaw/main';
import { FROST_ROUTE_BRANCH, frostRouteMarks } from '../../../layouts/frostmaw/routes';
import type { TrackSpline } from '../../../TrackSpline';

export const VEIL_PROFILE = { crownH: 30, spring: 0.5, squareness: 2.6, closure: 1, gap: 1.3 } as const;
export const VAULT_PROFILE = { crownH: 36, spring: 0.55, squareness: 2.6, closure: 1, gap: 1.4 } as const;
export const CREVASSE_PROFILE = { crownH: 34, spring: 0.5, squareness: 3, closure: 0.8, gap: 1.2 } as const;

export type Span = readonly [s0: number, s1: number];

/** The Meltwater Veil's hall: from just past its fall to where both walls still stand. */
export const veilSpan = (fallS: number, length: number): Span => [Math.max(0, fallS + 3), length - 138];
/**
 * The Ice-Bridge Vault's hall: from its mouth to where the loop's water begins to run into the route's side. Carried on beyond
 * that, the loop's clear water takes the whole near wall away and the far wall and roof stand over the bay as a bare lit hood.
 */
export const vaultSpan = (mouthS: number, length: number): Span => [Math.max(0, mouthS - 4), length - 164];
/** The Blue Crevasse: from its mouth to short of the way out. */
export const crevasseSpan = (mouthS: number, length: number): Span => [Math.max(0, mouthS - 6), length - 60];

export interface Hall {
  key: 'veil' | 'vault' | 'crevasse';
  branch: number;
  span: Span;
  profile: { readonly crownH: number; readonly spring: number; readonly squareness: number; readonly gap: number };
}

export function frostHalls(layout: TrackLayout, spline: TrackSpline): Hall[] {
  const marks = frostRouteMarks(buildFrostmawMain());
  const mouth = (key: 'vault' | 'crevasse'): number => marks.find((m) => m.key === key)?.mouthS ?? 0;
  const out: Hall[] = [];
  const add = (key: Hall['key'], span: (branch: number) => Span, profile: Hall['profile']): void => {
    const branch = FROST_ROUTE_BRANCH[key];
    if (branch < spline.branchCount) out.push({ key, branch, span: span(branch), profile });
  };
  add('veil', (b) => veilSpan(layout.curtains.find((c) => c.branch === b)?.s ?? spline.length(b) * 0.1, spline.length(b)), VEIL_PROFILE);
  add('vault', (b) => vaultSpan(mouth('vault'), spline.length(b)), VAULT_PROFILE);
  add('crevasse', (b) => crevasseSpan(mouth('crevasse'), spline.length(b)), CREVASSE_PROFILE);
  return out;
}

/** Least height over the water at which a point counts as in a hall's air: below it the banks and the wall's foot belong there. */
const FOOT = 1.6;
/** How far beyond the ice's own cross-section the air is kept clear, m: the shell's faces are broken in and out about it. */
const BROKEN = 1.2;

/** True for a point inside the air of any hall, the broken depth of the ice that bounds it included. */
export function hallAir(layout: TrackLayout, spline: TrackSpline): (x: number, y: number, z: number) => boolean {
  const q = createTrackSample();
  const rooms = frostHalls(layout, spline).map((hall) => {
    const rows: Array<{ x: number; y: number; z: number; rx: number; rz: number; tx: number; tz: number; hw: number; bank: number }> = [];
    const [s0, s1] = hall.span;
    for (let s = s0; s <= s1; s += 2) {
      spline.sampleAt(hall.branch, s, 0, q);
      const flat = Math.hypot(q.tx, q.tz) || 1;
      rows.push({ x: q.cx, y: q.cy, z: q.cz, rx: q.rx, rz: q.rz, tx: q.tx / flat, tz: q.tz / flat, hw: q.halfWidth, bank: q.bankTan });
    }
    const reach = Math.max(...rows.map((r) => r.hw)) + hall.profile.gap + BROKEN + 0.5;
    return {
      hall, rows,
      x0: Math.min(...rows.map((r) => r.x)) - reach, x1: Math.max(...rows.map((r) => r.x)) + reach,
      z0: Math.min(...rows.map((r) => r.z)) - reach, z1: Math.max(...rows.map((r) => r.z)) + reach,
    };
  });
  return (x, y, z) => rooms.some((room) => {
    if (x < room.x0 || x > room.x1 || z < room.z0 || z > room.z1) return false;
    let best = room.rows[0]!;
    let at = Infinity;
    for (const r of room.rows) {
      const d = (x - r.x) * (x - r.x) + (z - r.z) * (z - r.z);
      if (d < at) { at = d; best = r; }
    }
    if (Math.abs((x - best.x) * best.tx + (z - best.z) * best.tz) > 1.3) return false;
    const p = room.hall.profile;
    const u = (x - best.x) * best.rx + (z - best.z) * best.rz;
    const wide = best.hw + p.gap + BROKEN;
    if (Math.abs(u) >= wide) return false;
    const h = y - best.y - Math.max(-best.hw, Math.min(best.hw, u)) * best.bank;
    const spring = p.spring * p.crownH;
    const roof = spring + (p.crownH - spring) * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u) / wide, p.squareness)), 1 / p.squareness);
    return h > FOOT && h < roof - 1;
  });
}
