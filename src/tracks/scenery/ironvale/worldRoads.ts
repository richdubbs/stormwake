/**
 * Rim access roads with moving traffic: dark-concrete ribbons following the plateau beside the gorge, reservoir and
 * spillway, amber lamp posts, and a few trucks (a white headlight glare + a red tail glare) that shuttle along them.
 * The vehicle glares live in a small dynamic HaloField; update() only rewrites typed-array entries.
 */
import type { BuildContext } from '../kit/types';
import {
  AMBER, CRIMSON, Course, HALO_SODIUM, HALO_STEADY, HaloField, darkB, emAmber, lerp, linRgb, steelB, strut,
  type Accum,
} from './worldKit';

interface Road {
  xs: number[];
  ys: number[];
  zs: number[];
  cum: number[];
  length: number;
}

interface Vehicle {
  road: number;
  pos: number;
  speed: number;
  head: number;
  tail: number;
}

export interface RoadStats {
  roads: number;
  vehicles: number;
  lampPosts: number;
  triangles: number;
  /** Sampled road points for tests: [x, y, z]. */
  samples: number[];
}

export interface RoadSystem {
  stats: RoadStats;
  update(dt: number): void;
}

const ROADS: Array<{ s0: number; s1: number; side: -1 | 1; off: number; cars: number }> = [
  { s0: 2340, s1: 3420, side: -1, off: 84, cars: 4 },
  { s0: 930, s1: 1330, side: -1, off: 98, cars: 2 },
  { s0: 1450, s1: 2230, side: -1, off: 64, cars: 3 },
];

function sampleRoad(ctx: BuildContext, course: Course, r: (typeof ROADS)[number]): Road | null {
  const road: Road = { xs: [], ys: [], zs: [], cum: [], length: 0 };
  let prevOk = true;
  for (let s = r.s0; s <= r.s1; s += 14) {
    const f = ctx.frame(0, s, 0);
    const u = r.side * (f.halfWidth + r.off);
    const x = f.cx + f.rx * u;
    const z = f.cz + f.rz * u;
    const y = ctx.ground.heightAt(x, z);
    const ok = y > -900 && course.clearance(x, z) > 14;
    if (!ok) { prevOk = false; continue; }
    if (!prevOk && road.xs.length > 0) break; // keep the first continuous stretch
    road.xs.push(x); road.ys.push(y + 0.12); road.zs.push(z);
    prevOk = true;
  }
  if (road.xs.length < 6) return null;
  // smooth heights lightly so the ribbon does not jitter over the noisy plateau
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 1; i < road.ys.length - 1; i++) road.ys[i] = (road.ys[i - 1]! + road.ys[i]! * 2 + road.ys[i + 1]!) / 4;
  }
  road.cum.push(0);
  for (let i = 1; i < road.xs.length; i++) {
    road.cum.push(road.cum[i - 1]! + Math.hypot(road.xs[i]! - road.xs[i - 1]!, road.zs[i]! - road.zs[i - 1]!));
  }
  road.length = road.cum[road.cum.length - 1]!;
  return road;
}

export function buildRoads(ctx: BuildContext, course: Course, acc: Accum, dyn: HaloField): RoadSystem {
  const rng = ctx.rng('ironvale:roads');
  const stats: RoadStats = { roads: 0, vehicles: 0, lampPosts: 0, triangles: 0, samples: [] };
  const roads: Road[] = [];
  const vehicles: Vehicle[] = [];
  const keepCars = Math.max(0.4, ctx.q.density);
  const postGap = ctx.q.density >= 0.75 ? 70 : 140;
  for (const spec of ROADS) {
    const road = sampleRoad(ctx, course, spec);
    if (!road) continue;
    const ri = roads.length;
    roads.push(road);
    const n = road.xs.length;
    const mid = Math.floor(n / 2);
    const asphalt = darkB(ctx, road.xs[mid]!, road.zs[mid]!);
    const pts: number[] = [];
    const W = 3.6;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1);
      const b = Math.min(n - 1, i + 1);
      let tx = road.xs[b]! - road.xs[a]!;
      let tz = road.zs[b]! - road.zs[a]!;
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl; tz /= tl;
      // rows: left (-right) and right edge; columns along the road => colDir x rowDir must face up
      pts.push(road.xs[i]! + tz * W, road.ys[i]!, road.zs[i]! - tx * W, road.xs[i]! - tz * W, road.ys[i]!, road.zs[i]! + tx * W);
    }
    const before = asphalt.triangleCount;
    asphalt.grid(n, 2, pts, { flip: false });
    stats.triangles += asphalt.triangleCount - before;
    // lamp posts every ~70 m, alternating sides
    let acc70 = 0;
    for (let i = 1; i < n; i++) {
      acc70 += road.cum[i]! - road.cum[i - 1]!;
      if (acc70 < postGap) continue;
      acc70 = 0;
      const a = Math.max(0, i - 1);
      const b = Math.min(n - 1, i + 1);
      let tx = road.xs[b]! - road.xs[a]!;
      let tz = road.zs[b]! - road.zs[a]!;
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl; tz /= tl;
      const sg = i % 2 === 0 ? 1 : -1;
      const x = road.xs[i]! + tz * (W + 1.2) * sg;
      const z = road.zs[i]! - tx * (W + 1.2) * sg;
      const y = road.ys[i]!;
      const steel = steelB(ctx, x, z);
      strut(steel, x, y - 0.3, z, x, y + 9.5, z, 0.13, 0.08);
      strut(steel, x, y + 9.5, z, x - tz * sg * 1.8, y + 9.9, z + tx * sg * 1.8, 0.07);
      emAmber(ctx, x, z).boxAt(x - tz * sg * 2.0, y + 9.75, z + tx * sg * 2.0, 0.9, 0.22, 0.5, Math.atan2(-tz * sg, tx * sg));
      acc.halos.add(x - tz * sg * 2.0, y + 9.7, z + tx * sg * 2.0, 8, rng(), HALO_SODIUM, 0, ...linRgb(AMBER, 0.95));
      stats.lampPosts++;
    }
    if (stats.samples.length < 3000) for (let i = 0; i < n; i += 2) stats.samples.push(road.xs[i]!, road.ys[i]!, road.zs[i]!);
    stats.roads++;
    const cars = Math.max(1, Math.round(spec.cars * keepCars));
    for (let k = 0; k < cars; k++) {
      const head = dyn.add(0, 0, 0, 4.6, rng(), HALO_STEADY, 0, ...linRgb('#FFEFD0', 1.5));
      const tail = dyn.add(0, 0, 0, 3.1, rng(), HALO_STEADY, 0, ...linRgb(CRIMSON, 1.7));
      if (head < 0 || tail < 0) break;
      vehicles.push({
        road: ri, pos: rng() * road.length, speed: lerp(9, 17, rng()) * (rng() < 0.5 ? 1 : -1), head, tail,
      });
      stats.vehicles++;
    }
  }

  const place = (road: Road, d: number, out: { x: number; y: number; z: number }): void => {
    const L = road.length;
    const p = d < 0 ? 0 : d > L ? L : d;
    let lo = 0;
    let hi = road.cum.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (road.cum[mid]! <= p) lo = mid; else hi = mid;
    }
    const seg = road.cum[hi]! - road.cum[lo]!;
    const t = seg > 1e-6 ? (p - road.cum[lo]!) / seg : 0;
    out.x = lerp(road.xs[lo]!, road.xs[hi]!, t);
    out.y = lerp(road.ys[lo]!, road.ys[hi]!, t);
    out.z = lerp(road.zs[lo]!, road.zs[hi]!, t);
  };
  const o = { x: 0, y: 0, z: 0 };
  const writeAll = (): void => {
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i]!;
      const road = roads[v.road]!;
      const dir = v.speed >= 0 ? 1 : -1;
      place(road, v.pos + dir * 3.2, o);
      dyn.move(v.head, o.x, o.y + 1.5, o.z);
      place(road, v.pos - dir * 3.2, o);
      dyn.move(v.tail, o.x, o.y + 1.6, o.z);
    }
    dyn.flag();
  };
  writeAll();
  return {
    stats,
    update(dt: number): void {
      for (let i = 0; i < vehicles.length; i++) {
        const v = vehicles[i]!;
        const road = roads[v.road]!;
        v.pos += v.speed * dt;
        if (v.pos > road.length - 4) { v.pos = road.length - 4; v.speed = -Math.abs(v.speed); }
        else if (v.pos < 4) { v.pos = 4; v.speed = Math.abs(v.speed); }
      }
      writeAll();
    },
  };
}
