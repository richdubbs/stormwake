/**
 * Icebreaker Strait (s 2011-2481): the nuclear icebreaker as the course's big readable landmark (an orange-and-black hull standing
 * on the layout's barge row along the left wall, lit bridge, floodlit decks, searchlight beams over the lane), its 4 m bow wave and
 * 3 m stern wake as ice swells laid over the two reef ramps with lit crests, foam ribbons for the wash, cleaved ice floes drifting at
 * the edges, and the brash ice of the layout's raft destructibles: an ice skin that bursts into shards when the raft is smashed.
 * Every position comes from the layout (ramps, obstacles, destructibles), not from constants here.
 */
import * as THREE from 'three/webgpu';
import type { WorldState } from '../../../core/contracts';
import type { RampDef } from '../../../core/types';
import { createRampPose, type RampPose } from '../../ramps';
import { FloatSet } from '../dynamic/floating';
import { LFrame } from '../dynamic/propGeo';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { aimSpot } from '../kit/types';
import type { BuildContext, DynamicPart, SceneryModule } from '../kit/types';
import { PAL, PATTERNS, Owned, TAU, mainFrame, shared, smooth01, worldMesh } from './kit';
import { lamp } from './props';
import { buildShip } from './ship';
import { T, type Node } from '../../../rendering/vfx/tsl';

export const STRAIT_RANGE: readonly [number, number] = [2015, 2475];

// ───────────────────────────── foam ribbons ─────────────────────────────

function foamMaterial(ctx: BuildContext): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'frostmaw:wakeFoam';
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  m.polygonOffset = true;
  m.polygonOffsetFactor = -2;
  const uv: Node = T.uv();
  const t: Node = ctx.fx.time as unknown as Node;
  const f = PATTERNS.wakeFoam;
  // soft streaks that drift along the ribbon (f.scrollMps in uv units of ~80 m), a ragged edge, a fade toward the far end
  const n1 = T.mx_noise_float(T.vec3(uv.x.mul(9), uv.y.mul(80 / f.periodM).sub(t.mul(f.scrollMps / f.periodM)), 3.0)).mul(0.5).add(0.5);
  const n2 = T.mx_noise_float(T.vec3(uv.x.mul(23).add(5), uv.y.mul(160 / f.periodM).sub(t.mul(f.scrollMps / f.periodM)), 9.0)).mul(0.5).add(0.5);
  const n = n1.mul(0.6).add(n2.mul(0.4));
  const edge = T.smoothstep(0.0, 0.3, uv.x).mul(T.smoothstep(0.0, 0.3, T.float(1).sub(uv.x)));
  const fade = T.smoothstep(0.0, 0.08, uv.y).mul(T.float(1).sub(T.smoothstep(0.45, 1.0, uv.y)));
  m.colorNode = T.vec3(0.93, 0.98, 1.0);
  m.opacityNode = T.clamp(T.smoothstep(0.38, 0.72, n).mul(edge).mul(fade).mul(f.contrast), 0, 0.8);
  return m;
}

/** A ribbon along a polyline of world points (y is the water height), width widening from w0 to w1; uv.x across, uv.y along. */
function ribbon(points: ReadonlyArray<readonly [number, number, number]>, w0: number, w1: number): THREE.BufferGeometry {
  const n = points.length;
  const pos = new Float32Array(n * 2 * 3);
  const uvs = new Float32Array(n * 2 * 2);
  const idx: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = points[i]!;
    const a = points[Math.max(0, i - 1)]!;
    const b = points[Math.min(n - 1, i + 1)]!;
    let dx = b[0] - a[0]; let dz = b[2] - a[2];
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    const k = i / (n - 1);
    const hw = (w0 + (w1 - w0) * k) / 2;
    pos.set([p[0] - dz * hw, p[1], p[2] + dx * hw, p[0] + dz * hw, p[1], p[2] - dx * hw], i * 6);
    uvs.set([0, k, 1, k], i * 4);
    if (i + 1 < n) { const o = i * 2; idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

// ───────────────────────────── the wake swells over the reef ramps ─────────────────────────────

/** Ascending grid lines through every breakpoint, each stretch between two of them cut into equal parts no longer than `step`. */
function gridLines(breaks: readonly number[], step: number): number[] {
  const out: number[] = [breaks[0]!];
  for (let k = 1; k < breaks.length; k++) {
    const a = breaks[k - 1]!;
    const b = breaks[k]!;
    const n = Math.max(1, Math.ceil((b - a) / step));
    for (let i = 1; i <= n; i++) out.push(i === n ? b : a + ((b - a) * i) / n); // the breakpoint itself, bit for bit
  }
  return out;
}

function swell(ctx: BuildContext, def: RampDef, rnd: () => number): { lipX: number; lipY: number; lipZ: number } {
  const pose = createRampPose(def, ctx.spline);
  const yaw = Math.atan2(-pose.fx, -pose.fz);
  const F = new LFrame(pose.x, pose.y, pose.z, yaw);
  const W = def.width; const L = def.length; const H = def.height;
  const step = 1.7;
  // Grid lines run through the footprint's edges (-W/2, W/2, -L/2, L/2), so every cell is either wholly inside the lane (flat on the
  // plane) or wholly outside it: a uniform grid straddles the edges and its interpolation lifts the shoulder ridge over the lane.
  const xs = gridLines([-W / 2 - 5, -W / 2, W / 2, W / 2 + 5], step);
  const zs = gridLines([-L / 2 - 5, -L / 2, L / 2, L / 2 + 8], step);
  const nx = xs.length;
  const nz = zs.length;
  const pts = new Float32Array(nx * nz * 3);
  const plane = (zc: number): number => H * (0.5 - Math.max(-L / 2, Math.min(L / 2, zc)) / L);
  for (let i = 0; i < nz; i++) {
    const z = zs[i]!;
    for (let j = 0; j < nx; j++) {
      const x = xs[j]!;
      const dx = Math.max(0, Math.abs(x) - W / 2);
      const dzF = Math.max(0, -L / 2 - z);
      const dzB = Math.max(0, z - L / 2);
      let h: number;
      if (dx === 0 && dzF === 0 && dzB === 0) h = plane(z) + 0.07;
      else {
        const base = plane(z) - (H + 2.5) * smooth01(dzF / 3.8) - 2.5 * smooth01(dzB / 5);
        const shoulder = 1.3 * (1 - smooth01(dx / 3.5)) * (1 - smooth01(dzF / 2.5)) * (1 - smooth01(dzB / 4));
        h = base + shoulder - 2.6 * smooth01(dx / 4.5) + 0.12 * Math.sin(x * 1.3 + z * 0.9 + def.s) * (1 - smooth01(dx / 3));
      }
      const k = (i * nx + j) * 3;
      pts[k] = x; pts[k + 1] = h; pts[k + 2] = z;
    }
  }
  const g: GeoBuilder = ctx.kit.custom(shared(ctx).pale, pose.x, pose.z, false);
  g.grid(nz, nx, pts, {}, F.base);

  // lit crest: a steady white-cyan bar along the lip, a post light at each end (the jump reads from far away)
  const lip = F.point(0, H + 0.12, -L / 2, new THREE.Vector3());
  ctx.kit.emissive(PAL.lanternCore, 2.8, pose.x, pose.z).box(F.m(0, H + 0.14, -L / 2 + 0.3, W, 0.18, 0.7));
  for (const side of [-1, 1]) {
    const e = F.point(side * (W / 2 + 0.5), H + 1.2, -L / 2 + 0.6, new THREE.Vector3());
    ctx.kit.custom(shared(ctx).paint('steel'), e.x, e.z, false).cyl(F.m(side * (W / 2 + 0.5), 0, -L / 2 + 0.6), 0.14, 0.1, H + 1.1, 5, 'top');
    ctx.kit.emissive(PAL.lantern, 3.4, e.x, e.z).sphereAt(e.x, e.y, e.z, 0.4, 0.46, 0.4, 6, 4);
    lamp(ctx, e.x, e.y, e.z, PAL.lantern, 300, 46, rnd, { volumetric: 0.5 });
  }
  return { lipX: lip.x, lipY: lip.y, lipZ: lip.z };
}

// ───────────────────────────── floes and brash ─────────────────────────────

interface FloeSite { x: number; y: number; z: number; yaw: number; r: number; th: number; s: number; u: number }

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
  for (let s = STRAIT_RANGE[0]; s < STRAIT_RANGE[1]; s += 11 / density) {
    for (const side of [-1, 1] as const) {
      if (rnd() < 0.45) continue;
      const f0 = mainFrame(ctx, s, 0, 0);
      const wide = f0.halfWidth;
      if (side === -1 && s > shipFrom - 12 && s < shipTo + 12) continue;
      const u = side * (wide - 5 - rnd() * 11);
      const f = mainFrame(ctx, s + (rnd() - 0.5) * 6, u, 0);
      const site: FloeSite = { x: f.x, y: f0.cy, z: f.z, yaw: rnd() * TAU, r: 3 + rnd() * 7.5, th: 0.9 + rnd() * 0.9, s, u };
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
    const ship = buildShip(ctx, {
      s: (shipFrom + shipTo) / 2, u: uMean, length: shipTo - shipFrom, beam: Math.max(16, 2 * R + 5), deck: 10.5, draft: 8, heading: -1, nuclear: true, salt: 'strait:ship',
    });
    // searchlight beams: two soft cones from the bridge wings out over the lane
    ship.wings.forEach((w, k) => {
      const beam = ctx.fx.beam({ radiusBottom: 0.8, radiusTop: 7, height: 110, color: '#dff4ff', intensity: 0.5, flicker: 0 });
      beam.position.set(w.x, w.y, w.z);
      const aim = mainFrame(ctx, shipFrom - 50 - 40 * k, 4 + 12 * k, 0);
      const dir = new THREE.Vector3(aim.x - w.x, aim.y - w.y, aim.z - w.z).normalize();
      beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      worldMesh(ctx, owned, beam, `frostmaw:searchBeam${k}`, { cull: 520 });
    });
    // funnel steam
    const mist = ctx.fx.mist({ radius: 4.5, height: 34, density: 0.5, tint: PAL.steam, nearFade: 8 });
    mist.position.set(ship.funnelTop.x, ship.funnelTop.y, ship.funnelTop.z);
    worldMesh(ctx, owned, mist, 'frostmaw:steam', { cull: 600 });
    // foam: the bow's V wash toward the lane and the stern's churned trail
    const water = mainFrame(ctx, (shipFrom + shipTo) / 2, 0, 0).cy + 0.4;
    const mat = owned.own(foamMaterial(ctx));
    const bowSide = mainFrame(ctx, shipFrom, 0, 0);
    const arm = (a: { x: number; z: number }, dx: number, dz: number, len: number, w0: number, w1: number, name: string): void => {
      const pts: Array<[number, number, number]> = [];
      const n = 14;
      for (let i = 0; i <= n; i++) pts.push([a.x + dx * len * (i / n), water, a.z + dz * len * (i / n)]);
      const mesh = new THREE.Mesh(ribbon(pts, w0, w1), mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      worldMesh(ctx, owned, mesh, name, { cull: 700 });
    };
    // the right arm toward the bow-wave ramp, a short left arm into the wall, and two trailing arms behind the stern
    const rx = bowSide.rx; const rz = bowSide.rz;
    arm(ship.bow, ship.fwd.x * 0.78 + rx * 0.62, ship.fwd.z * 0.78 + rz * 0.62, 62, 1.5, 6, 'frostmaw:wakeFoam:bow');
    arm(ship.bow, ship.fwd.x * 0.9 - rx * 0.4, ship.fwd.z * 0.9 - rz * 0.4, 30, 1.5, 4, 'frostmaw:wakeFoam:bowL');
    arm(ship.stern, -ship.fwd.x * 0.93 + rx * 0.37, -ship.fwd.z * 0.93 + rz * 0.37, 78, 5, 12, 'frostmaw:wakeFoam:stern');
    arm(ship.stern, -ship.fwd.x * 0.97 + rx * 0.2, -ship.fwd.z * 0.97 + rz * 0.2, 66, 3, 8, 'frostmaw:wakeFoam:stern2');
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
    const geo = owned.own(new THREE.CylinderGeometry(1, 0.94, 1, 7, 1));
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
        e.set(0.03 * Math.sin(time * 0.6 + i), f.yaw, 0.03 * Math.cos(time * 0.5 + i * 1.7), 'YXZ');
        q.setFromEuler(e);
        p.set(f.x, f.y + fl.clamped(i, time) + f.th * 0.18, f.z);
        sc.set(f.r, f.th, f.r * (0.7 + 0.25 * Math.sin(i * 2.3)));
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
    const geo = owned.own(new THREE.IcosahedronGeometry(1, 0));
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
