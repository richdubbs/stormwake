/**
 * The cliff cheeks of the 45 m plunge. The terraced walls themselves are the course terrain; this dresses them so they
 * stop reading as flat horizontal stripes: a ragged maquis blanket on the treads, gullied limestone buttresses that run
 * up across the beds, cypress, olive and leaning Aleppo pine silhouettes, shrubs on the ledges and bougainvillea over
 * the lips. All of it stands beyond the channel edge (the cheeks are the collider; nothing here reaches the water lane).
 */
import { fbm3 } from '../kit/noise';
import { CASCADES, PLUNGE_S0, PLUNGE_S1, type DropInfo } from './plungeSteps';
import { edgeX, edgeY, edgeZ, makeStations, MAIN, stationAt, TAU, type Sector, type Stn } from './plungeKit';
import { rock } from './plungeRock';
import { aleppoPine } from './seaArchesTrees';
import { bougainvillea, cypress, drapeCover, olive, shrub, type Plot } from './worldFlora';
import { P, paintAt } from './worldPaint';

const S0 = PLUNGE_S0 - 18;
const S1 = PLUNGE_S1 + 12;
const SIDES = [-1, 1] as const;

/** Terrain height `du` metres beyond the edge (-999 = none). */
function heightAt(sec: Sector, st: Stn, side: number, du: number): number {
  return sec.ctx.ground.heightAt(edgeX(st, side, du), edgeZ(st, side, du));
}

/** True when (s, side) lies in the bed of a side cascade (or within `pad` metres of it). */
const wet = (s: number, side: number, pad: number): boolean => CASCADES.some((c) => c.side === side && Math.abs(c.s - s) < pad);

/** The ragged maquis blanket on the treads. */
function blanket(sec: Sector, drops: readonly DropInfo[]): void {
  const { ctx } = sec;
  const rows = ctx.q.density > 0.7 ? 48 : 40;
  const cols = ctx.q.density > 0.7 ? 13 : 11;
  const stations = makeStations(ctx, S0, S1, (S1 - S0) / (rows - 1));
  const anchor = stationAt(ctx, 3690);
  for (const side of SIDES) {
    drapeCover({ ctx, x: anchor.x, z: anchor.z }, stations.length, cols, (i, j, out) => {
      const st = stations[i]!;
      const du = 0.9 + (j / (cols - 1)) * 23;
      const y = heightAt(sec, st, side, du);
      if (y < edgeY(st, side) + 0.3) return false;
      const a = heightAt(sec, st, side, du - 0.7);
      const b = heightAt(sec, st, side, du + 0.7);
      const flat = a < -900 || b < -900 ? 0 : 1 - Math.min(1, Math.abs(b - a) / 1.5);
      let cover = 0.3 + flat * 0.4 + (fbm3(st.s * 0.075, du * 0.17, side * 3.1, 3) - 0.5) * 1.5;
      if (du < 2.3) cover -= 0.35;
      if (wet(st.s, side, 7)) cover = 0;
      if (du < 3.6 && drops.some((d) => Math.abs(st.s - d.sTop - 5.5) < 3.2)) cover = 0;
      out.x = edgeX(st, side, du);
      out.y = y + 0.16;
      out.z = edgeZ(st, side, du);
      out.cover = Math.max(0, Math.min(1, cover));
      return true;
    }, 4.2);
  }
}

/** Fractured limestone buttresses standing out of the faces with fallen blocks at their feet and scrub on top. */
function buttresses(sec: Sector, drops: readonly DropInfo[], at: Plot, rnd: () => number): void {
  const { ctx } = sec;
  const want = Math.round(9 * ctx.q.density);
  let n = 0;
  for (let attempt = 0; attempt < want * 16 && n < want; attempt++) {
    const side: 1 | -1 = n % 2 === 0 ? -1 : 1;
    const s = S0 + rnd() * (S1 - S0);
    const r = 1 + rnd() * 1.3;
    const du = 1.65 * r + 1.7 + rnd() * rnd() * 16;
    if (wet(s, side, 5.5 + r * 1.4)) continue;
    if (du < 7 && drops.some((d) => Math.abs(s - d.sTop - 5.5) < 2.4 + r)) continue;
    const st = stationAt(ctx, s);
    const low = heightAt(sec, st, side, du - r * 0.7);
    const high = heightAt(sec, st, side, du + r * 1.1);
    if (low < edgeY(st, side) - 0.5 || high < -900 || high - low < 1.5) continue;
    const rise = Math.min(8, high - low);
    const ry = Math.max(r * 1.5, Math.min(5.8, rise * 0.82));
    const x = edgeX(st, side, du);
    const z = edgeZ(st, side, du);
    const y = low + rise * 0.42;
    const b = paintAt(ctx, P.crag, at.x, at.z);
    rock(b, x, y, z, r * 0.82, ry, r * 1.15, rnd, st.yaw + (rnd() - 0.5) * 0.8, (rnd() - 0.5) * 0.2, side * (0.08 + rnd() * 0.2));
    for (let k = 0; k < 2; k++) {
      const sk = s + (k === 0 ? -1 : 1) * (r * 1.1 + rnd() * 0.8);
      const dk = Math.max(r + 0.8, du - r * (0.3 + rnd() * 0.5));
      const sk2 = stationAt(ctx, sk);
      const gk = heightAt(sec, sk2, side, dk);
      const q = r * (0.45 + rnd() * 0.3);
      if (gk < edgeY(sk2, side) - 0.3 || wet(sk, side, 5 + q)) continue;
      rock(b, edgeX(sk2, side, dk), gk + q * 0.3, edgeZ(sk2, side, dk), q, q * (0.7 + rnd() * 0.8), q * 1.15, rnd, rnd() * TAU, (rnd() - 0.5) * 0.7, (rnd() - 0.5) * 0.7);
    }
    if (rnd() < 0.75) shrub(at, x, y + ry * 0.86, z, 0.5 + rnd() * 0.5, rnd);
    n++;
  }
}

/** A spot on a tread: nearly level across and along, `min` metres or more above the water. */
function tread(sec: Sector, s: number, side: 1 | -1, du: number, min: number): { st: Stn; y: number } | null {
  const st = stationAt(sec.ctx, s);
  const y = heightAt(sec, st, side, du);
  if (y < edgeY(st, side) + min) return null;
  if (Math.abs(heightAt(sec, st, side, du + 0.7) - y) > 0.55 || Math.abs(heightAt(sec, st, side, du - 0.7) - y) > 0.55) return null;
  const along = stationAt(sec.ctx, s + 1.4);
  if (Math.abs(heightAt(sec, along, side, du) - y) > 1.3) return null;
  return { st, y };
}

function planting(sec: Sector, at: Plot, rnd: () => number): void {
  const { ctx } = sec;
  const run = (count: number, duMin: number, duMax: number, min: number, pad: number, put: (x: number, y: number, z: number, st: Stn, side: 1 | -1) => void): void => {
    const want = Math.round(count * ctx.q.density);
    let n = 0;
    for (let attempt = 0; attempt < want * 18 && n < want; attempt++) {
      const side: 1 | -1 = rnd() < 0.5 ? -1 : 1;
      const s = S0 + rnd() * (S1 - S0);
      const du = duMin + rnd() * (duMax - duMin);
      if (wet(s, side, pad)) continue;
      const t = tread(sec, s, side, du, min);
      if (!t) continue;
      put(edgeX(t.st, side, du), t.y, edgeZ(t.st, side, du), t.st, side);
      n++;
    }
  };
  // cypresses in twos and threes
  run(6, 5, 24, 3, 6, (x, y, z) => {
    const k = 1 + Math.floor(rnd() * 3);
    for (let i = 0; i < k; i++) cypress(at, x + (i - 1) * 0.85, y - 0.2, z + (rnd() - 0.5) * 1.1, 3 + rnd() * 3.4, rnd);
  });
  run(4, 4, 20, 2.5, 6, (x, y, z) => olive(at, x, y - 0.1, z, 0.8 + rnd() * 0.45, rnd));
  // Aleppo pines leaning out over the drop, high on the cheeks
  run(2, 9, 25, 8, 8, (x, y, z, st, side) => {
    const lean = 0.25 + rnd() * 0.3;
    aleppoPine(ctx, x, y - 0.2, z, 5 + rnd() * 3.2, -side * st.rx * lean, 1, -side * st.rz * lean, rnd, true);
  });
  run(11, 1.8, 22, 0.8, 4.5, (x, y, z) => shrub(at, x, y - 0.2, z, 0.5 + rnd() * 0.75, rnd));
  run(4, 2.6, 11, 1.6, 5, (x, y, z, st) => bougainvillea(at, x, y + 0.45, z, st.tx, st.tz, 2.4 + rnd() * 2.8, rnd));
}

export function buildCheeks(sec: Sector, drops: readonly DropInfo[]): void {
  // the lowest preset goes without: its blanket lands in the course-wide cover chunk, which every view of the lap draws
  if (sec.ctx.q.density >= 0.6) blanket(sec, drops);
  // the modelled planting is for the higher presets; medium keeps the blanket (it adds no chunk of its own)
  if (sec.ctx.q.density < 0.75) return;
  const c = sec.ctx.frame(MAIN, 3690, 0);
  const at: Plot = { ctx: sec.ctx, x: c.x, z: c.z };
  const rnd = sec.ctx.rng('plunge:cheeks');
  buttresses(sec, drops, at, rnd);
  planting(sec, at, rnd);
}
