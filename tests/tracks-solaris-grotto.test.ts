/**
 * Solaris Grotto Vault scenery (src/tracks/scenery/solaris/grotto*.ts): headless build on the real layout with the
 * runtime's own createBuildContext and the flat material library. Budgets, registrations (dynamic part, mist,
 * waterfalls, lights), lane clearance (cave, vestibule, chute), sun-aligned god-rays, the shrine beside the Apex Gold
 * Core, determinism, world-phase independence and clean disposal.
 */
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import type { CatastropheRuntime, MaterialLibrary, WorldState } from '../src/core/contracts';
import { createTrackSample } from '../src/core/types';
import { createRampPose } from '../src/tracks/ramps';
import type { MistVolume, QualityPreset, TrackLayout } from '../src/core/types';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { buildGrotto } from '../src/tracks/scenery/solaris/grotto';
import { LANE_MIN_H, LANE_WALL_BAND } from '../src/tracks/scenery/solaris/grottoCave';
import { FLOOR_MAX, HOVER_MIN } from '../src/tracks/scenery/solaris/grottoLane';
import type { AmbienceSource, BuildContext, DynamicPart, LightSource } from '../src/tracks/scenery/kit/types';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';

interface Env {
  ctx: BuildContext;
  layout: TrackLayout;
  spline: TrackSpline;
  root: THREE.Group;
  parts: DynamicPart[];
  lights: LightSource[];
  mist: MistVolume[];
  waterfalls: AmbienceSource[];
  materials: MaterialLibrary;
  kitTriangles: number;
  dynamicTriangles: number;
  meshes: THREE.Mesh[];
  update(time: number, world: WorldState | null): void;
  dispose(): void;
}

const triCount = (g: THREE.BufferGeometry): number => (g.getIndex() ? g.getIndex()!.count / 3 : g.getAttribute('position').count / 3);

function buildEnv(quality: QualityPreset): Env {
  const layout = getTrackLayout('solaris');
  const spline = new TrackSpline(layout.branches);
  const materials = createFlatMaterialLibrary();
  const rt = createBuildContext({ layout, spline, materials, quality, bus: new EventBus() });
  const lights: LightSource[] = [];
  const ctx: BuildContext = {
    ...rt.ctx,
    lights: { maxLights: rt.lights.maxLights, add: (src) => { lights.push(src); return rt.lights.add(src); } },
  };
  buildChannelTerrain(ctx);
  const terrainGroup = new THREE.Group();
  rt.kit.flush(terrainGroup); // the generic pass is not ours: keep it out of the measurements
  const before = rt.dynamics.length;
  buildGrotto(ctx);
  const kitGroup = new THREE.Group();
  const stats = rt.kit.flush(kitGroup);
  for (const c of [...kitGroup.children]) rt.root.add(c);
  const meshes: THREE.Mesh[] = [];
  let dyn = 0;
  rt.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    meshes.push(m);
    if (!kitGroup.children.includes(m) && !m.name.startsWith('kit:')) dyn += triCount(m.geometry);
  });
  const camera = new THREE.PerspectiveCamera();
  expect(rt.dynamics.length - before).toBe(1);
  return {
    ctx, layout, spline, root: rt.root, parts: rt.dynamics, lights, mist: rt.mist, waterfalls: rt.waterfalls, materials,
    kitTriangles: stats.triangles, dynamicTriangles: dyn, meshes,
    update(time, world) { for (const p of rt.dynamics) p.update(1 / 60, time, camera, world); rt.fx.update(time, camera); },
    dispose() {
      for (const p of rt.dynamics) p.dispose();
      rt.dynamics.length = 0;
      rt.kit.dispose();
      terrainGroup.traverse((o) => { (o as THREE.Mesh).geometry?.dispose(); });
      rt.fx.dispose();
      materials.dispose();
    },
  };
}

vi.setConfig({ testTimeout: 120_000 });

const layout = getTrackLayout('solaris');
const spline = new TrackSpline(layout.branches);
const cave = layout.tunnels.find((t) => t.kind === 'cave')!;
const branchLen = spline.branchInfo(cave.branch).length;

/** Branch frames every 2 m (centre, tangent, right vector, water height, half width). */
const frames = (() => {
  const n = Math.floor(branchLen / 2) + 1;
  const f = {
    n, s: new Float32Array(n), cx: new Float32Array(n), cz: new Float32Array(n), tx: new Float32Array(n), tz: new Float32Array(n),
    rx: new Float32Array(n), rz: new Float32Array(n), y: new Float32Array(n), hw: new Float32Array(n),
  };
  const q = createTrackSample();
  for (let i = 0; i < n; i++) {
    const s = Math.min(branchLen, i * 2);
    spline.sampleAt(cave.branch, s, 0, q);
    f.s[i] = s; f.cx[i] = q.cx; f.cz[i] = q.cz; f.tx[i] = q.tx; f.tz[i] = q.tz;
    f.rx[i] = q.rx; f.rz[i] = q.rz; f.y[i] = q.y; f.hw[i] = q.halfWidth;
  }
  return f;
})();

interface Located { s: number; u: number; water: number; hw: number }
/** Nearest branch-2 station of a world point (horizontal distance), as (s, u) in the branch frame. */
function locate(x: number, z: number, out: Located): boolean {
  let bi = -1;
  let bd = Infinity;
  for (let i = 0; i < frames.n; i++) {
    const dx = x - frames.cx[i]!;
    const dz = z - frames.cz[i]!;
    const d = dx * dx + dz * dz;
    if (d < bd) { bd = d; bi = i; }
  }
  if (bi < 0 || bd > 60 * 60) return false;
  // points beyond either end of the branch are not "in" it (the sill in front of the mouth, the spout past the lip)
  const along = (x - frames.cx[bi]!) * frames.tx[bi]! + (z - frames.cz[bi]!) * frames.tz[bi]!;
  if ((bi === 0 && along < -0.5) || (bi === frames.n - 1 && along > 0.5)) return false;
  out.s = frames.s[bi]!;
  out.u = (x - frames.cx[bi]!) * frames.rx[bi]! + (z - frames.cz[bi]!) * frames.rz[bi]!;
  out.water = frames.y[bi]!;
  out.hw = frames.hw[bi]!;
  return true;
}

/** Main-line frames (2 m) around the mouth and the exit chute: the water boats drive on. */
const mainFrames = (() => {
  const info = spline.branchInfo(cave.branch);
  const f = { cx: [] as number[], cz: [] as number[], rx: [] as number[], rz: [] as number[], y: [] as number[], hw: [] as number[] };
  const q = createTrackSample();
  for (const [a, b] of [[info.entryMainS - 160, info.entryMainS + 200], [info.exitMainS - 340, info.exitMainS + 60]] as const) {
    for (let s = a; s <= b; s += 2) {
      spline.sampleAt(0, s, 0, q);
      f.cx.push(q.cx); f.cz.push(q.cz); f.rx.push(q.rx); f.rz.push(q.rz); f.y.push(q.y); f.hw.push(q.halfWidth);
    }
  }
  return f;
})();

/** Lateral offset from the nearest main station, its half width and water height (null when no station within 60 m). */
function mainSpot(x: number, z: number, out: { u: number; hw: number; water: number }): boolean {
  let bi = -1;
  let bd = Infinity;
  for (let i = 0; i < mainFrames.cx.length; i++) {
    const dx = x - mainFrames.cx[i]!;
    const dz = z - mainFrames.cz[i]!;
    const d = dx * dx + dz * dz;
    if (d < bd) { bd = d; bi = i; }
  }
  if (bi < 0 || bd > 60 * 60) return false;
  out.u = (x - mainFrames.cx[bi]!) * mainFrames.rx[bi]! + (z - mainFrames.cz[bi]!) * mainFrames.rz[bi]!;
  out.hw = mainFrames.hw[bi]!;
  out.water = mainFrames.y[bi]!;
  return true;
}

let ultra: Env;
let medium: Env;

describe('Solaris Grotto Vault: budget and registrations', () => {
  it('builds at ultra within the 50k triangle budget and registers its parts', () => {
    ultra = buildEnv('ultra');
    const total = ultra.kitTriangles + ultra.dynamicTriangles;
    expect(ultra.kitTriangles).toBeGreaterThan(15000); // richly detailed, not a stub
    expect(total).toBeLessThanOrEqual(50000);
    expect(ultra.mist.length).toBeGreaterThanOrEqual(5);
    expect(ultra.waterfalls.length).toBeGreaterThanOrEqual(6); // mouth cascades, chute spill, three cave trickles
    expect(ultra.waterfalls.every((w) => w.kind === 'waterfall' && w.radius > 0)).toBe(true);
    expect(ultra.lights.length).toBeGreaterThanOrEqual(6);
    expect(ultra.lights.length).toBeLessThanOrEqual(16);
    for (const l of ultra.lights) {
      expect(Number.isFinite(l.x + l.y + l.z)).toBe(true);
      expect(l.intensity).toBeGreaterThan(0);
      expect(l.distance).toBeGreaterThan(0);
    }
    // few real draws: static rock is merged per (material, chunk); animated families are single meshes
    expect(ultra.meshes.length).toBeLessThanOrEqual(24);
    // only two materials are the module's own (glow decals, dust motes); the rest are shared fx / library materials
    const own = new Set(ultra.meshes.filter((m) => (m.material as THREE.Material).name.startsWith('grotto-')).map((m) => m.material));
    expect(own.size).toBe(2);
  });

  it('is about half the cost at medium and deterministic', () => {
    medium = buildEnv('medium');
    const tm = medium.kitTriangles + medium.dynamicTriangles;
    const tu = ultra.kitTriangles + ultra.dynamicTriangles;
    expect(tm).toBeLessThan(tu * 0.8);
    expect(tm).toBeGreaterThan(tu * 0.3);
    const again = buildEnv('ultra');
    expect(again.kitTriangles).toBe(ultra.kitTriangles);
    expect(again.dynamicTriangles).toBe(ultra.dynamicTriangles);
    again.dispose();
  });

  it('puts every static piece into library materials (no per-prop materials)', () => {
    const lib = new Set<THREE.Material>();
    for (const k of ['limestone', 'mossRock', 'foliage', 'timber', 'marble', 'bronze', 'darkConcrete'] as const) {
      lib.add(ultra.materials.surface(k));
      lib.add(ultra.materials.terrain(k));
    }
    const kit = ultra.meshes.filter((m) => m.name.startsWith('kit:'));
    expect(kit.length).toBeGreaterThan(8);
    for (const m of kit) {
      const emissive = (m.material as THREE.MeshStandardNodeMaterial).emissiveIntensity > 0 && (m.material as THREE.MeshStandardNodeMaterial).color.getHex() === 0;
      expect(lib.has(m.material as THREE.Material) || emissive, m.name).toBe(true);
    }
  });
});

describe.each([['ultra'], ['medium']] as const)('lane clearance (%s)', (q) => {
  it('keeps the boat lane free: cave, vestibule and chute', () => {
    const env = q === 'ultra' ? ultra : medium;
    const loc: Located = { s: 0, u: 0, water: 0, hw: 0 };
    const bad: string[] = [];
    let checked = 0;
    const lastS = branchLen + 4;
    for (const m of env.meshes) {
      if (m.userData['nonSolid'] === true) continue;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i); const y = pos.getY(i); const z = pos.getZ(i);
        if (!locate(x, z, loc)) continue;
        const rel = y - loc.water;
        const inCave = loc.s >= cave.s0 && loc.s <= cave.s1;
        const inVest = loc.s >= 0 && loc.s < cave.s0;
        const inChute = loc.s > cave.s1 && loc.s <= lastS;
        if (!inCave && !inVest && !inChute) continue;
        if (Math.abs(loc.u) >= loc.hw - LANE_WALL_BAND) continue;
        checked++;
        // lane: nothing solid between the water and LANE_MIN_H above it (cave), 12 m (vestibule: hanging vines), the
        // chute keeps everything above the lip clear (the lip itself is a weir 0.35 m under the water)
        const floor = inCave ? LANE_MIN_H : inVest ? 12 : 10;
        const lo = inChute ? -0.2 : -1;
        if (rel > lo && rel < floor && bad.length < 8) bad.push(`${m.name} s=${loc.s.toFixed(0)} u=${loc.u.toFixed(1)} h=${rel.toFixed(1)}`);
      }
    }
    expect(checked).toBeGreaterThan(200);
    expect(bad).toEqual([]);
  });

  it('keeps wall dressing within 1.5 m of the wall and never below the water edge of the lane', () => {
    const env = q === 'ultra' ? ultra : medium;
    const loc: Located = { s: 0, u: 0, water: 0, hw: 0 };
    const offenders: string[] = [];
    for (const m of env.meshes) {
      if (m.userData['nonSolid'] === true) continue;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        if (!locate(pos.getX(i), pos.getZ(i), loc)) continue;
        if (loc.s < cave.s0 || loc.s > cave.s1) continue;
        const rel = pos.getY(i) - loc.water;
        if (rel < 0 || rel > LANE_MIN_H - 0.01) continue;
        const intrusion = loc.hw - Math.abs(loc.u);
        if (intrusion > LANE_WALL_BAND + 0.05 && offenders.length < 6) {
          offenders.push(`${m.name} s=${loc.s.toFixed(0)} u=${loc.u.toFixed(1)} h=${rel.toFixed(1)} intrusion ${intrusion.toFixed(2)}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe.each([['ultra'], ['medium']] as const)('main channel footprint (%s)', (q) => {
  it('puts no solid in the main water: <= FLOOR_MAX above it, or hanging >= HOVER_MIN', () => {
    const env = q === 'ultra' ? ultra : medium;
    const m = { u: 0, hw: 0, water: 0 };
    const bad: string[] = [];
    let inside = 0;
    for (const mesh of env.meshes) {
      if (mesh.userData['nonSolid'] === true) continue;
      const pos = mesh.geometry.getAttribute('position');
      // only vertices some triangle uses (grid quads can be skipped, their vertices stay in the buffer)
      const used = new Uint8Array(pos.count);
      const idx = mesh.geometry.getIndex();
      if (idx) for (let i = 0; i < idx.count; i++) used[idx.getX(i)] = 1; else used.fill(1);
      for (let i = 0; i < pos.count; i++) {
        if (!used[i]) continue;
        const x = pos.getX(i); const y = pos.getY(i); const z = pos.getZ(i);
        if (!mainSpot(x, z, m) || Math.abs(m.u) > m.hw) continue;
        inside++;
        const rel = y - m.water;
        if (rel > FLOOR_MAX + 0.05 && rel < HOVER_MIN - 0.1 && bad.length < 10) {
          bad.push(`${mesh.name} (${x.toFixed(0)}, ${y.toFixed(1)}, ${z.toFixed(0)}) main u=${m.u.toFixed(1)} hw=${m.hw.toFixed(1)} rel=${rel.toFixed(2)}`);
        }
      }
    }
    expect(inside).toBeGreaterThan(50); // the portal legs and the sill really overlap the channel here
    expect(bad).toEqual([]);
  });

  it('keeps the reef ramp footprint and the mouth opening free of facade rock', () => {
    const env = q === 'ultra' ? ultra : medium;
    const ramp = env.layout.ramps.find((r) => r.kind === 'reef')!;
    const pose = createRampPose(ramp, env.spline);
    const portal = env.ctx.frame(cave.branch, 12, 0, 0);
    const near: string[] = [];
    for (const mesh of env.meshes) {
      if (mesh.userData['nonSolid'] === true) continue;
      const pos = mesh.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i); const y = pos.getY(i); const z = pos.getZ(i);
        const dx = x - pose.x; const dz = z - pose.z;
        const inRamp = Math.abs(dx * pose.fx + dz * pose.fz) < ramp.length / 2 + 1 && Math.abs(dx * pose.rx + dz * pose.rz) < ramp.width / 2 + 1;
        if (inRamp && y < pose.y + ramp.height + 6 && near.length < 5) near.push(`${mesh.name} in the reef ramp footprint at y=${y.toFixed(1)}`);
        // the opening: the 20 m of the lane in front of the curtain, from the cave water up to 24 m, stays clear of solids
        const along = (x - portal.cx) * portal.tx + (z - portal.cz) * portal.tz;
        const lat = (x - portal.cx) * portal.rx + (z - portal.cz) * portal.rz;
        if (along < -14 && along > -3 && Math.abs(lat) < 9 && y > portal.y + 0.4 && y < portal.y + 24 && near.length < 5) near.push(`${mesh.name} in the mouth opening (${along.toFixed(1)}, ${lat.toFixed(1)}, ${(y - portal.y).toFixed(1)})`);
      }
    }
    expect(near).toEqual([]);
  });
});

describe('god-rays through the skylights', () => {
  it('has a sun-aligned beam from every roof hole down to the water, with a pool of light and motes', () => {
    const sky = ultra.ctx.terrain.skylights.filter((k) => k.tunnel === 0);
    expect(sky.length).toBe(2);
    const sunAz = (145 * Math.PI) / 180;
    const toward = new THREE.Vector2(Math.sin(sunAz), -Math.cos(sunAz)); // horizontal direction TO the sun
    const loc: Located = { s: 0, u: 0, water: 0, hw: 0 };
    for (const name of ['grotto-beams', 'grotto-cores', 'grotto-streaks']) {
      const mesh = ultra.meshes.find((m) => m.name === name);
      expect(mesh, name).toBeDefined();
      expect(mesh!.userData['nonSolid']).toBe(true);
      const pos = mesh!.geometry.getAttribute('position');
      for (const k of sky) {
        expect(locate(k.x, k.z, loc)).toBe(true);
        const water = loc.water;
        const top = new THREE.Vector3();
        const foot = new THREE.Vector3();
        let nt = 0;
        let nf = 0;
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i); const y = pos.getY(i); const z = pos.getZ(i);
          if (Math.hypot(x - k.x, z - k.z) > 14) continue;
          if (y > k.yRoof - 6 && y < k.yRoof + 3) { top.add(new THREE.Vector3(x, y, z)); nt++; }
          if (y < water + 3 && y > water - 0.5) { foot.add(new THREE.Vector3(x, y, z)); nf++; }
        }
        expect(nt, `${name} top verts`).toBeGreaterThan(8);
        expect(nf, `${name} foot verts`).toBeGreaterThan(8);
        top.multiplyScalar(1 / nt);
        foot.multiplyScalar(1 / nf);
        if (name === 'grotto-streaks') continue; // streaks are shorter shafts: only the lean is checked below
        // the shaft passes through the hole and lands in the lane, leaning toward the sun going up
        expect(Math.hypot(top.x - k.x, top.z - k.z)).toBeLessThan(2.0);
        expect(Math.abs(foot.y - water)).toBeLessThan(3);
        const hz = new THREE.Vector2(top.x - foot.x, top.z - foot.z);
        expect(hz.length()).toBeGreaterThan(3);
        expect(hz.normalize().dot(toward)).toBeGreaterThan(0.97);
        expect(locate(foot.x, foot.z, loc)).toBe(true);
        expect(Math.abs(loc.u)).toBeLessThan(loc.hw - 2);
      }
    }
    const motes = ultra.meshes.find((m) => m.name === 'grotto-motes');
    expect(motes).toBeDefined();
    expect(motes!.geometry.getAttribute('aS').count).toBeGreaterThan(300);
    const glow = ultra.meshes.find((m) => m.name === 'grotto-glow');
    expect(glow).toBeDefined();
    expect(glow!.userData['nonSolid']).toBe(true);
  });
});

describe('landmarks', () => {
  it('builds the ruined shrine with a golden idol beside the Apex Gold Core', () => {
    const core = ultra.layout.pickups.find((p) => p.branch === cave.branch && p.kind === 'gold')!;
    const cf = ultra.ctx.frame(cave.branch, core.s, core.u, 0);
    const near = (m: THREE.Mesh, r: number): boolean => {
      m.geometry.computeBoundingSphere();
      const c = m.geometry.boundingSphere!.center;
      return Math.hypot(c.x - cf.x, c.z - cf.z) < r + m.geometry.boundingSphere!.radius;
    };
    const kit = ultra.meshes.filter((m) => m.name.startsWith('kit:'));
    const marble = ultra.materials.surface('marble');
    const bronze = ultra.materials.surface('bronze');
    expect(kit.some((m) => m.material === marble)).toBe(true);
    expect(kit.some((m) => m.material === bronze)).toBe(true);
    // gold-emissive geometry (the idol) lies within 25 m of the core along the cave
    let gold = 0;
    for (const m of kit) {
      const mat = m.material as THREE.MeshStandardNodeMaterial;
      if (!(mat.emissiveIntensity > 0) || mat.emissive.r < 0.5 || mat.emissive.b > 0.4) continue;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) if (Math.hypot(pos.getX(i) - cf.x, pos.getZ(i) - cf.z) < 25 && Math.abs(pos.getY(i) - cf.y) < 12) gold++;
    }
    expect(gold).toBeGreaterThan(300);
    void near;
    // flames: warm lights near the shrine
    const warm = ultra.lights.filter((l) => String(l.color).toLowerCase().startsWith('#ff') && Math.hypot(l.x - cf.x, l.z - cf.z) < 40);
    expect(warm.length).toBeGreaterThanOrEqual(2);
    expect(ultra.meshes.filter((m) => m.name === 'fx:flame' || m.name === 'grotto-flames').length).toBeGreaterThanOrEqual(3);
  });

  it('frames the mouth and the exit chute with registered spray and spill', () => {
    const mouth = ultra.ctx.frame(cave.branch, 12, 0, 0);
    const chute = ultra.ctx.frame(cave.branch, branchLen - 1, 0, 0);
    const nearMist = (f: { x: number; z: number }, r: number): number => ultra.mist.filter((v) => Math.hypot(v.x - f.x, v.z - f.z) < r).length;
    expect(nearMist(mouth, 60)).toBeGreaterThanOrEqual(2);
    expect(nearMist(chute, 40)).toBeGreaterThanOrEqual(1);
    const wf = (f: { x: number; z: number }, r: number): number => ultra.waterfalls.filter((w) => Math.hypot(w.x - f.x, w.z - f.z) < r).length;
    expect(wf(mouth, 60)).toBeGreaterThanOrEqual(1);
    expect(wf(chute, 40)).toBeGreaterThanOrEqual(1);
    // the facade and the chute are real geometry near their anchors
    const vertsNear = (f: { x: number; z: number }, r: number): number => {
      let n = 0;
      for (const m of ultra.meshes) {
        if (!m.name.startsWith('kit:')) continue;
        const pos = m.geometry.getAttribute('position');
        for (let i = 0; i < pos.count; i++) if (Math.hypot(pos.getX(i) - f.x, pos.getZ(i) - f.z) < r) n++;
      }
      return n;
    };
    expect(vertsNear(mouth, 40)).toBeGreaterThan(2500);
    expect(vertsNear(chute, 30)).toBeGreaterThan(1500);
  });
});

describe('world phases and disposal', () => {
  it('does not depend on the world state', () => {
    const world: WorldState = {
      time: 0, mode: 'arcade', leaderLap: 1, leaderMainS: 0,
      pickupReadyAt: new Float64Array(layout.pickups.length), destroyed: new Uint8Array(layout.destructibles.length),
      hazardReadyAt: new Float64Array(layout.hazards.length), gateOpen: new Float32Array(layout.gates.length),
      catastrophes: layout.catastrophes.map((c): CatastropheRuntime => ({ id: c.id, phase: 0, triggeredAt: -1, impactAt: -1 })),
    };
    const visible = (): number => ultra.meshes.filter((m) => m.visible).length;
    const v0 = visible();
    ultra.update(0, null);
    for (const phase of [0, 1, 2, 0] as const) {
      for (const c of world.catastrophes) c.phase = phase;
      ultra.update(5 + phase, world);
      expect(visible()).toBe(v0);
    }
    ultra.update(7300, world); // time wraps without producing NaN uniforms
    expect(visible()).toBe(v0);
  });

  it('disposes everything it created and survives a second dispose', () => {
    const env = buildEnv('medium');
    const mine = env.meshes.filter((m) => m.name.startsWith('grotto-'));
    expect(mine.length).toBeGreaterThanOrEqual(3);
    let disposed = 0;
    for (const m of mine) m.geometry.addEventListener('dispose', () => { disposed++; });
    const mats = new Set(mine.map((m) => m.material as THREE.Material));
    const matDisposed: THREE.Material[] = [];
    for (const mat of mats) mat.addEventListener('dispose', () => matDisposed.push(mat));
    env.dispose();
    expect(disposed).toBeGreaterThanOrEqual(mine.length - 1);
    expect(env.root.children.some((c) => c.name.startsWith('grotto-'))).toBe(false);
    expect(() => { for (const p of env.parts) p.dispose(); }).not.toThrow();
    // the material library and fx materials are never disposed by the module: only the glow / motes materials may be
    expect(matDisposed.every((m) => (m as THREE.Material).name.startsWith('grotto-') || (m as THREE.Material).name.startsWith('fx:'))).toBe(true);
    medium.dispose();
    ultra.dispose();
  });
});
