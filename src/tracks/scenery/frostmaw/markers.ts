/**
 * FROSTMAW FJORD visibility: the lit edge markers (plan.ts says where). Cyan ice-lantern posts and wall lamps on both edges, glowing
 * buoy lines on the open water, the lit foot of every hard ice wall, and warm amber blaze boards on the outside of every corner.
 *
 * Everything glows as geometry (emissive materials) and registers a light with the pool, so the markers also light the water and
 * the ice near the boat. No overlay, no filter, no screen effect: all of it is in the world. Lamps breathe at most 0.45 Hz.
 */
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createRng } from '../../../core/math';
import { createTrackSample } from '../../../core/types';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import { aimSpot } from '../kit/types';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../kit/types';
import { PAL, PATTERNS, Owned, TAU, groundY, mainFrame, slowPulse, worldMesh } from './kit';
import { planMarkers } from './plan';
import type { BlazeSite, MarkerPlan, PostSite } from './plan';

/** Light strengths (candela, the pool applies them as given). */
export const LANTERN_LIGHT = { intensity: 230, distance: 34 } as const;
export const BLAZE_LIGHT = { intensity: 520, distance: 70 } as const;

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3(1, 1, 1);
const _e = new THREE.Euler();
const _m = new THREE.Matrix4();

function colored(g: GeoBuilder, r: number, gr: number, b: number): THREE.BufferGeometry {
  const geo = g.build(false);
  const n = geo.getAttribute('position').count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { c[i * 3] = r; c[i * 3 + 1] = gr; c[i * 3 + 2] = b; }
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
}

function buoyGeometry(seg: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const white = new GeoBuilder();
  const orange = new GeoBuilder();
  const I = xf(0, 0, 0);
  white.lathe(I, [0.001, -0.6, 0.55, -0.1, 0.5, 0.35], seg);
  orange.lathe(I, [0.5, 0.35, 0.34, 0.7, 0.001, 0.9], seg);
  orange.cyl(xf(0, 1.15, 0), 0.05, 0.05, 0.7, 4, 'none');
  parts.push(colored(white, 0.82, 0.88, 0.92), colored(orange, 1.0, 0.45, 0.1));
  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  return merged;
}

// ───────────────────────────── posts, wall lamps, blaze boards, wall base (static kit geometry) ─────────────────────────────

function buildPost(ctx: BuildContext, site: PostSite, shellHalf: (s: number) => number | null, lightRnd: () => number): void {
  const f0 = mainFrame(ctx, site.s, 0, 0);
  const hw = f0.halfWidth;
  const inCave = shellHalf(site.s);
  let x: number; let y: number; let z: number; let yaw: number;
  if (site.kind === 'wallLamp') {
    // on the ice wall just inside the water edge (in the cavern: on the shell wall, bigger)
    const u = site.side * (inCave !== null ? Math.max(hw - 0.4, inCave - 1.0) : hw - 0.45);
    const h = inCave !== null ? 3.1 : 2.5;
    const f = mainFrame(ctx, site.s, u, h);
    x = f.x; y = f.y; z = f.z; yaw = f.yaw;
    const r = inCave !== null ? 0.5 : 0.4;
    const arm = ctx.kit.surface('paintedSteel', x, z, false);
    arm.boxAt(x + f.rx * site.side * 0.25, y, z + f.rz * site.side * 0.25, 0.16, 0.16, 0.5, yaw + Math.PI / 2);
    ctx.kit.emissive(PAL.lantern, 3.4, x, z).sphereAt(x, y, z, r, r * 1.15, r, 7, 5);
    ctx.kit.emissive(PAL.lanternCore, 5, x, z).sphereAt(x, y, z, r * 0.45, r * 0.5, r * 0.45, 5, 3);
  } else {
    // a post on the bank of the open water: 2 m outside the edge, standing on the terrain
    const u = site.side * (hw + 2.2);
    const f = mainFrame(ctx, site.s, u, 0);
    const gy = groundY(ctx, f.x, f.z, f.y);
    const base = Math.max(gy, f.y - 0.2);
    x = f.x; z = f.z; yaw = f.yaw; y = base + 2.9;
    ctx.kit.surface('paintedSteel', x, z, false).cylAt(x, base, z, 0.13, 0.09, 2.6, 6);
    ctx.kit.emissive(PAL.lantern, 3.4, x, z).sphereAt(x, y, z, 0.42, 0.5, 0.42, 7, 5);
    ctx.kit.emissive(PAL.lanternCore, 5, x, z).sphereAt(x, y, z, 0.2, 0.24, 0.2, 5, 3);
    ctx.kit.surface('paintedSteel', x, z, false).cylAt(x, y + 0.5, z, 0.0, 0.34, 0.3, 6, 'bottom');
  }
  ctx.lights.add({
    x, y, z, color: PAL.lantern, intensity: LANTERN_LIGHT.intensity, distance: LANTERN_LIGHT.distance,
    pulse: slowPulse(0.1, lightRnd() * TAU), volumetric: site.reason === 'regular' ? 0.35 : 0.5,
  });
  void yaw;
}

function chevron(g: GeoBuilder, x: number, y: number, z: number, f: TrackFrame, dir: 1 | -1, off: number, scale: number): void {
  // a '>' (dir +1) or '<' in the board plane, apex `off` to the side: two bars at 45 degrees. Local X = right, +Z faces the boat.
  const reach = 0.95 * scale;
  const ax = (off + 0.55 * scale * dir);
  for (const arm of [1, -1] as const) {
    const cx = ax - dir * 0.5 * reach;
    const cy = arm * 0.5 * reach;
    const roll = (dir === 1 ? -arm : arm) * (Math.PI / 4);
    const px = x + f.rx * cx;
    const pz = z + f.rz * cx;
    g.boxAt(px, y + cy, pz, 1.45 * scale, 0.46 * scale, 0.32, f.yaw, 0, roll);
  }
}

function buildBlaze(ctx: BuildContext, site: BlazeSite): void {
  const f0 = mainFrame(ctx, site.s, 0, 0);
  const hw = f0.halfWidth;
  const wallHard = wallAt(ctx, site.s) === 'hard';
  const u = site.side * (wallHard ? hw - 0.9 : hw + 2.4);
  const f = mainFrame(ctx, site.s, u, 0);
  const gy = wallHard ? f.y : Math.max(groundY(ctx, f.x, f.z, f.y), f.y - 0.2);
  const base = gy;
  const cy = base + 3.6 + 1.4;
  // two posts, a dark board, two stacked chevrons of warm emissive bars and a hot rim
  const steel = ctx.kit.surface('paintedSteel', f.x, f.z, false);
  for (const o of [-1.7, 1.7]) steel.cylAt(f.x + f.rx * o, base, f.z + f.rz * o, 0.09, 0.09, 3.7, 5);
  steel.boxAt(f.x, cy, f.z, 4.4, 2.8, 0.22, f.yaw);
  const hot = ctx.kit.emissive(PAL.blaze, 3.6, f.x, f.z);
  chevron(hot, f.x, cy + 0.62, f.z, f, site.dir, -0.6, 0.62);
  chevron(hot, f.x, cy - 0.7, f.z, f, site.dir, -0.6, 0.62);
  const rim = ctx.kit.emissive(PAL.blazeHot, 2.6, f.x, f.z);
  rim.boxAt(f.x, cy + 1.46, f.z, 4.5, 0.12, 0.3, f.yaw);
  rim.boxAt(f.x, cy - 1.46, f.z, 4.5, 0.12, 0.3, f.yaw);
  // a spot lighting the approach (down and back along the track: dy < 0) and a point glow
  const back = 34;
  ctx.lights.add({
    x: f.x, y: cy + 1.8, z: f.z, color: PAL.blaze, intensity: BLAZE_LIGHT.intensity, distance: BLAZE_LIGHT.distance,
    spot: aimSpot(f.x, cy + 1.8, f.z, f.x - f.tx * back, f.y - 1.5, f.z - f.tz * back, 0.5, 0.45), volumetric: 0.6,
    pulse: slowPulse(0.08, site.s * 0.013),
  });
}

const _smp = createTrackSample();
function wallAt(ctx: BuildContext, s: number): string {
  return ctx.spline.sampleAt(0, s, 0, _smp).wall;
}

function buildWallBase(ctx: BuildContext, plan: MarkerPlan, shellHalf: (s: number) => number | null): number {
  let n = 0;
  const seg = 6;
  const glow = PATTERNS.wallBase;
  void glow;
  for (const run of plan.hardRuns) {
    for (let s = run.s0 + seg / 2; s < run.s1; s += seg) {
      for (const side of [-1, 1] as const) {
        const f0 = mainFrame(ctx, s, 0, 0);
        const cave = shellHalf(s);
        const u = side * (cave !== null ? Math.max(f0.halfWidth - 0.2, cave - 0.9) : f0.halfWidth - 0.3);
        const f = mainFrame(ctx, s, u, 0.55);
        ctx.kit.emissive(PAL.iceGlow, 1.7, f.x, f.z).boxAt(f.x, f.y, f.z, 0.26, 0.5, seg + 0.2, f.yaw);
        n++;
      }
    }
  }
  return n;
}

// ───────────────────────────── buoys (instanced, bobbing) ─────────────────────────────

interface BuoyFleet {
  part: DynamicPart;
  count: number;
}

function buildBuoys(ctx: BuildContext, plan: MarkerPlan, owned: Owned): BuoyFleet {
  const n = plan.buoys.length;
  const seg = ctx.quality === 'low' ? 4 : ctx.quality === 'medium' ? 5 : 6;
  const geo = owned.own(buoyGeometry(seg));
  const mat = owned.own(new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.05 }));
  mat.name = 'frostmaw:buoy';
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, n));
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = n;
  worldMesh(ctx, owned, mesh, 'frostmaw:buoys', { cull: 420 });
  // lamp: a small bright cap on top, so the line reads as a string of lights
  const lg = new GeoBuilder();
  lg.sphereAt(0, 0, 0, 0.3, 0.32, 0.3, 5, 3);
  const lgeo = owned.own(lg.build(false));
  const lmat = owned.own(new THREE.MeshBasicNodeMaterial());
  lmat.name = 'frostmaw:buoyLamp';
  const lc = new THREE.Color(PAL.lantern);
  lmat.color = lc.multiplyScalar(2.6);
  const lamps = new THREE.InstancedMesh(lgeo, lmat, Math.max(1, n));
  lamps.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  lamps.frustumCulled = false;
  lamps.count = n;
  worldMesh(ctx, owned, lamps, 'frostmaw:buoyLamps', { cull: 520 });

  const bx = new Float32Array(n); const by = new Float32Array(n); const bz = new Float32Array(n);
  const bph = new Float32Array(n); const bs = new Float32Array(n);
  const rnd = createRng(0x51a0);
  plan.buoys.forEach((b, i) => {
    const f0 = mainFrame(ctx, b.s, 0, 0);
    const f = mainFrame(ctx, b.s, b.side * (f0.halfWidth - 1.1), 0);
    bx[i] = f.x; by[i] = f.y; bz[i] = f.z; bph[i] = rnd() * TAU; bs[i] = b.s;
    // a light on every third buoy: the line itself lights the water beside it
    if (i % 3 === 0) {
      ctx.lights.add({
        x: f.x, y: f.y + 1.6, z: f.z, color: PAL.lantern, intensity: 170, distance: 28,
        pulse: slowPulse(0.1, bph[i]!), volumetric: 0.3,
      });
    }
  });
  const pose = (time: number): void => {
    for (let i = 0; i < n; i++) {
      const ph = bph[i]!;
      const bob = 0.16 * Math.sin(1.5 * time + ph) + 0.07 * Math.sin(2.6 * time + 1.7 * ph);
      _e.set(0.09 * Math.sin(1.2 * time + ph * 1.3), ph, 0.1 * Math.sin(1.0 * time + ph * 0.7), 'YXZ');
      _q.setFromEuler(_e);
      _p.set(bx[i]!, by[i]! + 0.1 + bob, bz[i]!);
      _s.set(1.25, 1.25, 1.25);
      _m.compose(_p, _q, _s);
      mesh.setMatrixAt(i, _m);
      _p.y += 1.35;
      _s.set(1, 1, 1);
      _m.compose(_p, _q, _s);
      lamps.setMatrixAt(i, _m);
    }
    mesh.instanceMatrix.needsUpdate = true;
    lamps.instanceMatrix.needsUpdate = true;
  };
  pose(0);
  let acc = 0;
  const part: DynamicPart = {
    update(dt, time) {
      acc += dt;
      if (acc < 1 / 30) return; // the sway is slow: 30 Hz is plenty
      acc = 0;
      pose(time);
    },
    dispose() { /* owned */ },
  };
  return { part, count: n };
}

// ───────────────────────────── the module ─────────────────────────────

/** What the module built (read by the tests through the plan; counts here for reports). */
export interface MarkerStats { posts: number; buoys: number; blazes: number; baseStrips: number }
let lastStats: MarkerStats = { posts: 0, buoys: 0, blazes: 0, baseStrips: 0 };
export const markerStats = (): MarkerStats => lastStats;

export const buildFrostmawMarkers: SceneryModule = (ctx) => {
  const plan = planMarkers(ctx.spline);
  const owned = new Owned();
  const tunnel = ctx.terrain.tunnels[0];
  const def = tunnel?.def;
  const shellHalf = (s: number): number | null => (tunnel && def && def.branch === 0 && s >= def.s0 - 4 && s <= def.s1 + 4 ? tunnel.halfWidthAt(s) : null);
  const rnd = ctx.rng('markers:phase');
  for (const p of plan.posts) buildPost(ctx, p, shellHalf, rnd);
  for (const b of plan.blazes) buildBlaze(ctx, b);
  const baseStrips = buildWallBase(ctx, plan, shellHalf);
  const fleet = buildBuoys(ctx, plan, owned);
  ctx.addDynamic(fleet.part);
  ctx.addDynamic({ update() { /* static */ }, dispose() { owned.dispose(); } });
  lastStats = { posts: plan.posts.length, buoys: fleet.count, blazes: plan.blazes.length, baseStrips };
};
