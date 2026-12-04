/**
 * The cove hillside on the left of the finishing sprint: a ragged maquis blanket over the bare terraced slope, olive
 * groves, cypress files and umbrella pines, and the painted Aegean houses of the amphitheatre (limewash tints, tile
 * gables or flat roofs with parapets and the odd blue dome, blue shutters, loggias, bougainvillea). Everything stands on
 * land well beyond the channel; nothing here is collidable.
 */
import { fbm3 } from '../kit/noise';
import type { BuildContext } from '../kit/types';
import { edgeX, edgeZ, LF, makeStations, stationAt, TAU, type Sector } from './plungeKit';
import { rock } from './plungeRock';
import { stonePine } from './seaArchesTrees';
import { bougainvillea, cypress, drapeCover, lump, olive, shrub, type Plot } from './worldFlora';
import { P, paintAt, type PaintIndex } from './worldPaint';

const S0 = 3818;
const S1 = 4150;
const LEFT = -1;

type Rnd = () => number;

/** The course terrain leaves an open-fronted shelf above the water here: anything set on it would seem to hang in air. */
export const onShelf = (s: number, du: number): boolean => du > 6 && ((s > 3872 && s <= 3905 && du < 30) || (s > 3905 && s < 4034 && du < 56));

/**
 * High up and far back the slope is a bare terrain sheet with no face toward the harbor behind it: anything standing up
 * there shows against the sky from the harbor water. Only the flat blanket (one-sided, unseen from below) goes there.
 */
const onBackCrest = (s: number, du: number, y: number): boolean => s > 3900 && du > 66 && y > 36;

/** The chunk the whole hillside's painted dressing merges into. */
export function slopePlot(ctx: BuildContext): Plot {
  const st = stationAt(ctx, 3985);
  return { ctx, x: edgeX(st, LEFT, 70), z: edgeZ(st, LEFT, 70) };
}

const WALLS: readonly PaintIndex[] = [P.white, P.white, P.white, P.cream, P.cream, P.ochre, P.peach, P.rose, P.sky, P.sand];
const ROOFS: readonly PaintIndex[] = [P.tileRed, P.tileRed, P.tileOrange, P.tileBrown];
const pick = <T>(list: readonly T[], rnd: Rnd): T => list[Math.floor(rnd() * list.length) % list.length]!;

/** One house of the amphitheatre, front (local -Z) toward the water; `y` is the ground at its centre. */
export function paintedHouse(at: Plot, x: number, y: number, z: number, yaw: number, w: number, d: number, h: number, rnd: Rnd): void {
  const { ctx } = at;
  const g = (i: PaintIndex): ReturnType<typeof paintAt> => paintAt(ctx, i, at.x, at.z);
  const lf = new LF(x, y, z, yaw);
  // stone terrace reaching down to the lowest ground under the footprint, with a coping
  let lo = y;
  for (const [cx, cz] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1.35]] as const) {
    const p = lf.p(cx * (w / 2 + 3.4), 0, cz * (d / 2 + 2.2));
    const gy = ctx.ground.heightAt(p.x, p.z);
    if (gy > -900 && gy < lo) lo = gy;
  }
  const depth = Math.min(14, Math.max(2.4, y - lo + 2.6));
  // wide enough to carry the side wing or loggia; two battered courses so the retaining wall has a foot
  g(P.stone).box(lf.m(0, 0.25 - depth / 2, -0.4, w + 6.4, depth, d + 3.4));
  g(P.stoneDark).box(lf.m(0, 0.25 - depth * 0.82, -0.55, w + 6.9, depth * 0.4, d + 3.8));
  g(P.stonePale).box(lf.m(0, 0.34, -0.4, w + 6.7, 0.18, d + 3.7));

  const wall = pick(WALLS, rnd);
  g(wall).box(lf.m(0, h / 2, 0, w, h, d));
  const upper = rnd() < 0.45;
  const uw = w * (0.48 + rnd() * 0.18);
  const ux = (rnd() < 0.5 ? -1 : 1) * (w - uw) * 0.5;
  const uh = 2.5 + rnd() * 0.9;
  const upperWall = rnd() < 0.65 ? wall : pick(WALLS, rnd);
  if (upper) g(upperWall).box(lf.m(ux, h + uh / 2, d * 0.08, uw, uh, d * 0.84));
  // roofs: tile gables, or a flat roof with parapet (now and then crowned by a blue dome)
  const roof = pick(ROOFS, rnd);
  const gable = (cx: number, top: number, rw: number, rd: number): void => {
    const rise = 0.9 + rnd() * 0.8;
    g(roof).prism(lf.m(cx, top, 0, 1, 1, 1, 0), [-rw / 2 - 0.35, 0, rw / 2 + 0.35, 0, 0, rise], rd + 0.6);
  };
  const flat = (cx: number, top: number, rw: number, rd: number, tint: PaintIndex): void => {
    for (const s of [-1, 1]) {
      g(tint).box(lf.m(cx, top + 0.22, s * (rd / 2 - 0.1), rw, 0.45, 0.2));
      g(tint).box(lf.m(cx + s * (rw / 2 - 0.1), top + 0.22, 0, 0.2, 0.45, rd - 0.4));
    }
    if (rnd() < 0.42) {
      const r = Math.min(rw, rd) * 0.27;
      g(P.white).cyl(lf.m(cx, top, 0, 1), r * 1.08, r * 1.08, 0.7, 10, 'none');
      g(P.blue).sphere(lf.m(cx, top + 0.7, 0, r, r * 0.9, r), 8, 5);
    }
  };
  if (upper) {
    if (rnd() < 0.62) gable(ux, h + uh, uw, d * 0.84); else flat(ux, h + uh, uw, d * 0.84, upperWall);
    // the open terrace beside the upper storey: a pergola with blossom
    const tx = -Math.sign(ux || 1) * (w / 2 - (w - uw) / 2);
    for (const pz of [-d / 2 + 0.25, d / 2 - 0.25]) g(P.bark).box(lf.m(tx, h + 1, pz, 0.16, 2, 0.16));
    g(P.bark).box(lf.m(tx, h + 2.05, 0, w - uw - 0.4, 0.12, d - 0.3));
    const b = lf.p(tx, h + 2.15, -d / 2 + 0.2);
    if (rnd() < 0.55) bougainvillea(at, b.x, b.y, b.z, Math.cos(yaw), -Math.sin(yaw), (w - uw) * 0.7, rnd);
  } else if (rnd() < 0.66) gable(0, h, w, d); else flat(0, h, w, d, wall);
  g(wall).box(lf.m(w * 0.3, h + 0.9, d * 0.25, 0.5, 1.5, 0.5)); // chimney
  // windows with blue shutters, and a door
  const storeys = h > 4.4 ? 2 : 1;
  const cols = Math.max(2, Math.round(w / 2.7));
  const shutter = rnd() < 0.7 ? P.blue : P.leafDark;
  for (let k = 0; k < storeys; k++) {
    const wy = k === 0 ? Math.min(2.1, h * 0.55) : h - 1.35;
    for (let i = 0; i < cols; i++) {
      const wx = -w / 2 + (w * (i + 0.5)) / cols;
      if (k === 0 && i === Math.floor(cols / 2)) continue;
      // the opened shutters read as one painted board behind the dark opening
      g(shutter).box(lf.m(wx, wy, -d / 2 - 0.02, 1.36, 1.18, 0.06));
      g(P.shadow).box(lf.m(wx, wy, -d / 2 - 0.05, 0.68, 1.06, 0.08));
    }
  }
  const dx = -w / 2 + (w * (Math.floor(cols / 2) + 0.5)) / cols;
  g(shutter).box(lf.m(dx, 1.35, -d / 2 - 0.04, 1.0, 2.05, 0.08));
  g(P.stonePale).box(lf.m(dx, 2.5, -d / 2 - 0.12, 1.4, 0.24, 0.28));
  // side wing: a low annex with its own roof, or an arcaded loggia
  const side = rnd() < 0.5 ? -1 : 1;
  const k = rnd();
  if (k < 0.4) {
    const tint = pick(WALLS, rnd);
    g(tint).box(lf.m(side * (w / 2 + 1.45), h * 0.34, 0.2, 2.9, h * 0.68, d * 0.72));
    g(roof).box(lf.m(side * (w / 2 + 1.45), h * 0.68 + 0.14, 0.2, 3.2, 0.28, d * 0.72 + 0.4));
  } else if (k < 0.65) {
    for (let i = 0; i < 3; i++) g(P.white).box(lf.m(side * (w / 2 + 0.5 + i * 1.15), 1.25, -d / 2 + 0.25, 0.26, 2.5, 0.26));
    g(P.white).box(lf.m(side * (w / 2 + 1.65), 2.7, -d / 2 + 0.25, 3.0, 0.42, 0.34));
    g(roof).box(lf.m(side * (w / 2 + 1.55), 2.98, -0.2, 3.0, 0.16, d - 0.2));
  }
  // garden: a shrub or two by the terrace and often a cypress
  if (rnd() < 0.5) {
    const p = lf.p((rnd() < 0.5 ? -1 : 1) * (w / 2 + 0.6), 0.4, -d / 2 - 1.4);
    shrub(at, p.x, p.y, p.z, 0.55 + rnd() * 0.4, rnd);
  }
  if (rnd() < 0.4) {
    const p = lf.p(-side * (w / 2 + 2.1), 0, d / 2 * (rnd() - 0.5));
    const gy = ctx.ground.heightAt(p.x, p.z);
    if (gy > -900) cypress(at, p.x, gy - 0.3, p.z, 4 + rnd() * 3.5, rnd);
  }
}

/** The blanket and the groves between the houses. `houses` are the house footprints to keep clear of. */
export function dressSlope(sec: Sector, houses: ReadonlyArray<{ x: number; z: number }>): void {
  const { ctx } = sec;
  const high = ctx.q.density >= 0.75;
  const at = slopePlot(ctx);
  const rows = high ? 34 : 30;
  const cols = high ? 22 : 19;
  const stations = makeStations(ctx, S0, S1, (S1 - S0) / (rows - 1));
  drapeCover(at, stations.length, cols, (i, j, out) => {
    const st = stations[i]!;
    const t = j / (cols - 1);
    const du = 3 + t * t * 80 + t * 95;
    const x = edgeX(st, LEFT, du);
    const z = edgeZ(st, LEFT, du);
    const y = ctx.ground.heightAt(x, z);
    if (y < 1.4 || y > 90 || (onShelf(st.s, du) && du < 36 && y > 9)) return false; // no blanket hung over the open lip
    const a = ctx.ground.heightAt(edgeX(st, LEFT, du - 2), edgeZ(st, LEFT, du - 2));
    const b = ctx.ground.heightAt(edgeX(st, LEFT, du + 2), edgeZ(st, LEFT, du + 2));
    const flat = a < -900 || b < -900 ? 0 : 1 - Math.min(1, Math.abs(b - a) / 4);
    let cover = 0.62 + flat * 0.2 + (fbm3(x * 0.028, 3.7, z * 0.028, 3) - 0.5) * 1.8;
    if (y < 3.2) cover -= 0.3;
    if (st.s < S0 + 14 || st.s > S1 - 8) cover -= 0.3;
    out.x = x; out.y = y + 0.3; out.z = z;
    out.cover = Math.max(0, Math.min(1, cover));
    return true;
  }, 4.8);
  if (!high) return;
  const rnd = ctx.rng('plunge:slope');
  const scatter = (count: number, duMin: number, duMax: number, clear: number, put: (x: number, y: number, z: number) => void): void => {
    const want = Math.round(count * ctx.q.density);
    let n = 0;
    for (let attempt = 0; attempt < want * 14 && n < want; attempt++) {
      const st = stationAt(ctx, S0 + rnd() * (S1 - S0));
      const du = duMin + rnd() * (duMax - duMin);
      const x = edgeX(st, LEFT, du);
      const z = edgeZ(st, LEFT, du);
      const y = ctx.ground.heightAt(x, z);
      if (y < 2 || y > 80 || (onShelf(st.s, du) && y > 9) || onBackCrest(st.s, du, y)) continue;
      if (Math.abs(ctx.ground.heightAt(x + 1.6, z) - y) > 2 || Math.abs(ctx.ground.heightAt(x, z + 1.6) - y) > 2) continue;
      if (houses.some((h) => Math.hypot(h.x - x, h.z - z) < clear)) continue;
      put(x, y, z);
      n++;
    }
  };
  // cypress files, olive groves, a few umbrella pines on the open ground, shrubs everywhere
  scatter(7, 8, 150, 9, (x, _y, z) => {
    const k = 1 + Math.floor(rnd() * 3);
    const a = rnd() * TAU;
    for (let i = 0; i < k; i++) {
      const px = x + Math.cos(a) * i * 1.7;
      const pz = z + Math.sin(a) * i * 1.7;
      cypress(at, px, ctx.ground.heightAt(px, pz) - 0.3, pz, 4 + rnd() * 4.5, rnd);
    }
  });
  scatter(9, 6, 140, 8, (x, y, z) => olive(at, x, y - 0.15, z, 0.95 + rnd() * 0.6, rnd));
  scatter(2, 14, 150, 11, (x, y, z) => stonePine(ctx, x, y - 0.2, z, 6.5 + rnd() * 3.5, rnd() - 0.5, 1, rnd() - 0.5, rnd, true));
  scatter(13, 4, 150, 6, (x, y, z) => shrub(at, x, y - 0.25, z, 0.8 + rnd() * 1.1, rnd));
  // scrub rooted in the faces themselves, so the long beds are broken up even where nothing can stand
  for (let n = 0, attempt = 0; attempt < 600 && n < Math.round(22 * ctx.q.density); attempt++) {
    const st = stationAt(ctx, S0 + rnd() * (S1 - S0));
    const du = 3 + rnd() * rnd() * 130;
    const x = edgeX(st, LEFT, du);
    const z = edgeZ(st, LEFT, du);
    const y = ctx.ground.heightAt(x, z);
    if (y < 2.5 || y > 80 || (onShelf(st.s, du) && y > 9) || onBackCrest(st.s, du, y) || houses.some((h) => Math.hypot(h.x - x, h.z - z) < 7)) continue;
    const size = 0.7 + rnd() * 1.2;
    lump(paintAt(ctx, rnd() < 0.5 ? P.leafMaquis : P.leafDark, at.x, at.z, false), x, y + 0.15, z, size * 1.25, size * 0.55, size, rnd, 4, 6, 0.45, rnd() * TAU);
    n++;
  }
  // limestone ribs standing out of the steeper banks, so the beds never run unbroken along the shore
  const stone = paintAt(ctx, P.crag, at.x, at.z);
  let ribs = 0;
  for (let attempt = 0; attempt < 500 && ribs < Math.round(7 * ctx.q.density); attempt++) {
    const st = stationAt(ctx, S0 + rnd() * (S1 - S0));
    const r = 1.8 + rnd() * 1.6;
    // a jittered block reaches 1.65 r sideways: it stays on the bank, clear of the channel
    const du = r * 1.8 + 2.5 + rnd() * rnd() * 100;
    const x = edgeX(st, LEFT, du);
    const z = edgeZ(st, LEFT, du);
    const lo = ctx.ground.heightAt(edgeX(st, LEFT, du - 2.5), edgeZ(st, LEFT, du - 2.5));
    const hi = ctx.ground.heightAt(edgeX(st, LEFT, du + 3), edgeZ(st, LEFT, du + 3));
    if (lo < 1.5 || hi > 90 || hi - lo < 4 || onShelf(st.s, du - 2.5) || onShelf(st.s, du + 3) || onBackCrest(st.s, du, hi) || houses.some((h) => Math.hypot(h.x - x, h.z - z) < 11)) continue;
    const ry = Math.min(5.5, (hi - lo) * 0.55);
    rock(stone, x, lo + (hi - lo) * 0.42, z, r, ry, r * 1.2, rnd, st.yaw + (rnd() - 0.5), (rnd() - 0.5) * 0.2, -0.1 - rnd() * 0.2);
    shrub(at, x, lo + (hi - lo) * 0.42 + ry * 0.86, z, 0.9 + rnd() * 0.8, rnd);
    ribs++;
  }
}
