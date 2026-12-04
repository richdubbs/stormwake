/**
 * FROSTMAW FJORD visibility: the lit edge markers (plan.ts says where). Caged ice lanterns on brackets from the walls and on
 * snow-footed posts along the banks, glowing buoy lines on the open water, the lit foot of every hard ice wall (one continuous
 * ribbon following the water's climbs and banks), and warm amber blaze boards on the outside of every corner. Across a hidden
 * route's doorway nothing hangs in the air: the markers stop there and a lantern stands at each jamb.
 *
 * Everything glows as geometry (emissive materials) and registers a light with the pool, so the markers also light the water and
 * the ice near the boat. No overlay, no filter, no screen effect: all of it is in the world. Lamps breathe at most 0.45 Hz.
 */
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createRng } from '../../../core/math';
import { createTrackSample } from '../../../core/types';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import { fbm3 } from '../kit/noise';
import { aimSpot } from '../kit/types';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../kit/types';
import { lite, member } from './gameplay/truss';
import { PAL, PATTERNS, Owned, TAU, groundY, mainFrame, paintAt, shared, slowPulse, worldMesh } from './kit';
import { lantern, type LanternParts } from './lantern';
import { planMarkers } from './plan';
import { sharedOf } from './secrets/kit';
import type { BlazeSite, MarkerPlan, PostSite } from './plan';
import { floeSlab } from './shapes';
import { openings, secretMouths } from './terrainStyle';

/** Light strengths (candela, the pool applies them as given). */
export const LANTERN_LIGHT = { intensity: 230, distance: 34 } as const;
/** How far out over the water a wall lamp's light source stands from its glass (m). */
const WALL_LIGHT_OUT_M = 1.4;
export const BLAZE_LIGHT = { intensity: 520, distance: 70 } as const;

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3(1, 1, 1);
const _e = new THREE.Euler();
const _m = new THREE.Matrix4();

/** True where a secret doorway is cut into the main's edge on `side`. */
export function inDoorway(s: number, side: 1 | -1, margin = 0): boolean {
  return openings().some((m) => (m.side === 0 || m.side === side) && s > m.s0 - margin && s < m.s1 + margin);
}

function colored(g: GeoBuilder, r: number, gr: number, b: number): THREE.BufferGeometry {
  const geo = g.build(false);
  const n = geo.getAttribute('position').count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { c[i * 3] = r; c[i * 3 + 1] = gr; c[i * 3 + 2] = b; }
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
}

/** A navigation buoy: a round orange float with a dark rubbing strake and a domed white shoulder, a steel cage and its roof. */
function buoyGeometry(seg: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const orange = new GeoBuilder();
  const white = new GeoBuilder();
  const steel = new GeoBuilder();
  const I = xf(0, 0, 0);
  orange.lathe(I, [0.001, -0.66, 0.46, -0.46, 0.65, -0.08, 0.63, 0.2], seg);
  steel.lathe(I, [0.63, 0.2, 0.7, 0.25, 0.62, 0.31], seg);
  white.lathe(I, [0.62, 0.31, 0.5, 0.47, 0.3, 0.57, 0.001, 0.6], seg);
  const legs = seg > 4 ? 4 : 3;
  const at = (k: number, r: number): [number, number] => [Math.cos((k / legs) * TAU + 0.4) * r, Math.sin((k / legs) * TAU + 0.4) * r];
  for (let k = 0; k < legs; k++) {
    const [x0, z0] = at(k, 0.36); const [x1, z1] = at(k, 0.21);
    member(steel, x0, 0.5, z0, x1, 1.24, z1, 0.055);
    if (seg > 4) {
      const [ax, az] = at(k, 0.29); const [bx, bz] = at(k + 1, 0.29);
      member(steel, ax, 0.78, az, bx, 0.78, bz, 0.045);
    }
  }
  steel.lathe(I, [0.001, 1.2, 0.27, 1.24, 0.17, 1.36, 0.001, 1.42], Math.max(4, seg - 1));
  parts.push(colored(orange, 0.9, 0.36, 0.07), colored(white, 0.78, 0.85, 0.9), colored(steel, 0.16, 0.2, 0.25));
  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  return merged;
}

// ───────────────────────────── posts, wall lamps, blaze boards, wall base (static kit geometry) ─────────────────────────────

function parts(ctx: BuildContext, x: number, z: number): LanternParts {
  const low = lite(ctx.quality);
  return { frame: paintAt(ctx, 'steel', x, z), glow: ctx.kit.emissive(PAL.lantern, 3.4, x, z), lite: low };
}

function buildPost(ctx: BuildContext, s: number, side: 1 | -1, wall: boolean, reason: PostSite['reason'], shellHalf: (s: number) => number | null, lightRnd: () => number): void {
  const f0 = mainFrame(ctx, s, 0, 0);
  const hw = f0.halfWidth;
  const inCave = shellHalf(s);
  let x: number; let y: number; let z: number;
  // a lamp that would hang or stand in a hidden route's water (where it runs beside or comes back into the loop) is left out
  const intrudes = (off: number, lift: number): boolean => {
    const p = mainFrame(ctx, s, side * (hw + off), lift);
    return sharedOf(ctx).clear.blockedColumn(p.x, p.z, p.y - 0.8, p.y + 0.8, 0.45, 0, s);
  };
  if (inCave === null && (wall ? intrudes(-0.55, 2.55) || intrudes(0.75, 3.3) : intrudes(2.2, 2.75) && intrudes(0.4, 2.75) && intrudes(-0.45, 2.75))) return;
  if (wall) {
    // on a bracket out of the ice wall just inside the water edge (in the cavern: out of the vault's wall, bigger)
    const u = side * (inCave !== null ? Math.max(hw - 0.55, inCave - 1.15) : hw - 0.55);
    const h = inCave !== null ? 3.1 : 2.55;
    const f = mainFrame(ctx, s, u, h);
    x = f.x; y = f.y; z = f.z;
    const r = inCave !== null ? 0.42 : 0.33;
    const back = mainFrame(ctx, s, u + side * 1.35, h + r * 2.4);
    const under = mainFrame(ctx, s, u + side * 1.3, h - 0.7);
    const arm = paintAt(ctx, 'steel', x, z);
    member(arm, x, y + r * 1.8, z, back.x, back.y, back.z, 0.14);
    if (!lite(ctx.quality)) member(arm, x, y + r * 1.8, z, under.x, under.y, under.z, 0.1);
    lantern(parts(ctx, x, z), x, y, z, r, f.yaw);
  } else {
    // a post on the bank of the open water, footed in snow (on a block of ice where the bank is still under water). Where a
    // hidden route's water lies beside the bank there, the post stands in closer, on a bare stake with nothing round its foot
    const clear = sharedOf(ctx).clear;
    const busy = (off: number): boolean => {
      const p = mainFrame(ctx, s, side * (hw + off), 0);
      return clear.blockedColumn(p.x, p.z, p.y - 0.6, p.y + 3.2, off > 1 ? 1.2 : 0.35, 0, s);
    };
    const off = !busy(2.2) ? 2.2 : !busy(0.4) ? 0.4 : -0.45;
    const f = mainFrame(ctx, s, side * (hw + off), 0);
    const gy = groundY(ctx, f.x, f.z, f.y);
    const afloat = gy < f.y - 0.15;
    const base = Math.max(gy, f.y - 0.15);
    x = f.x; z = f.z; y = base + 2.75;
    const stem = paintAt(ctx, 'steel', x, z);
    stem.cylAt(x, base - 0.4, z, 0.16, 0.1, 2.75, 4, 'none');
    if (off < 1) { /* a bare stake */ } else if (afloat) {
      const ice = ctx.kit.custom(shared(ctx).pale, x, z, false);
      floeSlab(ice, new THREE.Matrix4().makeTranslation(x, f.y - 0.3, z), 1.05, 0.62, lite(ctx.quality) ? 5 : 7, createRng((s * 97) | 0));
    } else {
      ctx.kit.custom(shared(ctx).paint('snow'), x, z, false).cylAt(x, base - 0.1, z, 0.82, 0.14, 0.52, 7, 'none');
    }
    lantern(parts(ctx, x, z), x, y, z, 0.36, f.yaw);
  }
  // on a wall lamp of the open water the source stands out from the glass, over the lane: at the glass itself it was a hand's
  // breadth off the ice bank and burnt a white blot into it
  let at: { x: number; y: number; z: number } = { x, y, z };
  if (wall && inCave === null) at = mainFrame(ctx, s, side * (hw - 0.55 - WALL_LIGHT_OUT_M), 2.75);
  ctx.lights.add({
    x: at.x, y: at.y, z: at.z, color: PAL.lantern, intensity: LANTERN_LIGHT.intensity * (wall && inCave === null ? 0.75 : 1), distance: LANTERN_LIGHT.distance,
    pulse: slowPulse(0.1, lightRnd() * TAU), volumetric: reason === 'regular' ? 0.2 : 0.3,
  });
}

/** A '>' (dir +1) or '<' in the board plane, centred `off` to the side: two bars at 45 degrees. */
function chevron(g: GeoBuilder, x: number, y: number, z: number, f: TrackFrame, dir: 1 | -1, off: number, k = 1): void {
  const reach = 1.3 * k;
  for (const arm of [1, -1] as const) {
    const cx = (off - dir * 0.1) * k;
    const roll = (dir === 1 ? -arm : arm) * (Math.PI / 4);
    // proud of the board on the side that faces the oncoming boat
    g.boxAt(x + f.rx * cx - f.tx * 0.17, y + arm * 0.44 * reach * 0.72, z + f.rz * cx - f.tz * 0.17, reach * 1.04, 0.3 * k, 0.12, f.yaw, 0, roll);
  }
}

/**
 * In the cavern a blaze board hangs from the vault on two short arms, small enough to sit wholly inside it: a board on legs
 * there was swallowed by the wall, which left a bare pole and a stay standing in the water.
 */
function buildCaveBlaze(ctx: BuildContext, site: BlazeSite, s: number, shell: number): void {
  const tun = ctx.terrain.tunnels[0]!;
  const hw = mainFrame(ctx, s, 0, 0).halfWidth;
  const k = 0.66;
  const u = site.side * (Math.min(hw, shell) - 3.4);
  const h = Math.min(5.1, tun.roofHeightAt(s, u + site.side * 1.9) - 1.5);
  const f = mainFrame(ctx, s, u, h);
  const steel = paintAt(ctx, 'steel', f.x, f.z);
  for (const o of [-1.5, 1.5]) {
    const roof = tun.roofHeightAt(s, u + o);
    member(steel, f.x + f.rx * o, f.y + 0.7, f.z + f.rz * o, f.x + f.rx * o, f.y - h + roof + 0.6, f.z + f.rz * o, 0.12);
  }
  paintAt(ctx, 'navy', f.x, f.z).boxAt(f.x, f.y, f.z, 6.3 * k, 2.5 * k, 0.2, f.yaw);
  const hot = ctx.kit.emissive(PAL.blaze, 3.2, f.x, f.z);
  for (const off of [-1.95, 0, 1.95]) chevron(hot, f.x, f.y, f.z, f, site.dir, off, k);
  const back = 34;
  ctx.lights.add({
    x: f.x - f.tx * 0.8, y: f.y + 0.4, z: f.z - f.tz * 0.8, color: PAL.blaze, intensity: BLAZE_LIGHT.intensity * 0.6, distance: BLAZE_LIGHT.distance,
    spot: aimSpot(f.x - f.tx * 0.8, f.y + 0.4, f.z - f.tz * 0.8, f.x - f.tx * back, f.y - h - 1.5, f.z - f.tz * back, 0.5, 0.45), volumetric: 0.15,
    pulse: slowPulse(0.08, site.s * 0.013),
  });
}

/**
 * Where a blaze board stands: at its planned place, unless a hidden route's water lies there (the Lock Cut runs beside the
 * harbour): then it slides along the corner, stands in closer, or goes further out, to the first place clear of every other lane.
 */
function blazeSpot(ctx: BuildContext, site: BlazeSite): { s: number; off: number } {
  const clear = sharedOf(ctx).clear;
  const first = wallAt(ctx, site.s) === 'hard' ? -1.1 : 2.6;
  for (const ds of [0, -10, 10, -20, 20]) {
    const s = site.s + ds;
    const hard = wallAt(ctx, s) === 'hard';
    // (23 m out is past the far bank of the Lock Cut where it runs against the loop)
    for (const off of [ds === 0 ? first : hard ? -1.1 : 2.6, -3.4, 9, 23, 26]) {
      const f0 = mainFrame(ctx, s, 0, 0);
      const f = mainFrame(ctx, s, site.side * (f0.halfWidth + off), 0);
      // the board is 6.6 m wide: both of its legs and its middle
      if ([-3, 0, 3].every((o) => !clear.blockedColumn(f.x + f.rx * o, f.z + f.rz * o, f.y - 1, f.y + 7, 0.5, 0, s))) return { s, off };
    }
  }
  return { s: site.s, off: first };
}

function buildBlaze(ctx: BuildContext, site: BlazeSite, shellHalf: (s: number) => number | null): void {
  const spot = blazeSpot(ctx, site);
  const cave = shellHalf(spot.s);
  if (cave !== null) { buildCaveBlaze(ctx, site, spot.s, cave); return; }
  const f0 = mainFrame(ctx, spot.s, 0, 0);
  const hw = f0.halfWidth;
  const wallHard = spot.off < 0;
  const u = site.side * (hw + spot.off);
  const f = mainFrame(ctx, spot.s, u, 0);
  const base = wallHard ? f.y : Math.max(groundY(ctx, f.x, f.z, f.y), f.y - 0.2);
  // lift the board over whatever bank or mole stands between it and a boat on the approach
  const eye = mainFrame(ctx, Math.max(0, spot.s - 55), 0, 3.5);
  let lift = 0;
  for (let t = 0.25; t < 0.93; t += 0.09) {
    const x = eye.x + (f.x - eye.x) * t; const z = eye.z + (f.z - eye.z) * t;
    const line = eye.y + (base + 4.6 - eye.y) * t;
    const g = ctx.ground.heightAt(x, z);
    if (g > -900 && g > line - 0.6) lift = Math.max(lift, (g - line + 0.9) / t);
  }
  const cy = base + 4.9 + Math.min(6, lift);
  const steel = paintAt(ctx, 'steel', f.x, f.z);
  for (const o of [-2.5, 2.5]) {
    const px = f.x + f.rx * o; const pz = f.z + f.rz * o;
    member(steel, px, base - 1, pz, px, cy, pz, 0.2);
    member(steel, px, base + 0.3, pz, px + f.tx * 1.7, base - 0.5, pz + f.tz * 1.7, 0.14);
    member(steel, px + f.tx * 1.15, base - 0.2, pz + f.tz * 1.15, px, base + 2.1, pz, 0.1);
  }
  member(steel, f.x - f.rx * 2.5, base + 1.2, f.z - f.rz * 2.5, f.x + f.rx * 2.5, cy - 1.9, f.z + f.rz * 2.5, 0.09);
  paintAt(ctx, 'navy', f.x, f.z).boxAt(f.x, cy, f.z, 6.3, 2.5, 0.22, f.yaw);
  paintAt(ctx, 'white', f.x, f.z).boxAt(f.x, cy + 1.35, f.z, 6.7, 0.24, 0.62, f.yaw);
  const hot = ctx.kit.emissive(PAL.blaze, 3.6, f.x, f.z);
  for (const off of [-1.95, 0, 1.95]) chevron(hot, f.x, cy, f.z, f, site.dir, off);
  const rim = ctx.kit.emissive(PAL.blazeHot, 2.6, f.x, f.z);
  rim.boxAt(f.x - f.tx * 0.14, cy - 1.26, f.z - f.tz * 0.14, 6.36, 0.11, 0.1, f.yaw);
  // a spot lighting the approach (down and back along the track: dy < 0) and a point glow
  const back = 34;
  ctx.lights.add({
    x: f.x, y: cy + 1.8, z: f.z, color: PAL.blaze, intensity: BLAZE_LIGHT.intensity, distance: BLAZE_LIGHT.distance,
    spot: aimSpot(f.x, cy + 1.8, f.z, f.x - f.tx * back, f.y - 1.5, f.z - f.tz * back, 0.5, 0.45), volumetric: 0.4,
    pulse: slowPulse(0.08, site.s * 0.013),
  });
}

const _smp = createTrackSample();
function wallAt(ctx: BuildContext, s: number): string {
  return ctx.spline.sampleAt(0, s, 0, _smp).wall;
}

/** Whether another channel's water lies just beyond the main edge at (s, side): the open part of a doorway. */
function openWater(ctx: BuildContext, s: number, side: 1 | -1): boolean {
  const f0 = mainFrame(ctx, s, 0, 0);
  const f = mainFrame(ctx, s, side * (f0.halfWidth + 0.5), 0.5);
  return sharedOf(ctx).clear.blockedByOthers(f.x, f.y, f.z, 1.2, 0, s);
}

/** The lit foot of the hard walls: one thin ribbon along each run, following every climb, drop and bank. */
function buildWallBase(ctx: BuildContext, plan: MarkerPlan, shellHalf: (s: number) => number | null): number {
  let n = 0;
  const seg = ctx.q.quality === 'low' ? 5 : 3.2;
  const glow = PATTERNS.wallBase;
  void glow;
  const q = createTrackSample();
  for (const run of plan.hardRuns) {
    for (const side of [-1, 1] as const) {
      let line: number[] = [];
      const flush = (): void => {
        const rows = line.length / 6;
        if (rows >= 2) {
          // columns climb, rows run along the track: the face looks across the water when `flip` matches the side
          ctx.kit.emissive(PAL.iceGlow, 1.7, line[0]!, line[2]!).grid(rows, 2, line, { flip: side < 0 });
          n += rows - 1;
        }
        line = [];
      };
      const count = Math.max(1, Math.ceil((run.s1 - run.s0) / seg));
      for (let i = 0; i <= count; i++) {
        const s = run.s0 + ((run.s1 - run.s0) * i) / count;
        if (inDoorway(s, side, 1) && openWater(ctx, s, side)) { flush(); continue; }
        ctx.spline.sampleAt(0, s, 0, q);
        const cave = shellHalf(s);
        const wob = fbm3(s * 0.17, side * 2.3, 0.7, 2) - 0.5;
        // in the cave the lit line is the water under a broken ice shelf: low, uneven, in lengths with short breaks between
        const jag = cave !== null ? fbm3(s * 0.57, side * 7.1, 3.9, 2) - 0.5 : 0;
        if (cave !== null && jag > 0.13) { flush(); continue; }
        const u = side * (cave !== null ? Math.max(q.halfWidth - 0.36, cave - 1.05) + jag * 1.3 : q.halfWidth - 0.24 + wob * 0.18);
        const lo = cave !== null ? 0.1 + Math.abs(jag) * 0.5 : 0.32 + wob * 0.16;
        for (const h of [lo, lo + (cave !== null ? 0.12 + Math.abs(wob) * 0.34 : 0.34 + Math.abs(wob) * 0.16)]) {
          const f = mainFrame(ctx, s, u, h);
          line.push(f.x, f.y, f.z);
        }
      }
      flush();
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
  // (and none rides in another channel: where the Lock Cut runs beside the main loop at its own level a buoy of the loop stood
  // in its water, sunk to the shoulder in the middle of the cut)
  const clear = sharedOf(ctx).clear;
  const sites = plan.buoys.filter((b) => {
    if (inDoorway(b.s, b.side, -6)) return false;
    const f = mainFrame(ctx, b.s, b.side * (mainFrame(ctx, b.s, 0, 0).halfWidth - 1.1), 0);
    return !(Math.abs(clear.lowestOther(f.x, f.z, 0, b.s, 1) - f.y) < 6);
  });
  const n = sites.length;
  const seg = lite(ctx.quality) ? 4 : ctx.quality === 'high' ? 7 : 9;
  const geo = owned.own(buoyGeometry(seg));
  const mat = owned.own(new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.05 }));
  mat.name = 'frostmaw:buoy';
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, n));
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = n;
  worldMesh(ctx, owned, mesh, 'frostmaw:buoys', { cull: 420 });
  // lamp: a small round light in the cage, so the line reads as a string of lights
  const lgeo = owned.own(new THREE.IcosahedronGeometry(0.17, 0));
  const lmat = owned.own(new THREE.MeshBasicNodeMaterial());
  lmat.name = 'frostmaw:buoyLamp';
  const lc = new THREE.Color(PAL.lantern);
  lmat.color = lc.multiplyScalar(2.8);
  const lamps = new THREE.InstancedMesh(lgeo, lmat, Math.max(1, n));
  lamps.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  lamps.frustumCulled = false;
  lamps.count = n;
  worldMesh(ctx, owned, lamps, 'frostmaw:buoyLamps', { cull: 520 });

  const bx = new Float32Array(n); const by = new Float32Array(n); const bz = new Float32Array(n);
  const bph = new Float32Array(n);
  const rnd = createRng(0x51a0);
  sites.forEach((b, i) => {
    const f0 = mainFrame(ctx, b.s, 0, 0);
    const f = mainFrame(ctx, b.s, b.side * (f0.halfWidth - 1.1), 0);
    bx[i] = f.x; by[i] = f.y; bz[i] = f.z; bph[i] = rnd() * TAU;
    // a light on every third buoy: the line itself lights the water beside it
    if (i % 3 === 0) {
      ctx.lights.add({
        x: f.x, y: f.y + 1.6, z: f.z, color: PAL.lantern, intensity: 170, distance: 28,
        pulse: slowPulse(0.1, bph[i]!), volumetric: 0.2,
      });
    }
  });
  const pose = (time: number): void => {
    for (let i = 0; i < n; i++) {
      const ph = bph[i]!;
      const bob = 0.16 * Math.sin(1.5 * time + ph) + 0.07 * Math.sin(2.6 * time + 1.7 * ph);
      _e.set(0.09 * Math.sin(1.2 * time + ph * 1.3), ph, 0.1 * Math.sin(1.0 * time + ph * 0.7), 'YXZ');
      _q.setFromEuler(_e);
      _p.set(bx[i]!, by[i]! + 0.3 + bob * 0.8, bz[i]!);
      _s.set(1.2, 1.2, 1.2);
      _m.compose(_p, _q, _s);
      mesh.setMatrixAt(i, _m);
      _p.y += 1.12;
      _s.set(1, 1.2, 1);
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
  for (const p of plan.posts) if (!inDoorway(p.s, p.side)) buildPost(ctx, p.s, p.side, p.kind === 'wallLamp', p.reason, shellHalf, rnd);
  // a lantern at each jamb of the doorways (the lock's jambs carry its lamp towers)
  for (const m of secretMouths()) {
    if (m.key === 'lock' || m.side === 0) continue;
    for (const s of [m.s0 - 1.5, m.s1 + 1.5]) buildPost(ctx, s, m.side, wallAt(ctx, s) === 'hard', 'squeeze', shellHalf, rnd);
  }
  for (const b of plan.blazes) buildBlaze(ctx, b, shellHalf);
  const baseStrips = buildWallBase(ctx, plan, shellHalf);
  const fleet = buildBuoys(ctx, plan, owned);
  ctx.addDynamic(fleet.part);
  ctx.addDynamic({ update() { /* static */ }, dispose() { owned.dispose(); } });
  lastStats = { posts: plan.posts.length, buoys: fleet.count, blazes: plan.blazes.length, baseStrips };
};
