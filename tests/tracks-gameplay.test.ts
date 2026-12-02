/**
 * Headless tests for the gameplay-object visuals: pickups, rings, hazards, checkpoints and the start gantry.
 * Builds each module with the flat material library through a small BuildContext factory (no renderer).
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import type { WorldState } from '../src/core/contracts';
import { createRng } from '../src/core/math';
import { baseQuality } from '../src/core/quality';
import { createTrackSample, type GameMode, type PlayableTrackId, type QualityPreset, type TrackLayout } from '../src/core/types';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createTestLayout } from '../src/tracks/testTrack';
import { createFxLibrary } from '../src/tracks/scenery/kit/fxImpl';
import { SceneKit } from '../src/tracks/scenery/kit/SceneKit';
import {
  qualityScale, type BuildContext, type DynamicPart, type LightSource, type TrackFrame,
} from '../src/tracks/scenery/kit/types';
import { buildPickups } from '../src/tracks/scenery/dynamic/pickups';
import { buildRings } from '../src/tracks/scenery/dynamic/rings';
import { buildHazards } from '../src/tracks/scenery/dynamic/hazards';
import { buildCheckpoints, checkpointStyle } from '../src/tracks/scenery/dynamic/checkpoints';
import { buildStartGantry } from '../src/tracks/scenery/dynamic/startGantry';
import { activeNewCourseIds } from './support/courses';

const STUB_TERRAIN = {} as BuildContext['terrain'];

interface Harness {
  ctx: BuildContext;
  parts: DynamicPart[];
  lights: LightSource[];
  bus: EventBus;
  kit: SceneKit;
  root: THREE.Group;
  layout: TrackLayout;
  camera: THREE.PerspectiveCamera;
  flush(): { meshes: number; triangles: number };
}

function makeHarness(id: PlayableTrackId = 'solaris', quality: QualityPreset = 'ultra', patch?: (l: TrackLayout) => void): Harness {
  const layout: TrackLayout = { ...createTestLayout(), id };
  patch?.(layout);
  const spline = new TrackSpline(layout.branches);
  const bus = new EventBus();
  const materials = createFlatMaterialLibrary();
  const q = qualityScale(quality);
  const root = new THREE.Group();
  const kit = new SceneKit(materials, { chunk: 400, castShadow: q.castShadow });
  const fx = createFxLibrary(q);
  const lights: LightSource[] = [];
  const parts: DynamicPart[] = [];
  const scratch = createTrackSample();
  const frame = (branch: number, s: number, u = 0, h = 0, out?: TrackFrame): TrackFrame => {
    const f = out ?? ({} as TrackFrame);
    spline.sampleAt(branch, s, u, scratch);
    f.cx = scratch.cx; f.cy = scratch.cy; f.cz = scratch.cz;
    f.tx = scratch.tx; f.ty = scratch.ty; f.tz = scratch.tz;
    f.rx = scratch.rx; f.rz = scratch.rz;
    f.x = scratch.cx + scratch.rx * u;
    f.z = scratch.cz + scratch.rz * u;
    f.y = scratch.y + h;
    f.yaw = Math.atan2(-scratch.tx, -scratch.tz);
    f.halfWidth = scratch.halfWidth;
    f.branch = branch; f.s = scratch.s; f.u = u;
    return f;
  };
  const ctx: BuildContext = {
    id, layout, spline, materials, quality: baseQuality(quality), q, bus, kit, root,
    lights: { maxLights: 8, add: (s) => { lights.push(s); return s; } },
    ground: { heightAt: () => -1000 },
    terrain: STUB_TERRAIN,
    fx, mist: [], waterfalls: [],
    rng: (salt) => createRng(String(salt).length * 7919 + 13),
    frame,
    addDynamic: (p) => { parts.push(p); },
  };
  const camera = new THREE.PerspectiveCamera();
  return {
    ctx, parts, lights, bus, kit, root, layout, camera,
    flush: () => kit.flush(root),
  };
}

function worldFor(layout: TrackLayout): WorldState {
  return {
    time: 10,
    mode: 'arcade',
    leaderLap: 1,
    leaderMainS: 0,
    pickupReadyAt: new Float64Array(layout.pickups.length),
    destroyed: new Uint8Array(layout.destructibles.length),
    hazardReadyAt: new Float64Array(layout.hazards.length),
    gateOpen: new Float32Array(layout.gates.length).fill(1),
    catastrophes: [],
  };
}

function instanced(root: THREE.Object3D, name: string): THREE.InstancedMesh {
  let found: THREE.InstancedMesh | null = null;
  root.traverse((o) => { if (o.name === name && (o as THREE.InstancedMesh).isInstancedMesh) found = o as THREE.InstancedMesh; });
  if (!found) throw new Error(`no instanced mesh ${name}`);
  return found;
}

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
/** X scale of instance i (length of the first matrix column; Matrix4.decompose reports 1 for a singular matrix). */
function scaleOf(mesh: THREE.InstancedMesh, i: number): number {
  mesh.getMatrixAt(i, _m);
  const e = _m.elements;
  return Math.hypot(e[0]!, e[1]!, e[2]!);
}
function posOf(mesh: THREE.InstancedMesh, i: number, out: THREE.Vector3): THREE.Vector3 {
  mesh.getMatrixAt(i, _m);
  _m.decompose(out, _q, _s);
  return out;
}

/** Instances are packed at the front of the buffers (mesh.count); userData.slotOf maps item index -> slot or -1. */
function slotFor(mesh: THREE.InstancedMesh, item: number): number {
  return (mesh.userData.slotOf as Int32Array)[item]!;
}
/** Scale of item `item` (0 when it is not drawn). */
function itemScale(mesh: THREE.InstancedMesh, item: number): number {
  const s = slotFor(mesh, item);
  return s < 0 ? 0 : scaleOf(mesh, s);
}
function itemPos(mesh: THREE.InstancedMesh, item: number, out: THREE.Vector3): THREE.Vector3 {
  const s = slotFor(mesh, item);
  if (s < 0) throw new Error(`item ${item} of ${mesh.name} is not drawn`);
  return posOf(mesh, s, out);
}

/** Run `n` frames of dt seconds starting at t0 (camera centred near `focus`). */
function run(h: Harness, n: number, dt: number, t0: number, world: WorldState | null): number {
  let t = t0;
  for (let i = 0; i < n; i++) {
    t += dt;
    if (world) world.time = t;
    h.ctx.fx.update(t, h.camera);
    for (const p of h.parts) p.update(dt, t, h.camera, world);
  }
  return t;
}

function nearCamera(h: Harness, x: number, y: number, z: number): void {
  h.camera.position.set(x, y + 3, z + 20);
}

function heapUsed(): number {
  const proc = (globalThis as unknown as { process?: { memoryUsage(): { heapUsed: number } } }).process;
  return proc ? proc.memoryUsage().heapUsed : 0;
}

describe('pickups', () => {
  it('registers one part, instances every pickup, and uses 3 draw calls plus one beam per gold core', () => {
    const h = makeHarness();
    buildPickups(h.ctx);
    expect(h.parts).toHaveLength(1);
    const n = h.layout.pickups.length;
    expect(instanced(h.root, 'pickups:caps').instanceMatrix.count).toBe(n);
    expect(instanced(h.root, 'pickups:cores').instanceMatrix.count).toBe(n);
    const ringsPer = { blue: 1, crimson: 2, gold: 2 } as const;
    const ringTotal = h.layout.pickups.reduce((a, p) => a + ringsPer[p.kind], 0);
    expect(instanced(h.root, 'pickups:rings').instanceMatrix.count).toBe(ringTotal);
    const beams = h.root.children.filter((c) => c.name === 'fx:beam');
    expect(beams).toHaveLength(h.layout.pickups.filter((p) => p.kind === 'gold').length);
    expect(h.root.children.length).toBe(3 + beams.length);
    // real lights only for crimson + gold
    expect(h.lights).toHaveLength(h.layout.pickups.filter((p) => p.kind !== 'blue').length);
    h.parts[0]!.dispose();
  });

  it('is visible with a null world and hides/pops with pickupReadyAt (index-matched)', () => {
    const h = makeHarness();
    buildPickups(h.ctx);
    const caps = instanced(h.root, 'pickups:caps');
    const p0 = h.layout.pickups[0]!;
    const f = h.ctx.frame(p0.branch, p0.s, p0.u, p0.h ?? 1.2);
    nearCamera(h, f.x, f.y, f.z);
    // null world: all visible (camera is near pickup 0 only; far ones are distance-culled)
    let t = run(h, 20, 0.02, 0, null);
    expect(itemScale(caps, 0)).toBeGreaterThan(0.9);
    // collected: ready in the future -> shrinks to zero within ~0.15 s, never pops negative
    const world = worldFor(h.layout);
    world.pickupReadyAt[0] = 1e9;
    t = run(h, 3, 0.02, t, world);
    const mid = itemScale(caps, 0);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    t = run(h, 20, 0.02, t, world);
    expect(itemScale(caps, 0)).toBe(0);
    expect(itemScale(instanced(h.root, 'pickups:cores'), 0)).toBe(0);
    expect(itemScale(instanced(h.root, 'pickups:rings'), 0)).toBe(0);
    // respawn: world.time >= readyAt again -> pops back in with overshoot, then settles at the kind scale
    world.pickupReadyAt[0] = 0;
    t = run(h, 30, 0.02, t, world);
    expect(itemScale(caps, 0)).toBeCloseTo(1.0, 2);
    h.parts[0]!.dispose();
  });

  it('packs only the drawn pickups at the front of the instance buffers (distance culled / collected ones cost nothing)', () => {
    const h = makeHarness();
    buildPickups(h.ctx);
    const caps = instanced(h.root, 'pickups:caps');
    const rings = instanced(h.root, 'pickups:rings');
    expect(caps.count).toBe(0); // nothing drawn before the first update
    expect(caps.visible).toBe(false);
    const p0 = h.layout.pickups[0]!;
    const f = h.ctx.frame(p0.branch, p0.s, p0.u, p0.h ?? 1.2);
    h.camera.position.set(f.x, f.y + 5, f.z + 30);
    const world = worldFor(h.layout);
    let t = run(h, 20, 0.02, 0, world);
    const slots = Array.from(caps.userData.slotOf as Int32Array);
    const drawn = slots.filter((s) => s >= 0);
    expect(drawn.length).toBe(caps.count);
    expect(new Set(drawn).size).toBe(drawn.length); // unique, packed 0..count-1
    expect(Math.max(...drawn)).toBe(caps.count - 1);
    expect(caps.count).toBeGreaterThan(0);
    expect(caps.count).toBeLessThan(h.layout.pickups.length); // the far ones are culled
    const perRing = { blue: 1, crimson: 2, gold: 2 } as const;
    const expectRings = h.layout.pickups.reduce((a, p, i) => a + (slots[i]! >= 0 ? perRing[p.kind] : 0), 0);
    expect(rings.count).toBe(expectRings);
    // collecting the near pickup removes it from the buffers entirely
    world.pickupReadyAt[0] = t + 100;
    t = run(h, 60, 0.02, t, world);
    expect((caps.userData.slotOf as Int32Array)[0]).toBe(-1);
    expect(caps.count).toBe(drawn.length - 1);
    h.parts[0]!.dispose();
  });

  it('bobs and rotates (matrix changes with time) and the gold beam follows readiness', () => {
    const h = makeHarness();
    buildPickups(h.ctx);
    const gold = h.layout.pickups.findIndex((p) => p.kind === 'gold');
    const p = h.layout.pickups[gold]!;
    const f = h.ctx.frame(p.branch, p.s, p.u, p.h ?? 1.2);
    nearCamera(h, f.x, f.y, f.z);
    const caps = instanced(h.root, 'pickups:caps');
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    run(h, 2, 0.016, 1, null);
    itemPos(caps, gold, a);
    run(h, 40, 0.016, 1.03, null);
    itemPos(caps, gold, b);
    expect(a.distanceTo(b)).toBeGreaterThan(1e-4);
    expect(Math.abs(b.y - a.y)).toBeLessThan(0.6); // +-0.25 m bob
    const beam = h.root.children.find((c) => c.name === 'fx:beam')!;
    expect(beam.visible).toBe(true);
    const world = worldFor(h.layout);
    world.pickupReadyAt[gold] = 1e9;
    run(h, 20, 0.02, 2, world);
    expect(beam.visible).toBe(false);
    h.parts[0]!.dispose();
  });

  it('flashes the ring on the pickup bus event and the pickup light follows readiness', () => {
    const h = makeHarness();
    buildPickups(h.ctx);
    const rings = instanced(h.root, 'pickups:rings');
    const p0 = h.layout.pickups[0]!;
    const f = h.ctx.frame(p0.branch, p0.s, p0.u, p0.h ?? 1.2);
    nearCamera(h, f.x, f.y, f.z);
    const world = worldFor(h.layout);
    let t = run(h, 10, 0.02, 0, world);
    world.pickupReadyAt[0] = t + 30;
    h.bus.emit('pickup', 0, 0, null, 0, 0);
    t = run(h, 12, 0.02, t, world); // caps are gone after ~0.15 s but the flash ring is still drawn
    expect(itemScale(rings, 0)).toBeGreaterThan(0);
    t = run(h, 80, 0.02, t, world);
    expect(itemScale(rings, 0)).toBe(0);
    // out-of-range indices are ignored
    expect(() => h.bus.emit('pickup', 0, 0, null, 0, 999)).not.toThrow();
    const crimson = h.layout.pickups.findIndex((p) => p.kind === 'crimson');
    const light = h.lights[0]!;
    expect(light.pulse!(1)).toBeGreaterThan(0.5);
    world.pickupReadyAt[crimson] = 1e9;
    run(h, 20, 0.02, t, world);
    expect(light.pulse!(1)).toBe(0);
    h.parts[0]!.dispose();
  });

  it('disposes everything it created and detaches its bus listeners', () => {
    const h = makeHarness();
    buildPickups(h.ctx);
    expect(h.root.children.length).toBeGreaterThan(0);
    h.parts[0]!.dispose();
    expect(h.root.children).toHaveLength(0);
    expect(() => h.bus.emit('pickup', 0, 0, null, 0, 0)).not.toThrow();
    h.parts[0]!.dispose(); // idempotent
  });

  it('works with no pickups', () => {
    const h = makeHarness('solaris', 'ultra', (l) => { l.pickups = []; });
    buildPickups(h.ctx);
    expect(h.parts).toHaveLength(0);
  });
});

describe('rings', () => {
  const MODES: GameMode[] = ['arcade', 'slalom', 'gauntlet', 'championship'];

  it('builds one instance per ring and is visible only in slalom mode', () => {
    const h = makeHarness();
    buildRings(h.ctx);
    expect(h.parts).toHaveLength(1);
    const n = h.layout.rings.length;
    expect(n).toBeGreaterThanOrEqual(28);
    expect(instanced(h.root, 'rings:tubes').instanceMatrix.count).toBe(n);
    expect(instanced(h.root, 'rings:discs').instanceMatrix.count).toBe(n);
    const aerial = h.layout.rings.filter((r) => r.h >= 6 && r.h - r.radius - 0.1 > 0.5).length;
    if (aerial > 0) expect(instanced(h.root, 'rings:stalks').instanceMatrix.count).toBe(aerial);
    const group = h.root.children.find((c) => c.name === 'rings')!;
    expect(group.visible).toBe(false); // hidden until a mode is chosen
    for (const mode of MODES) {
      h.parts[0]!.setMode!(mode);
      expect(group.visible, mode).toBe(mode === 'slalom');
    }
    h.parts[0]!.dispose();
    expect(h.root.children).toHaveLength(0);
  });

  it('orients every ring plane perpendicular to the track tangent and places it at frame + h', () => {
    const h = makeHarness();
    buildRings(h.ctx);
    h.parts[0]!.setMode!('slalom');
    const r = h.layout.rings[5]!;
    const f = h.ctx.frame(r.branch, r.s, r.u, r.h);
    nearCamera(h, f.x, f.y, f.z);
    run(h, 3, 0.016, 0, null);
    const tubes = instanced(h.root, 'rings:tubes');
    tubes.getMatrixAt(5, _m);
    _m.decompose(_p, _q, _s);
    expect(_p.x).toBeCloseTo(f.x, 1);
    expect(_p.z).toBeCloseTo(f.z, 1);
    expect(Math.abs(_p.y - f.y)).toBeLessThan(0.3); // bob
    expect(_s.x).toBeCloseTo(r.radius, 3);
    // ring axis (local +Z) must align with +-tangent
    const axis = new THREE.Vector3(0, 0, 1).applyQuaternion(_q);
    expect(Math.abs(axis.x * f.tx + axis.y * f.ty + axis.z * f.tz)).toBeGreaterThan(0.99);
    h.parts[0]!.dispose();
  });

  it('flash-shrinks on ring:pass, dims on ring:miss, and resets on race:start and re-selecting slalom', () => {
    const h = makeHarness();
    buildRings(h.ctx);
    const part = h.parts[0]!;
    part.setMode!('slalom');
    const tubes = instanced(h.root, 'rings:tubes');
    const r2 = h.layout.rings[2]!;
    const f = h.ctx.frame(r2.branch, r2.s, r2.u, r2.h);
    nearCamera(h, f.x, f.y, f.z);
    let t = run(h, 5, 0.016, 0, null);
    const idle = itemScale(tubes, 2);
    expect(idle).toBeCloseTo(r2.radius, 3);
    const color = new THREE.Color();
    tubes.getColorAt(slotFor(tubes, 2), color);
    const idleColor = color.clone();
    expect(idleColor.b).toBeGreaterThan(idleColor.r); // cyan

    h.bus.emit('ring:pass', 0, 1, null, 0, 2);
    t = run(h, 4, 0.016, t, null);
    tubes.getColorAt(slotFor(tubes, 2), color);
    expect(color.g).toBeGreaterThan(1.0); // HDR green-white flash
    expect(itemScale(tubes, 2)).toBeGreaterThan(idle); // pop
    t = run(h, 40, 0.016, t, null);
    expect(itemScale(tubes, 2)).toBeLessThan(idle); // shrinking
    t = run(h, 60, 0.016, t, null);
    expect(itemScale(tubes, 2)).toBe(0); // faded away

    // miss on ring 3 (not near the camera, so just check the colour buffer)
    h.bus.emit('ring:miss', 0, 0, null, 0, 3);
    t = run(h, 2, 0.016, t, null);
    tubes.getColorAt(slotFor(tubes, 3), color);
    expect(color.r).toBeGreaterThan(color.b);
    expect(color.r).toBeLessThan(1);
    // a miss never overrides a pass
    h.bus.emit('ring:pass', 0, 1, null, 0, 4);
    h.bus.emit('ring:miss', 0, 0, null, 0, 4);
    t = run(h, 4, 0.016, t, null);
    tubes.getColorAt(slotFor(tubes, 4), color);
    expect(color.g).toBeGreaterThan(color.r * 0.9);
    // bad indices are ignored
    expect(() => h.bus.emit('ring:pass', 0, 1, null, 0, 9999)).not.toThrow();

    h.bus.emit('race:start');
    t = run(h, 3, 0.016, t, null);
    expect(itemScale(tubes, 2)).toBeCloseTo(idle, 2);
    tubes.getColorAt(slotFor(tubes, 3), color);
    expect(color.b).toBeGreaterThan(color.r);

    h.bus.emit('ring:pass', 0, 1, null, 0, 2);
    t = run(h, 100, 0.016, t, null);
    expect(itemScale(tubes, 2)).toBe(0);
    part.setMode!('slalom'); // re-selecting slalom resets
    run(h, 3, 0.016, t, null);
    expect(itemScale(tubes, 2)).toBeCloseTo(idle, 2);
    part.dispose();
  });

  it('does no work while hidden', () => {
    const h = makeHarness();
    buildRings(h.ctx);
    const tubes = instanced(h.root, 'rings:tubes');
    const before = tubes.instanceMatrix.version;
    run(h, 10, 0.016, 0, null);
    expect(tubes.instanceMatrix.version).toBe(before);
    h.parts[0]!.dispose();
  });
});

describe('hazards', () => {
  it('instances every hazard by kind with a bounded draw-call count', () => {
    const h = makeHarness();
    buildHazards(h.ctx);
    expect(h.parts).toHaveLength(1);
    const kinds = h.layout.hazards.map((x) => x.kind);
    expect(instanced(h.root, 'hazards:mines').instanceMatrix.count).toBe(kinds.filter((k) => k === 'mine').length);
    expect(instanced(h.root, 'hazards:mineTips').instanceMatrix.count).toBe(kinds.filter((k) => k === 'mine').length);
    expect(instanced(h.root, 'hazards:drums').instanceMatrix.count).toBe(kinds.filter((k) => k === 'drum').length);
    expect(instanced(h.root, 'hazards:debris').instanceMatrix.count).toBe(kinds.filter((k) => k === 'debris').length);
    expect(h.root.children.length).toBeLessThanOrEqual(4);
    h.parts[0]!.dispose();
  });

  it('shows hazards only in gauntlet mode, except always:true ones which show in every mode', () => {
    const h = makeHarness('ironvale', 'ultra', (l) => { l.hazards[1]!.always = true; });
    buildHazards(h.ctx);
    const part = h.parts[0]!;
    const mines = instanced(h.root, 'hazards:mines');
    const drums = instanced(h.root, 'hazards:drums');
    const debris = instanced(h.root, 'hazards:debris');
    const world = worldFor(h.layout);
    const modes: GameMode[] = ['arcade', 'slalom', 'gauntlet', 'championship'];
    for (const mode of modes) {
      part.setMode!(mode);
      // camera near every hazard in turn
      for (const [i, def] of h.layout.hazards.entries()) {
        const f = h.ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
        nearCamera(h, f.x, f.y, f.z);
        run(h, 25, 0.02, 0, world);
        const mesh = def.kind === 'mine' ? mines : def.kind === 'drum' ? drums : debris;
        const expectVisible = mode === 'gauntlet' || !!def.always;
        expect(itemScale(mesh, i) > 0, `${mode} hazard ${i} (${def.kind})`).toBe(expectVisible);
      }
    }
    part.dispose();
  });

  it('hides exploded hazards while world.time < hazardReadyAt[i] and brings them back after', () => {
    const h = makeHarness();
    buildHazards(h.ctx);
    const part = h.parts[0]!;
    part.setMode!('gauntlet');
    const mines = instanced(h.root, 'hazards:mines');
    const tips = instanced(h.root, 'hazards:mineTips');
    const idx = h.layout.hazards.findIndex((x) => x.kind === 'mine');
    const def = h.layout.hazards[idx]!;
    const f = h.ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
    nearCamera(h, f.x, f.y, f.z);
    const world = worldFor(h.layout);
    let t = run(h, 20, 0.02, 0, world);
    expect(itemScale(mines, idx)).toBeCloseTo(1, 1);
    world.hazardReadyAt[idx] = t + 5;
    t = run(h, 2, 0.02, t, world);
    expect(itemScale(mines, idx)).toBeLessThan(1);
    t = run(h, 20, 0.02, t, world);
    expect(itemScale(mines, idx)).toBe(0);
    expect(itemScale(tips, idx)).toBe(0);
    t = run(h, 400, 0.02, t, world); // past hazardReadyAt
    expect(itemScale(mines, idx)).toBeCloseTo(1, 1);
    part.dispose();
    expect(h.root.children).toHaveLength(0);
  });

  it('bobs on the swell (height varies within a small band) and rotates slowly', () => {
    const h = makeHarness();
    buildHazards(h.ctx);
    h.parts[0]!.setMode!('gauntlet');
    const idx = h.layout.hazards.findIndex((x) => x.kind === 'drum');
    const def = h.layout.hazards[idx]!;
    const f = h.ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
    nearCamera(h, f.x, f.y, f.z);
    const drums = instanced(h.root, 'hazards:drums');
    const ys: number[] = [];
    let t = 0;
    for (let i = 0; i < 120; i++) {
      t = run(h, 1, 0.05, t, null);
      ys.push(itemPos(drums, idx, _p).y);
    }
    const lo = Math.min(...ys);
    const hi = Math.max(...ys);
    expect(hi - lo).toBeGreaterThan(0.1);
    expect(hi - lo).toBeLessThan(0.8);
    h.parts[0]!.dispose();
  });
});

describe('checkpoints', () => {
  it('chooses the style from the track id and the checkpoint name', () => {
    expect(checkpointStyle('solaris', 'Solar Arch')).toBe('solar');
    expect(checkpointStyle('solaris', 'Aqueduct Gate')).toBe('aqueduct');
    expect(checkpointStyle('solaris', 'Checkpoint 3')).toBe('generic');
    expect(checkpointStyle('ironvale', 'Spillway Lip Gantry')).toBe('lip');
    expect(checkpointStyle('ironvale', 'Canyon Steel Arch')).toBe('steel');
    expect(checkpointStyle('ironvale', 'Extra')).toBe('generic');
  });

  const CASES: Array<[PlayableTrackId, string[]]> = [
    ['solaris', ['Solar Arch', 'Aqueduct Gate']],
    ['ironvale', ['Spillway Lip Gantry', 'Canyon Steel Arch']],
    ['solaris', ['Extra One', 'Extra Two']],
  ];
  it.each(CASES)('%s builds a gate per s > 0 checkpoint (skipping the s = 0 finish) for %j', (id, names) => {
    const h = makeHarness(id, 'ultra', (l) => {
      l.checkpoints = [{ s: 0, bonus: 0, name: 'Finish' }, { s: 700, bonus: 15, name: names[0]! }, { s: 1500, bonus: 16, name: names[1]! }];
    });
    buildCheckpoints(h.ctx);
    expect(h.parts).toHaveLength(1);
    const stats = h.flush();
    expect(stats.meshes).toBeGreaterThan(0);
    expect(stats.triangles).toBeGreaterThan(500);
    const holos = h.root.children.filter((c) => c.name.startsWith('checkpoint:holo:'));
    expect(holos.length).toBeGreaterThanOrEqual(2);
    expect(h.lights.length).toBeGreaterThanOrEqual(2);
    const world = worldFor(h.layout);
    run(h, 3, 0.016, 0, world);
    h.parts[0]!.dispose();
    h.kit.dispose();
    expect(h.root.children).toHaveLength(0);
  });

  it('pulses only the nearest gate on the checkpoint bus event for 0.8 s', () => {
    const h = makeHarness('solaris', 'ultra', (l) => {
      l.checkpoints = [{ s: 0, bonus: 0, name: 'Finish' }, { s: 700, bonus: 15, name: 'Solar Arch' }, { s: 1500, bonus: 16, name: 'Aqueduct Gate' }];
    });
    buildCheckpoints(h.ctx);
    const pulses = new Map<string, Array<{ value: number }>>();
    for (const c of h.root.children) {
      if (!c.name.startsWith('checkpoint:holo:')) continue;
      const key = `${Math.round(c.position.x)},${Math.round(c.position.z)}`;
      pulses.set(key, [...(pulses.get(key) ?? []), c.userData.pulse as { value: number }]);
    }
    expect(pulses.size).toBe(2);
    const f2 = h.ctx.frame(0, 1500, 0, 5);
    h.bus.emit('checkpoint', 0, 16, { x: f2.x + 3, y: f2.y, z: f2.z - 2 }, 0, -1, 'Aqueduct Gate');
    run(h, 1, 0.016, 0, null);
    const values = [...pulses.entries()].map(([k, arr]) => ({ k, v: Math.max(...arr.map((p) => p.value)) }));
    const hot = values.filter((x) => x.v > 0.5);
    expect(hot).toHaveLength(1);
    const f1 = h.ctx.frame(0, 700, 0, 5);
    expect(hot[0]!.k.startsWith(`${Math.round(f1.x)},`)).toBe(false);
    // the real lights of the hit gate swell too
    expect(h.lights.some((l) => (l.pulse?.(0) ?? 0) > 1.5)).toBe(true);
    run(h, 60, 0.016, 0, null); // > 0.8 s
    for (const arr of pulses.values()) for (const p of arr) expect(p.value).toBe(0);
    h.parts[0]!.dispose();
  });

  it('builds nothing when there are no s > 0 checkpoints', () => {
    const h = makeHarness('solaris', 'ultra', (l) => { l.checkpoints = [{ s: 0, bonus: 0, name: 'Finish' }]; });
    buildCheckpoints(h.ctx);
    expect(h.parts).toHaveLength(0);
  });
});

describe('start gantry', () => {
  it.each(['solaris', 'ironvale'] as const)('%s builds the gantry, banners/board, strobe hoops and 5 start lamps', (id) => {
    const h = makeHarness(id);
    buildStartGantry(h.ctx);
    expect(h.parts).toHaveLength(1);
    const stats = h.flush();
    expect(stats.triangles).toBeGreaterThan(1500);
    expect(instanced(h.root, 'gantry:startLamps').count).toBe(5);
    expect(h.root.children.some((c) => c.name === 'gate:strobeHoops')).toBe(true);
    if (id === 'solaris') {
      const banners = h.root.children.find((c) => c.name === 'gantry:banners') as THREE.Mesh;
      expect(banners).toBeDefined();
      // dozens of banners merged into ONE draw call
      expect(banners.geometry.getAttribute('position').count).toBeGreaterThan(40 * 99);
    } else {
      expect(h.root.children.some((c) => c.name === 'gantry:board')).toBe(true);
    }
    expect(h.root.children.filter((c) => !c.name.startsWith('kit:')).length).toBeLessThanOrEqual(8);
    h.parts[0]!.dispose();
    h.kit.dispose();
    expect(h.root.children).toHaveLength(0);
  });

  it('drives the start lamps from the countdown events: red 3,2,1 then green at GO then off', () => {
    const h = makeHarness('solaris');
    buildStartGantry(h.ctx);
    const lamps = instanced(h.root, 'gantry:startLamps');
    const c = new THREE.Color();
    const isRed = (i: number): boolean => { lamps.getColorAt(i, c); return c.r > 0.5 && c.g < 0.2; };
    const isGreen = (i: number): boolean => { lamps.getColorAt(i, c); return c.g > 0.5 && c.r < 0.2; };
    const isOff = (i: number): boolean => { lamps.getColorAt(i, c); return c.r < 0.2 && c.g < 0.2; };
    for (let i = 0; i < 5; i++) expect(isOff(i)).toBe(true);
    const redCount = (): number => [0, 1, 2, 3, 4].filter(isRed).length;
    let t = 0;
    h.bus.emit('countdown', -1, 3);
    t = run(h, 2, 0.016, t, null);
    expect(redCount()).toBe(2);
    expect(isRed(0) && isRed(4)).toBe(true);
    h.bus.emit('countdown', -1, 2);
    t = run(h, 2, 0.016, t, null);
    expect(redCount()).toBe(4);
    h.bus.emit('countdown', -1, 1);
    t = run(h, 2, 0.016, t, null);
    expect(redCount()).toBe(5);
    expect(h.lights.some((l) => l.pulse && l.pulse(0) > 0.9)).toBe(true); // red lamp light on
    h.bus.emit('countdown', -1, 0);
    t = run(h, 2, 0.016, t, null);
    expect([0, 1, 2, 3, 4].every(isGreen)).toBe(true);
    t = run(h, 200, 0.016, t, null); // > 2.5 s
    expect([0, 1, 2, 3, 4].every(isOff)).toBe(true);
    // race:start also switches green when no countdown preceded
    h.bus.emit('race:start');
    run(h, 2, 0.016, t, null);
    expect([0, 1, 2, 3, 4].every(isGreen)).toBe(true);
    h.bus.emit('race:over', -1, 0);
    run(h, 2, 0.016, t, null);
    expect([0, 1, 2, 3, 4].every(isOff)).toBe(true);
    h.parts[0]!.dispose();
  });

  it('blazes the strobe hoops on finish and lap, then decays', () => {
    const h = makeHarness('ironvale');
    buildStartGantry(h.ctx);
    const hoops = h.root.children.find((c) => c.name === 'gate:strobeHoops')!;
    const strobe = hoops.userData.strobe as { value: number };
    run(h, 3, 0.016, 0, null);
    expect(strobe.value).toBe(0);
    h.bus.emit('lap', 0, 2, null, 61.2);
    run(h, 2, 0.016, 0, null);
    expect(strobe.value).toBeGreaterThan(0.9);
    run(h, 160, 0.016, 0, null);
    expect(strobe.value).toBe(0);
    h.bus.emit('finish', 0, 1, null, 180);
    run(h, 2, 0.016, 0, null);
    expect(strobe.value).toBeGreaterThan(0.9);
    h.parts[0]!.dispose();
  });
});

describe('all five modules together', () => {
  it.each(['solaris', 'ironvale'] as const)('%s: draw-call budget, lights and full disposal', (id) => {
    const h = makeHarness(id);
    buildStartGantry(h.ctx);
    buildCheckpoints(h.ctx);
    buildPickups(h.ctx);
    buildRings(h.ctx);
    buildHazards(h.ctx);
    expect(h.parts).toHaveLength(5);
    const stats = h.flush();
    // dynamic meshes owned by my modules (kit meshes are chunked statics counted separately)
    const dynamicMeshes = h.root.children.filter((c) => !c.name.startsWith('kit:'));
    let objects = 0;
    for (const c of dynamicMeshes) c.traverse((o) => { if ((o as THREE.Mesh).isMesh) objects++; });
    expect(objects).toBeLessThanOrEqual(30);
    expect(stats.meshes).toBeLessThanOrEqual(60);
    expect(stats.triangles).toBeLessThan(120_000);
    expect(h.lights.length).toBeLessThanOrEqual(24);
    for (const p of h.parts) p.setMode?.('slalom');
    const world = worldFor(h.layout);
    run(h, 10, 0.016, 0, world);
    for (const p of h.parts) p.dispose();
    h.kit.dispose();
    expect(h.root.children).toHaveLength(0);
    h.ctx.fx.dispose();
  });

  it('update() does not leak memory (no per-frame allocation)', () => {
    const h = makeHarness('solaris');
    buildStartGantry(h.ctx);
    buildCheckpoints(h.ctx);
    buildPickups(h.ctx);
    buildRings(h.ctx);
    buildHazards(h.ctx);
    h.flush();
    for (const p of h.parts) p.setMode?.('slalom');
    const world = worldFor(h.layout);
    h.camera.position.set(0, 10, 60);
    let t = run(h, 400, 0.016, 0, world); // warm up (JIT, lazily created scratch)
    const gc = (globalThis as { gc?: () => void }).gc;
    gc?.();
    const before = heapUsed();
    t = run(h, 6000, 0.016, t, world);
    gc?.();
    const grown = heapUsed() - before;
    // 6000 frames x ~120 instances: even one Matrix4 per instance per frame would be ~90 MB
    expect(grown).toBeLessThan(24 * 1024 * 1024);
    expect(t).toBeGreaterThan(100);
  });

  it('builds for every quality preset', () => {
    for (const q of ['ultra', 'high', 'medium', 'low'] as const) {
      const h = makeHarness('solaris', q);
      buildStartGantry(h.ctx);
      buildCheckpoints(h.ctx);
      buildPickups(h.ctx);
      buildRings(h.ctx);
      buildHazards(h.ctx);
      h.flush();
      run(h, 3, 0.016, 0, null);
      for (const p of h.parts) p.dispose();
      h.kit.dispose();
      h.ctx.fx.dispose();
    }
  });
});

describe('real layouts (when the authored data has landed)', () => {
  it.each(['solaris', 'ironvale', ...activeNewCourseIds()] as const)('%s: every module builds against getTrackLayout without throwing', async (id) => {
    let layout: TrackLayout;
    try {
      const mod = await import('../src/tracks/layouts');
      layout = mod.getTrackLayout(id);
    } catch {
      return; // layout still being authored by another agent
    }
    const spline = new TrackSpline(layout.branches);
    const h = makeHarness(id);
    const real: BuildContext = { ...h.ctx, layout, spline, frame: (branch, s, u = 0, hh = 0, out) => {
      const f = out ?? ({} as TrackFrame);
      const sc = createTrackSample();
      spline.sampleAt(branch, s, u, sc);
      f.cx = sc.cx; f.cy = sc.cy; f.cz = sc.cz; f.tx = sc.tx; f.ty = sc.ty; f.tz = sc.tz; f.rx = sc.rx; f.rz = sc.rz;
      f.x = sc.cx + sc.rx * u; f.z = sc.cz + sc.rz * u; f.y = sc.y + hh;
      f.yaw = Math.atan2(-sc.tx, -sc.tz); f.halfWidth = sc.halfWidth; f.branch = branch; f.s = sc.s; f.u = u;
      return f;
    } };
    buildStartGantry(real);
    buildCheckpoints(real);
    buildPickups(real);
    buildRings(real);
    buildHazards(real);
    expect(h.parts.length).toBeGreaterThanOrEqual(1);
    for (const p of h.parts) p.setMode?.('gauntlet');
    run(h, 3, 0.016, 0, null);
    for (const p of h.parts) p.dispose();
    h.kit.dispose();
    h.ctx.fx.dispose();
    if (layout.pickups.length > 0) expect(layout.pickups.every((p) => ['blue', 'crimson', 'gold'].includes(p.kind))).toBe(true);
  });
});
