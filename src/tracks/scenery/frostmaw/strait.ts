/**
 * Icebreaker Strait (s 2011-2481): the nuclear icebreaker as the course's big readable landmark (a red-orange and black hull standing
 * on the layout's barge row along the left wall, lit bridge, floodlit decks, two soft searchlight beams), the lantern posts that
 * mark the lips of its 4 m bow wave and 3 m stern wake (the heaped water over the two reef ramps is gameplay/ramps.ts), broken
 * foam for her wash that rides the swell, cleaved ice floes drifting at the edges, and the brash ice of the layout's raft
 * destructibles: an ice skin that bursts into shards when the raft is smashed.
 * Every position comes from the layout (ramps, obstacles, destructibles), not from constants here.
 */
import * as THREE from 'three/webgpu';
import type { WorldState } from '../../../core/contracts';
import type { RampDef } from '../../../core/types';
import { createRampPose, type RampPose } from '../../ramps';
import { GeoBuilder } from '../kit/GeoBuilder';
import { FloatSet } from '../dynamic/floating';
import { LFrame } from '../dynamic/propGeo';
import { aimSpot } from '../kit/types';
import type { BuildContext, DynamicPart, SceneryModule } from '../kit/types';
import { PAL, PATTERNS, Owned, TAU, mainFrame, paintAt, shared, smooth01, worldMesh } from './kit';
import { lantern } from './lantern';
import { floeSlab, shard } from './shapes';
import { lamp } from './props';
import { buildShip, type WaterlinePoint } from './ship';
import { funnelSteam } from './shipSteam';
import { T, type Node } from '../../../rendering/vfx/tsl';

export const STRAIT_RANGE: readonly [number, number] = [2015, 2475];

// ───────────────────────────── foam ribbons ─────────────────────────────

/**
 * Wash foam: broken patches of fine bubbles in water-blue grey, thinning to nothing, dense and soft only where the vertex
 * density is high (hard against the stem and the stern). `aFoam` = metres across the ribbon, metres along it, density 0..1.
 */
function foamMaterial(ctx: BuildContext): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'frostmaw:wakeFoam';
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  m.polygonOffset = true;
  m.polygonOffsetFactor = -2;
  const at: Node = T.attribute('aFoam', 'vec3');
  const t: Node = ctx.fx.time as unknown as Node;
  const f = PATTERNS.wakeFoam;
  const p: Node = T.positionWorld;
  const density: Node = at.z;
  // broad patches that slide aft, one registered period apart, over ragged clots and bubbles that lie still on the water
  const along: Node = at.y.sub(t.mul(f.scrollMps));
  const patch: Node = T.mx_noise_float(T.vec3(at.x.mul(0.46), along.mul(4 / f.periodM), 3.0));
  const clot: Node = T.mx_noise_float(T.vec3(p.x.mul(0.95), p.z.mul(0.95), 11.0));
  const fine: Node = T.mx_noise_float(T.vec3(p.x.mul(2.7), p.z.mul(2.7), 1.0));
  const bubble: Node = T.mx_noise_float(T.vec3(p.x.mul(6.1).add(fine.mul(1.6)), p.z.mul(6.1).sub(clot.mul(1.4)), 5.0));
  const field: Node = patch.mul(0.62).add(clot.mul(0.52)).add(fine.mul(0.28));
  const threshold: Node = T.float(0.46).sub(density.mul(1.06));
  const body: Node = T.smoothstep(threshold, threshold.add(0.44), field);
  const grain: Node = T.smoothstep(-0.3, 0.3, bubble.add(fine.mul(0.32)).add(density.sub(0.6).mul(0.75)));
  const alpha: Node = body.mul(T.mix(T.float(0.42), T.float(1), grain)).mul(T.smoothstep(0.0, 0.2, density));
  const white: Node = T.smoothstep(0.08, 0.95, body.mul(grain).mul(density.mul(0.6).add(0.4)).add(fine.mul(0.2)));
  m.colorNode = T.mix(T.vec3(0.19, 0.35, 0.5), T.vec3(0.52, 0.66, 0.77), white);
  m.opacityNode = T.clamp(alpha.mul(f.contrast).mul(0.7), 0, 0.46);
  return m;
}

/** One vertex of a foam ribbon: where it lies, its lift over the swell, metres across, and how thick the foam is there. */
interface FoamPoint { x: number; z: number; lift: number; across: number; density: number }

/** A ribbon from rows of equal length, laid on the water. */
function ribbon(rows: ReadonlyArray<readonly FoamPoint[]>, water: number): { geometry: THREE.BufferGeometry; points: FoamPoint[] } {
  const cols = rows[0]!.length;
  const points = rows.flat();
  const pos = new Float32Array(points.length * 3);
  const foam = new Float32Array(points.length * 3);
  const idx: number[] = [];
  let run = 0;
  const mid = Math.floor(cols / 2);
  rows.forEach((row, i) => {
    if (i > 0) run += Math.hypot(row[mid]!.x - rows[i - 1]![mid]!.x, row[mid]!.z - rows[i - 1]![mid]!.z);
    row.forEach((q, j) => {
      const k = i * cols + j;
      pos.set([q.x, water + q.lift, q.z], k * 3);
      foam.set([q.across, run, q.density], k * 3);
      if (i + 1 < rows.length && j + 1 < cols) idx.push(k, k + 1, k + cols, k + 1, k + cols + 1, k + cols);
    });
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('aFoam', new THREE.BufferAttribute(foam, 3));
  geometry.setIndex(idx);
  geometry.computeBoundingSphere();
  return { geometry, points };
}

/** An arm of wake running from `a` along (dx, dz): `thick(k)` is the foam's density from its root (k = 0) to its end. */
function arm(
  a: { x: number; z: number }, dx: number, dz: number, len: number, w0: number, w1: number, thick: (k: number) => number,
): FoamPoint[][] {
  const l = Math.hypot(dx, dz) || 1;
  const ux = dx / l; const uz = dz / l;
  const n = Math.max(6, Math.round(len / 2.4));
  const rows: FoamPoint[][] = [];
  for (let i = 0; i <= n; i++) {
    const k = i / n;
    const hw = (w0 + (w1 - w0) * k) / 2;
    const wander = (Math.sin(k * 19 + len) * 0.7 + Math.sin(k * 43 + w0) * 0.35) * Math.min(1, k * 4);
    rows.push([-1, -0.55, 0, 0.55, 1].map((f): FoamPoint => {
      const across = f * hw + wander;
      const side = Math.max(0, 1 - f * f);
      return {
        x: a.x + ux * len * k - uz * across, z: a.z + uz * len * k + ux * across, lift: 0.1, across,
        density: thick(k) * Math.pow(side, 0.75) * (i === n ? 0 : 1),
      };
    }));
  }
  return rows;
}

/** The wash along the plating: it climbs a little way up the hull in a ragged line and spreads thinning onto the water. */
function collar(line: ReadonlyArray<WaterlinePoint>, rnd: () => number): FoamPoint[][] {
  const fine: WaterlinePoint[] = [];
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!; const b = line[i + 1]!;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 1.7));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      fine.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, nx: a.nx + (b.nx - a.nx) * t, nz: a.nz + (b.nz - a.nz) * t });
    }
  }
  fine.push(line[line.length - 1]!);
  return fine.map((q, i): FoamPoint[] => {
    const k = i / (fine.length - 1);
    // thick at the stem, where she shoulders the sea aside, a thin broken line along the sides, gathering again at the quarter
    const body = 0.34 + 0.62 * (1 - smooth01(k / 0.2)) + 0.3 * smooth01((k - 0.84) / 0.16);
    const surge = 0.75 + rnd() * 0.5;
    const at = (off: number, lift: number, share: number): FoamPoint => ({
      x: q.x + q.nx * off, z: q.z + q.nz * off, lift, across: off, density: Math.min(1, body * share * surge),
    });
    const climb = 0.14 + rnd() * rnd() * 0.34 * (1.4 - k);
    return [at(-0.12, climb, 0.86), at(0.42, 0.11, 1), at(1.2, 0.09, 0.55), at(2.5, 0.08, 0)];
  });
}

// ───────────────────────────── the lips of the wake swells over the reef ramps ─────────────────────────────

function swell(ctx: BuildContext, def: RampDef, rnd: () => number): { lipX: number; lipY: number; lipZ: number } {
  const pose = createRampPose(def, ctx.spline);
  const yaw = Math.atan2(-pose.fx, -pose.fz);
  const F = new LFrame(pose.x, pose.y, pose.z, yaw);
  const W = def.width; const L = def.length; const H = def.height;
  // (the heaped water and its foam are the course's reef ramp visuals, gameplay/ramps.ts: here only the posts that mark the lip)
  const lip = F.point(0, H + 0.12, -L / 2, new THREE.Vector3());
  // (well outside the way up, below the lip and soft: the chase camera passes this lip at their height, and a bright lamp at
  // arm's length bloomed across the whole view)
  for (const side of [-1, 1]) {
    const e = F.point(side * (W / 2 + 2.5), H * 0.5 + 0.5, -L / 2 + 0.6, new THREE.Vector3());
    paintAt(ctx, 'steel', e.x, e.z).cyl(F.m(side * (W / 2 + 2.5), -1, -L / 2 + 0.6), 0.16, 0.1, H * 0.5 + 1.2, 5, 'none');
    lantern({ frame: paintAt(ctx, 'steel', e.x, e.z), glow: ctx.kit.emissive(PAL.lantern, 1.5, e.x, e.z) }, e.x, e.y, e.z, 0.27);
    lamp(ctx, e.x, e.y, e.z, PAL.lantern, 70, 28, rnd);
  }
  return { lipX: lip.x, lipY: lip.y, lipZ: lip.z };
}

// ───────────────────────────── floes and brash ─────────────────────────────

/** One broken floe of radius ~1 and thickness ~1 about its middle: a ragged slab with snow heaped on it and pressed-up edges. */
function floeGeometry(ctx: BuildContext): THREE.BufferGeometry {
  const rnd = ctx.rng('strait:floe');
  const g = new GeoBuilder();
  floeSlab(g, new THREE.Matrix4().makeTranslation(0, -0.46, 0), 0.96, 0.82, 12, rnd);
  floeSlab(g, new THREE.Matrix4().makeTranslation(0.14, 0.34, -0.1), 0.5, 0.26, 8, rnd);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + rnd();
    shard(g, new THREE.Matrix4().compose(new THREE.Vector3(Math.cos(a) * 0.72, 0.18, Math.sin(a) * 0.72), new THREE.Quaternion().setFromEuler(new THREE.Euler((rnd() - 0.5) * 0.9, rnd() * 6, (rnd() - 0.5) * 0.9)), new THREE.Vector3(1, 1, 1)),
      0.13, 0.05, 0.3 + rnd() * 0.45, 4, rnd, 0.3, 1);
  }
  return g.build(false);
}

/** A tumbled lump of brash ice, radius ~1. */
function brashGeometry(ctx: BuildContext): THREE.BufferGeometry {
  const rnd = ctx.rng('strait:brash');
  const g = new GeoBuilder();
  floeSlab(g, new THREE.Matrix4().makeTranslation(0, -0.45, 0), 0.95, 0.8, 6, rnd);
  return g.build(false);
}

/** `n` numbers the sites drawn, those left out for a ramp counted too: the rest keep their shape and their bob. */
interface FloeSite { x: number; y: number; z: number; yaw: number; r: number; th: number; s: number; u: number; n: number }

/** True when a floe of radius `r` at (x, z) would overlap the footprint of a layout ramp: a floe drawn over a ramp's deck is a phantom (no collider). */
function overRamp(poses: readonly RampPose[], x: number, z: number, r: number): boolean {
  for (const p of poses) {
    const dx = x - p.x; const dz = z - p.z;
    if (Math.abs(dx * p.fx + dz * p.fz) < p.def.length / 2 + r + 0.5 && Math.abs(dx * p.rx + dz * p.rz) < p.def.width / 2 + r + 0.5) return true;
  }
  return false;
}

function floeSites(ctx: BuildContext, rnd: () => number, shipFrom: number, shipTo: number): FloeSite[] {
  const out: FloeSite[] = [];
  const density = ctx.q.density;
  const poses = ctx.layout.ramps.map((def) => createRampPose(def, ctx.spline));
  let n = 0;
  for (let s = STRAIT_RANGE[0]; s < STRAIT_RANGE[1]; s += 11 / density) {
    for (const side of [-1, 1] as const) {
      if (rnd() < 0.45) continue;
      const f0 = mainFrame(ctx, s, 0, 0);
      const wide = f0.halfWidth;
      if (side === -1 && s > shipFrom - 12 && s < shipTo + 12) continue;
      const u = side * (wide - 5 - rnd() * 11);
      const f = mainFrame(ctx, s + (rnd() - 0.5) * 6, u, 0);
      const site: FloeSite = { x: f.x, y: f0.cy, z: f.z, yaw: rnd() * TAU, r: 3 + rnd() * 7.5, th: 0.9 + rnd() * 0.9, s, u, n: n++ };
      if (!overRamp(poses, site.x, site.z, site.r)) out.push(site); // the random draws above are unchanged, so every other floe stays where it was
    }
  }
  return out;
}

interface Chunk { lx: number; ly: number; lz: number; sx: number; sy: number; sz: number; yaw: number; vx: number; vy: number; vz: number; spin: number }
interface RaftState { index: number; def: { s: number; u: number; width: number; depth: number; height: number }; x: number; y: number; z: number; yaw: number; chunks: Chunk[]; goneAt: number; first: number }

const BURST_S = 2.6;

export const buildFrostmawStrait: SceneryModule = (ctx) => {
  const owned = new Owned();
  const rnd = ctx.rng('strait');
  const parts: DynamicPart[] = [];

  // the icebreaker stands on the layout's barge row
  const barges = ctx.layout.obstacles.filter((o) => o.kind === 'barge' && !o.catastrophe);
  let shipFrom = 0; let shipTo = 0;
  if (barges.length > 0) {
    const sMin = Math.min(...barges.map((o) => o.s)); const sMax = Math.max(...barges.map((o) => o.s));
    const R = Math.max(...barges.map((o) => o.radius));
    const uMean = barges.reduce((a, o) => a + o.u, 0) / barges.length;
    shipFrom = sMin - R - 6; shipTo = sMax + R + 6;
    // where the two wing searchlights are trained: the port one far out over the lane ahead, the starboard one up onto the
    // ice wall beyond the bow; neither shaft crosses her own decks
    const aims = [mainFrame(ctx, shipFrom - 95, 5, 7), mainFrame(ctx, shipFrom - 72, uMean - 19, 17)];
    const ship = buildShip(ctx, {
      s: (shipFrom + shipTo) / 2, u: uMean, length: shipTo - shipFrom, beam: Math.max(16, 2 * R + 5), deck: 10.5, draft: 8, heading: -1, nuclear: true, salt: 'strait:ship',
      name: 'YMIR', searchTargets: aims,
      row: barges.map((o) => { const f = mainFrame(ctx, o.s, o.u, 0); return { x: f.x, z: f.z, r: o.radius }; }),
    });
    // searchlight beams: two soft narrow cones from the bridge wings, fading in clear of the ship
    ship.wings.forEach((w, k) => {
      const beam = ctx.fx.beam({ radiusBottom: 0.5, radiusTop: 2.1, height: 84, color: '#dff4ff', intensity: 0.12, flicker: 0 });
      const aim = aims[k]!;
      const dir = new THREE.Vector3(aim.x - w.x, aim.y - w.y, aim.z - w.z).normalize();
      beam.position.set(w.x, w.y, w.z).addScaledVector(dir, 13);
      beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      worldMesh(ctx, owned, beam, `frostmaw:searchBeam${k}`, { cull: 520 });
    });
    // funnel steam, leaning away aft and toward the wall
    const abeam = mainFrame(ctx, (shipFrom + shipTo) / 2, 0, 0);
    funnelSteam(ctx, owned, ship.funnelTop, { x: -ship.fwd.x - abeam.rx * 0.45, z: -ship.fwd.z - abeam.rz * 0.45 });
    // foam: the churn at the stem and the arm of the bow wash toward the lane and its ramp, the stern's trail, and the wash
    // along the plating; every ribbon rides the swell
    const mid = (shipFrom + shipTo) / 2;
    const water = mainFrame(ctx, mid, 0, 0).cy;
    const mat = owned.own(foamMaterial(ctx));
    // the wash draws its own random numbers: taken from the strait's, they would reshuffle the floes placed further down
    const wake = ctx.rng('strait:wake');
    const bowSide = mainFrame(ctx, shipFrom, 0, 0);
    const rx = bowSide.rx; const rz = bowSide.rz;
    const f = ship.fwd;
    const wash: Array<[string, FoamPoint[][]]> = [
      ['bow', [
        ...arm(ship.bow, f.x * 0.78 + rx * 0.62, f.z * 0.78 + rz * 0.62, 56, 2.8, 7.5, (k) => (k < 0.06 ? 0.94 : 0.7 * (1 - k) ** 1.35 + 0.05)),
      ]],
      ['churn', arm({ x: ship.bow.x - f.x * 1.5, z: ship.bow.z - f.z * 1.5 }, f.x, f.z, 10, 7.5, 8.5, (k) => 0.98 * (1 - k * k * 0.75))],
      ['stern', arm(ship.stern, -f.x * 0.93 + rx * 0.37, -f.z * 0.93 + rz * 0.37, 60, 5.5, 12.5, (k) => (k < 0.09 ? 1 : 0.7 * (1 - k) ** 1.6 + 0.04))],
      ['stern2', arm(ship.stern, -f.x * 0.98 + rx * 0.14, -f.z * 0.98 + rz * 0.14, 34, 3, 7, (k) => 0.56 * (1 - k) ** 1.2)],
      ['port', collar(ship.waterline.port, wake)],
      ['starboard', collar(ship.waterline.starboard, wake)],
    ];
    const laid = wash.map(([name, rows]) => {
      const r = ribbon(rows, water);
      const mesh = new THREE.Mesh(r.geometry, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      worldMesh(ctx, owned, mesh, `frostmaw:wakeFoam:${name}`, { cull: name === 'port' || name === 'starboard' ? 500 : 700 });
      return r;
    });
    const ride = new FloatSet(ctx, laid.reduce((a, r) => a + r.points.length, 0));
    let n = 0;
    for (const r of laid) for (const q of r.points) ride.set(n++, { branch: 0, s: mid, u: uMean }, q.x, water, q.z);
    const settle = (time: number): void => {
      let i = 0;
      for (const r of laid) {
        const pos = r.geometry.getAttribute('position') as THREE.BufferAttribute;
        r.points.forEach((q, k) => pos.setY(k, water + q.lift + Math.max(-0.8, Math.min(0.8, ride.clamped(i++, time)))));
        pos.needsUpdate = true;
      }
    };
    settle(0);
    let due = 1;
    parts.push({
      update(dt, time) { due += dt; if (due < 1 / 30) return; due = 0; settle(time); },
      dispose() { /* owned */ },
    });
    // a stern floodlight over the churn
    lamp(ctx, ship.stern.x, ship.stern.y + 9, ship.stern.z, PAL.work, 600, 70, rnd, {
      spot: aimSpot(ship.stern.x, ship.stern.y + 9, ship.stern.z, ship.stern.x - ship.fwd.x * 30 + rx * 8, ship.stern.y, ship.stern.z - ship.fwd.z * 30 + rz * 8, 0.6, 0.5), volumetric: 0.7,
    });
  }

  // the wake swells over every reef ramp of the main loop
  ctx.layout.ramps.forEach((def) => { if (def.kind === 'reef' && !def.catastrophe && def.branch === 0) swell(ctx, def, rnd); });

  // cleaved floes at the edges (instanced, bobbing on the swell)
  const floes = floeSites(ctx, rnd, shipFrom, shipTo);
  if (floes.length > 0) {
    const geo = owned.own(floeGeometry(ctx));
    const mesh = new THREE.InstancedMesh(geo, shared(ctx).pale, floes.length);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    worldMesh(ctx, owned, mesh, 'frostmaw:floes', { cull: 520 });
    const fl = new FloatSet(ctx, floes.length);
    floes.forEach((f, i) => fl.set(i, { branch: 0, s: f.s, u: f.u }, f.x, f.y, f.z));
    const q = new THREE.Quaternion(); const e = new THREE.Euler(); const p = new THREE.Vector3(); const sc = new THREE.Vector3(); const m = new THREE.Matrix4();
    let acc = 1;
    const pose = (time: number): void => {
      floes.forEach((f, i) => {
        e.set(0.03 * Math.sin(time * 0.6 + f.n), f.yaw, 0.03 * Math.cos(time * 0.5 + f.n * 1.7), 'YXZ');
        q.setFromEuler(e);
        p.set(f.x, f.y + fl.clamped(i, time) + f.th * 0.18, f.z);
        sc.set(f.r, f.th, f.r * (0.7 + 0.25 * Math.sin(f.n * 2.3)));
        mesh.setMatrixAt(i, m.compose(p, q, sc));
      });
      mesh.instanceMatrix.needsUpdate = true;
    };
    pose(0);
    parts.push({
      update(dt, time) { acc += dt; if (acc < 1 / 20) return; acc = 0; pose(time); },
      dispose() { /* owned */ },
    });
  }

  // brash ice skins on the raft destructibles: they shatter when the raft is destroyed
  const rafts: RaftState[] = [];
  ctx.layout.destructibles.forEach((d, index) => {
    if (d.kind !== 'raft') return;
    const f = ctx.frame(d.branch, d.s, d.u, d.h ?? 0);
    const r = ctx.rng(`brash:${index}`);
    const chunks: Chunk[] = [];
    const n = Math.max(7, Math.round(13 * Math.max(0.6, ctx.q.density)));
    for (let k = 0; k < n; k++) {
      const lx = (r() - 0.5) * d.width * 0.86; const lz = (r() - 0.5) * d.depth * 0.86;
      const sz = 0.9 + r() * 1.6;
      const ang = r() * TAU;
      chunks.push({
        lx, ly: 0.25 + r() * d.height * 0.55, lz, sx: sz, sy: 0.45 + r() * 0.6, sz: sz * (0.7 + r() * 0.5), yaw: r() * TAU,
        vx: Math.cos(ang) * (3 + r() * 6), vy: 4 + r() * 6, vz: Math.sin(ang) * (3 + r() * 6), spin: (r() - 0.5) * 6,
      });
    }
    rafts.push({ index, def: { s: d.s, u: d.u, width: d.width, depth: d.depth, height: d.height }, x: f.x, y: f.y, z: f.z, yaw: f.yaw, chunks, goneAt: -1, first: -1 });
  });
  if (rafts.length > 0) {
    const total = rafts.reduce((a, r) => a + r.chunks.length, 0);
    const geo = owned.own(brashGeometry(ctx));
    const mesh = new THREE.InstancedMesh(geo, shared(ctx).pale, total);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    worldMesh(ctx, owned, mesh, 'frostmaw:brash', { cull: 420 });
    const fl = new FloatSet(ctx, ctx.layout.destructibles.length);
    rafts.forEach((rf) => fl.set(rf.index, { branch: 0, s: rf.def.s, u: rf.def.u }, rf.x, rf.y, rf.z));
    const q = new THREE.Quaternion(); const e = new THREE.Euler(); const p = new THREE.Vector3(); const sc = new THREE.Vector3(); const m = new THREE.Matrix4();
    const cy = Math.cos; const sy = Math.sin;
    const write = (time: number, world: WorldState | null): void => {
      let i = 0;
      for (const rf of rafts) {
        const gone = world !== null && world.destroyed[rf.index] === 1;
        if (gone && rf.goneAt < 0) rf.goneAt = time;
        if (!gone) rf.goneAt = -1;
        const t = gone ? Math.max(0, time - rf.goneAt) : 0;
        const bob = fl.clamped(rf.index, time);
        const c = cy(rf.yaw); const s2 = sy(rf.yaw);
        for (const ch of rf.chunks) {
          // local (lx, lz) to world through the raft's yaw (local -Z along the track, +X right)
          let lx = ch.lx; let ly = ch.ly; let lz = ch.lz;
          let k = 1;
          if (gone) {
            const tb = Math.min(t, BURST_S);
            lx += ch.vx * tb * (1 - 0.18 * tb); lz += ch.vz * tb * (1 - 0.18 * tb);
            ly = Math.max(0.1, ly + ch.vy * tb - 4.9 * tb * tb * 1.1);
            k = t < BURST_S ? 1 - 0.4 * smooth01(t / BURST_S) : 0.6;
          }
          const wx = rf.x + c * lx + s2 * lz;
          const wz = rf.z - s2 * lx + c * lz;
          e.set(gone ? ch.spin * Math.min(t, BURST_S) * 0.3 : 0, ch.yaw, 0, 'YXZ');
          q.setFromEuler(e);
          p.set(wx, rf.y + bob + ly * (gone ? 1 : 0.55) + 0.1, wz);
          sc.set(ch.sx * k, ch.sy * k, ch.sz * k);
          mesh.setMatrixAt(i++, m.compose(p, q, sc));
        }
      }
      mesh.instanceMatrix.needsUpdate = true;
    };
    write(0, null);
    let acc = 1;
    parts.push({
      update(dt, time, _cam, world) { acc += dt; if (acc < 1 / 30) return; write(time, world); acc = 0; },
      dispose() { /* owned */ },
    });
  }

  for (const p of parts) ctx.addDynamic(p);
  ctx.addDynamic({ update() { /* static */ }, dispose() { owned.dispose(); } });
};
