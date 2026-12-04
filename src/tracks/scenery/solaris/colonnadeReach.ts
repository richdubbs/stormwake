/**
 * The upper reach of the Sunken Colonnade (main s 880 - 1260), past the last archway: a ruined round temple and broken
 * columns standing in the shallows beside the lane, cypress and maquis on the sand that stays dry, and scrub rooted in
 * the cliff faces where the gorge closes in. Everything stands beyond the channel edge.
 */
import { standingColumn, stumpColumn } from './colonnadeColumns';
import { LF, TAU, blob, rr, type Shared } from './colonnadeKit';

const CYPRESS = [0, 0, 0.5, 0.1, 0.66, 1.5, 0.5, 3.3, 0.22, 4.9, 0, 6];

interface Spot { x: number; y: number; z: number; water: number; yaw: number }

/** The ground `du` metres beyond the channel edge, if it stands above the open sea and `r` clear of every lane. */
function spot(sh: Shared, s: number, side: 1 | -1, du: number, r: number): Spot | null {
  const { ctx } = sh;
  const hw = ctx.frame(0, s, 0).halfWidth;
  const p = ctx.frame(0, s, side * (hw + du));
  const x = p.x;
  const z = p.z;
  const yaw = p.yaw;
  const water = ctx.frame(0, s, side * hw).y;
  const y = ctx.ground.heightAt(x, z);
  if (y < 0.6 || sh.field.clearance(x, z) < r + 0.8) return null;
  return { x, y, z, water, yaw };
}

/** A round temple of six columns on a stepped drum, most of them still carrying their lintels. */
function tholos(sh: Shared): void {
  const R = 5.4;
  let at: Spot | null = null;
  for (let k = 0; k < 24 && !at; k++) at = spot(sh, 972 + (k % 6) * 9, k < 12 ? -1 : 1, R + 2 + (k % 3), R);
  if (!at) return;
  const o = sh.out;
  const top = at.water + 1.1;
  const F = new LF(at.x, 0, at.z, at.yaw);
  const g = o.surf('marble');
  const foot = at.y - 1.6;
  g.cyl(F.m(0, foot, 0), R + 0.2, R, top - 0.7 - foot, 14, 'top');
  g.cyl(F.m(0, top - 0.7, 0), R - 0.35, R - 0.35, 0.35, 14, 'top');
  g.cyl(F.m(0, top - 0.35, 0), R - 0.7, R - 0.7, 0.35, 14, 'top');
  const H = 7.6;
  const ring = R - 1.5;
  const stand = [true, true, true, false, true, false];
  const n = stand.length;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const Fc = F.child(Math.cos(a) * ring, top, Math.sin(a) * ring);
    if (stand[i]) standingColumn(o, Fc, { R: 0.56, H, seed: 700 + i, full: false }, sh.detail);
    else stumpColumn(o, Fc, { R: 0.56, H, seed: 700 + i }, 1.4 + (i % 3) * 0.9, sh.detail);
  }
  const chord = 2 * ring * Math.sin(Math.PI / n);
  for (let i = 0; i < n; i++) {
    if (!stand[i] || !stand[(i + 1) % n]) continue;
    const a = ((i + 0.5) / n) * TAU;
    const m = ring * Math.cos(Math.PI / n);
    const x = Math.cos(a) * m;
    const z = Math.sin(a) * m;
    o.surf('marble').box(F.m(x, top + H + 0.35, z, 0.95, 0.7, chord + 0.5, -a));
    o.honey().box(F.m(x, top + H + 0.86, z, 1.05, 0.34, chord + 0.55, -a));
    o.surf('marble').box(F.m(x, top + H + 1.18, z, 1.45, 0.3, chord + 0.7, -a));
  }
  sh.occ.add(at.x, at.z, R + 1);
}

export function buildReach(sh: Shared): void {
  const { ctx } = sh;
  const o = sh.out;
  const rnd = ctx.rng('colonnade:reach');
  tholos(sh);
  const scatter = (
    count: number, s0: number, s1: number, du0: number, du1: number, r: number, put: (p: Spot, k: number) => void, dry = false,
  ): void => {
    const want = Math.max(1, Math.round(count * sh.density));
    let n = 0;
    for (let attempt = 0; attempt < want * 20 && n < want; attempt++) {
      const p = spot(sh, rr(rnd, s0, s1), rnd() < 0.5 ? -1 : 1, rr(rnd, du0, du1), r);
      if (!p || (dry && p.y < p.water + 0.4) || !sh.occ.free(p.x, p.z, r)) continue;
      put(p, n);
      sh.occ.add(p.x, p.z, r);
      n++;
    }
  };
  // broken colonnade standing in the shallows: the capitals show well above the water
  scatter(6, 882, 1050, 2.5, 12, 1.4, (p, k) => {
    const F = new LF(p.x, p.y - 0.3, p.z, rnd() * TAU);
    const H = p.water - p.y + rr(rnd, 4.5, 8);
    if (k % 3 === 2) stumpColumn(o, F, { R: 0.8, H, seed: 720 + k }, H * rr(rnd, 0.6, 0.8), sh.detail);
    else standingColumn(o, F, { R: 0.8, H, seed: 720 + k, full: false }, sh.detail);
  });
  // the planting is for the higher presets (low ones would pay a chunk per window for a handful of shrubs)
  if (sh.density < 0.6) return;
  // cypress and maquis, only where the sand stays dry
  scatter(9, 884, 1062, 8, 46, 1.2, (p) => {
    const h = rr(rnd, 0.9, 1.7);
    o.surf('foliage').lathe(new LF(p.x, p.y - 0.15, p.z, rnd() * TAU).m(0, 0, 0, h, h * rr(rnd, 1, 1.5), h), CYPRESS, 6);
  }, true);
  scatter(17, 880, 1064, 6, 46, 1.7, (p, k) => {
    const r = rr(rnd, 0.8, 1.9);
    blob(o.surf('foliage'), new LF(p.x, p.y + r * 0.2, p.z, rnd() * TAU).m(0, 0, 0, r * 1.25, r * 0.65, r), 780 + k, 6, 3, 0.35);
  }, true);
  // the gorge: scrub rooted in the faces, thick low down and thinning upward
  scatter(22, 1062, 1262, 2.2, 15, 2.4, (p, k) => {
    const r = rr(rnd, 1, 2.1);
    blob(o.surf('foliage'), new LF(p.x, p.y + 0.1, p.z, rnd() * TAU).m(0, 0, 0, r * 1.2, r * 0.6, r), 820 + k, 6, 3, 0.4);
  });
}
