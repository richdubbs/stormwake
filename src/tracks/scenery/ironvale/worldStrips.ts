/**
 * Cyan turbine diagnostic strip lights (#00F0FF) along the OPEN-AIR concrete: the dam approach and blast-door apron,
 * both spillway walls, the stilling-basin (dam face base), the gorge retaining walls and the outflow rapids. Each run is a
 * ribbon that hugs the generic wall surface (solved from ctx.ground per station), a little inside the wall so it never
 * enters the water lane. All runs merge into ONE mesh using `fx.pulseStrip` (a bright pulse chases along uv.x), and a pooled
 * cyan light is registered every ~70 m so the wet concrete and the waves pick the colour up.
 *
 * The turbine-hall facade bays (lit slits) at the dam toe use the same wall solver.
 */
import * as THREE from 'three/webgpu';
import type { BuildContext, TrackFrame } from '../kit/types';
import {
  CYAN, Course, HALO_SODIUM, StripSink, basisFor, hashN, linRgb, orient, steelB, wallOffset, type Accum,
} from './worldKit';

interface Range { s0: number; s1: number; h: number; segLen: number; gap: number; h2?: number }

/** Where the strips run (main-loop s). The rail-bridge zone is left to the gorge module. */
const RANGES: Range[] = [
  { s0: 484, s1: 552, h: 3.4, segLen: 70, gap: 0 },
  { s0: 1336, s1: 1418, h: 3.4, segLen: 90, gap: 0 },
  { s0: 1432, s1: 1950, h: 2.8, segLen: 112, gap: 26 },
  { s0: 1958, s1: 2276, h: 3.0, segLen: 150, gap: 22, h2: 9.5 },
  { s0: 2292, s1: 2680, h: 3.0, segLen: 120, gap: 30, h2: 8.5 },
  { s0: 2880, s1: 3500, h: 3.0, segLen: 120, gap: 30 },
  { s0: 3526, s1: 3856, h: 3.5, segLen: 100, gap: 34 },
];

export interface StripStats {
  runs: number;
  triangles: number;
  lights: number;
  /** Lowest lateral clearance (|u| - halfWidth) of any strip vertex. */
  minClear: number;
  /** Vertex sample used by tests: [s, side, x, y, z, u]. */
  samples: number[];
}

export const STRIP_GAIN = 2.2;


export function buildCyanStrips(ctx: BuildContext, course: Course, sink: StripSink): StripStats {
  const rng = ctx.rng('ironvale:strips');
  const pos = sink.pos;
  const uvs = sink.uvs;
  const idx = sink.idx;
  const stats: StripStats = { runs: 0, triangles: 0, lights: 0, minClear: Infinity, samples: [] };
  const fe: TrackFrame = ctx.frame(0, 0, 0);
  const fc: TrackFrame = ctx.frame(0, 0, 0);
  const thick = 0.46;
  const STEP = ctx.q.density >= 0.75 ? 3 : 4.5;

  const addRun = (s0: number, s1: number, side: -1 | 1, h: number): void => {
    let arc = 0;
    let base = -1;
    let prevX = 0;
    let prevZ = 0;
    let lightAt = 20 + rng() * 40;
    let started = false;
    for (let s = s0; s <= s1 + 0.01; s += STEP) {
      ctx.frame(0, s, side * 0, 0, fc);
      const hw = fc.halfWidth;
      ctx.frame(0, s, side * hw, 0, fe);
      const yEdge = fe.y;
      const d0 = wallOffset(ctx, fc, side, yEdge, h - thick / 2);
      const d1 = wallOffset(ctx, fc, side, yEdge, h + thick / 2);
      // across the gorge's bays the wall stands far back: a strip out there floats on nothing (the quay edge reads there)
      if (d0 === null || d1 === null || (s > 2290 && s < 3510 && d0 > 3.2)) { base = -1; started = false; continue; }
      const e0 = Math.max(0.12, d0 - 0.04);
      const e1 = Math.max(0.12, d1 - 0.04);
      const u0 = side * (hw + e0);
      const u1 = side * (hw + e1);
      const x0 = fc.cx + fc.rx * u0;
      const z0 = fc.cz + fc.rz * u0;
      const x1 = fc.cx + fc.rx * u1;
      const z1 = fc.cz + fc.rz * u1;
      // never over another branch's water (alt-lane merges, the sluice #4 mouth)
      if (course.clearance(x0, z0) < 0.05 || course.clearance(x1, z1) < 0.05) { base = -1; started = false; continue; }
      if (started) arc += Math.hypot(x0 - prevX, z0 - prevZ);
      prevX = x0; prevZ = z0;
      const i = pos.length / 3;
      pos.push(x0, yEdge + h - thick / 2, z0, x1, yEdge + h + thick / 2, z1);
      const uu = arc / sink.period;
      uvs.push(uu, 0, uu, 1);
      if (started && base >= 0) {
        // front face = travel x up = the right-hand direction; the left wall faces right (into the channel), the right wall must flip
        if (side < 0) idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
        else idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }
      base = i;
      started = true;
      stats.minClear = Math.min(stats.minClear, e0, e1);
      if (stats.samples.length < 4000 && Math.floor(s / 9) !== Math.floor((s - STEP) / 9)) stats.samples.push(s, side, x0, yEdge + h, z0, u0);
      lightAt -= STEP;
      if (lightAt <= 0) {
        lightAt = 62 + rng() * 22;
        // a cyan wash a little off the wall, over the water
        const lu = side * (hw - 1.6);
        const lx = fc.cx + fc.rx * lu;
        const lz = fc.cz + fc.rz * lu;
        const ph = rng() * 6.283;
        ctx.lights.add({
          x: lx, y: yEdge + h + 0.6, z: lz, color: CYAN, intensity: 170, distance: 38,
          pulse: (t: number) => 0.92 + 0.08 * Math.sin(t * 2.7 + ph),
        });
        stats.lights++;
      }
    }
    stats.runs++;
  };

  for (const r of RANGES) {
    const stride = r.segLen + r.gap;
    for (let s = r.s0; s < r.s1; s += stride) {
      const a = s;
      const b = Math.min(r.s1, s + r.segLen);
      // stagger: the right wall runs offset by half a stride so the two sides interleave
      addRun(a, b, -1, r.h);
      const sh = r.gap > 0 ? stride * 0.5 : 0;
      const ra = Math.min(r.s1, Math.max(r.s0, a + sh));
      const rb = Math.min(r.s1, b + sh);
      if (rb - ra > 12) addRun(ra, rb, 1, r.h);
      if (r.h2 !== undefined) {
        // a second, higher run on the opposite stagger: the dam-face / toe wall reads as a lit turbine gallery
        if (rb - ra > 12) addRun(ra, rb, -1, r.h2);
        addRun(a, b, 1, r.h2);
      }
    }
  }

  stats.triangles = idx.length / 3;
  return stats;
}

// ───────────────────────────── wall-pack floodlights ─────────────────────────────

interface FloodRange { s0: number; s1: number; step: number; h: number }

/** Low sodium floodlights bolted to the open-air concrete: the light the boats actually race through. */
const FLOODS: FloodRange[] = [
  { s0: 488, s1: 548, step: 60, h: 9.5 },
  { s0: 1340, s1: 1416, step: 38, h: 9 },
  { s0: 1450, s1: 2260, step: 84, h: 10 },
  { s0: 2300, s1: 2670, step: 56, h: 11 },
  { s0: 2890, s1: 3500, step: 58, h: 11 },
  { s0: 3540, s1: 3850, step: 62, h: 9.5 },
];

export interface WallFloodStats {
  units: number;
  lights: number;
  /** Sampled unit positions: [s, side, x, y, z, u]. */
  samples: number[];
  minClear: number;
}

const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const _b = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();

const FLOOD_TONES = ['#FF9B26', '#FFA63A', '#FF9020', '#FFAE48'] as const;

export function buildWallFloods(ctx: BuildContext, course: Course, acc: Accum): WallFloodStats {
  const rng = ctx.rng('ironvale:wallFloods');
  const stats: WallFloodStats = { units: 0, lights: 0, samples: [], minClear: Infinity };
  const fe: TrackFrame = ctx.frame(0, 0, 0);
  const fc: TrackFrame = ctx.frame(0, 0, 0);
  const keep = Math.max(0.35, ctx.q.density);
  let k = 0;
  for (const r of FLOODS) {
    for (let s = r.s0 + (r.step * 0.5); s <= r.s1; s += r.step, k++) {
      if (hashN(k * 11 + 3) > keep) continue;
      const side: -1 | 1 = k % 2 === 0 ? -1 : 1;
      ctx.frame(0, s, 0, 0, fc);
      const hw = fc.halfWidth;
      ctx.frame(0, s, side * hw, 0, fe);
      const d = wallOffset(ctx, fc, side, fe.y, r.h);
      if (d === null) continue;
      const e = Math.max(0.12, d - 0.03);
      const u = side * (hw + e);
      const x = fc.cx + fc.rx * u;
      const z = fc.cz + fc.rz * u;
      const y = fe.y + r.h;
      if (course.clearance(x, z) < 0.05) continue;
      // aim: across the channel, down and a little downstream
      const inX = -side * fc.rx;
      const inZ = -side * fc.rz;
      _f.set(inX * 0.86 + fc.tx * 0.32, -0.34, inZ * 0.86 + fc.tz * 0.32).normalize();
      basisFor(_f, _r, _u, _b);
      const g = steelB(ctx, x, z);
      // housing sunk into the wall behind the lens plane, hood on top, bracket plate
      _p.set(x - _f.x * 0.38, y - _f.y * 0.38, z - _f.z * 0.38);
      orient(_m, _p.x, _p.y, _p.z, _r, _u, _b, 1.2, 0.78, 0.78);
      g.box(_m);
      _p.set(x - _f.x * 0.2 + _u.x * 0.46, y - _f.y * 0.2 + _u.y * 0.46, z - _f.z * 0.2 + _u.z * 0.46);
      orient(_m, _p.x, _p.y, _p.z, _r, _u, _b, 1.3, 0.05, 0.6);
      g.box(_m);
      _p.set(x - _f.x * 0.8, y - _f.y * 0.8 - 0.9, z - _f.z * 0.8);
      orient(_m, _p.x, _p.y, _p.z, _r, _u, _b, 0.7, 1.4, 0.4);
      g.box(_m);
      // lens
      _p.set(x + _f.x * 0.02, y + _f.y * 0.02, z + _f.z * 0.02);
      orient(_m, _p.x, _p.y, _p.z, _r, _u, _b, 1.04, 0.66, 1);
      acc.lenses.add(_m, rng(), rng(), 8.5);
      // glare + pooled light
      const tone = FLOOD_TONES[Math.floor(rng() * FLOOD_TONES.length)]!;
      const ph = rng();
      acc.halos.add(x + _f.x * 1.0, y + _f.y * 1.0, z + _f.z * 1.0, 7.5, ph, HALO_SODIUM, 0, ...linRgb(tone, 1.1));
      const ph2 = rng() * 6.283;
      ctx.lights.add({
        x: x + _f.x * 1.8, y: y + _f.y * 1.8, z: z + _f.z * 1.8, color: tone, intensity: 400, distance: 58,
        spot: { dx: _f.x, dy: _f.y, dz: _f.z, angle: 0.42, penumbra: 0.45 }, volumetric: 0.8, // sector:lights
        pulse: (t: number) => 1 + 0.04 * Math.sin(t * 7.7 + ph2) + 0.02 * Math.sin(t * 21.1 + ph2 * 2),
      });
      stats.units++;
      stats.lights++;
      stats.minClear = Math.min(stats.minClear, e);
      stats.samples.push(s, side, x, y, z, u);
    }
  }
  return stats;
}
