/**
 * Floating gameplay props ride the simulation's water (hazards, rafts, boost canisters), collected canisters fly into
 * the boat (the magnet grab), and the runtime exposes its waterfalls for spatial audio. Headless, flat materials.
 */
import { afterAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import type { WorldState } from '../src/core/contracts';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { createTrackSample, type PlayableTrackId, type TrackPos } from '../src/core/types';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { SURFACE_PICKUP_MAX_H } from '../src/tracks/scenery/dynamic/floating';
import { MAGNET_S } from '../src/tracks/scenery/dynamic/magnet';
import { RuntimeLightPool } from '../src/tracks/scenery/runtime/LightPool';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { activeCourseIds } from './support/courses';
import { swellScale, WaterField } from '../src/water/AnalyticalWaves';

const T = 120_000;
const IDS: PlayableTrackId[] = activeCourseIds();
const materials = createFlatMaterialLibrary();
afterAll(() => materials.dispose());

function course(id: PlayableTrackId) {
  const layout = getTrackLayout(id);
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, TRACK_BY_ID[id].waves);
  const bus = new EventBus();
  const runtime = buildTrackRuntime({ layout, spline, materials, quality: 'high', bus, water });
  /** The authored anchor and the unclamped wave offset there, computed from the spline like the simulation does. */
  const at = (p: TrackPos, h: number, t: number): { x: number; y: number; z: number; rise: number } => {
    const q = spline.sampleAt(p.branch, p.s, p.u, createTrackSample());
    const x = q.cx + q.rx * p.u;
    const y = q.y + h;
    const z = q.cz + q.rz * p.u;
    const rise = water.floatOffset(x, y, z, t, swellScale(q.waves, q.slope), p.branch === 0 ? q.mainS : -1);
    return { x, y, z, rise };
  };
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.5, 9000);
  const lookAt = (x: number, y: number, z: number): void => {
    camera.position.set(x, y + 8, z + 25);
    camera.lookAt(x, y, z);
    camera.updateMatrixWorld(true);
  };
  const world = (time: number): WorldState => ({
    time, mode: 'gauntlet', leaderLap: 1, leaderMainS: 0,
    pickupReadyAt: new Float64Array(layout.pickups.length), destroyed: new Uint8Array(layout.destructibles.length),
    hazardReadyAt: new Float64Array(layout.hazards.length), gateOpen: new Float32Array(layout.gates.length).fill(1),
    catastrophes: layout.catastrophes.map((c) => ({ id: c.id, phase: 0 as const, triggeredAt: -1, impactAt: -1 })),
  });
  return { layout, spline, water, bus, runtime, at, camera, lookAt, world };
}

function instance(root: THREE.Object3D, name: string, slot: number): { x: number; y: number; z: number; scale: number } {
  const mesh = root.getObjectByName(name) as THREE.InstancedMesh;
  const m = new THREE.Matrix4();
  mesh.getMatrixAt(slot, m);
  const e = m.elements;
  return { x: e[12]!, y: e[13]!, z: e[14]!, scale: Math.hypot(e[0]!, e[1]!, e[2]!) };
}

const slots = (root: THREE.Object3D, name: string): Int32Array => root.getObjectByName(name)!.userData.slotOf as Int32Array;

const HAZARD_MESH = { mine: 'hazards:mines', drum: 'hazards:drums', debris: 'hazards:debris' } as const;
const FLOAT_Y = { mine: 0.16, drum: 0.05, debris: 0.02 } as const;
const OWN_BOB = 0.2 * 0.35;

describe('floating props ride the waves', () => {
  it.each(IDS)('%s: mines, drums and debris are drawn where their hitboxes are', (id) => {
    const c = course(id);
    c.runtime.setMode('gauntlet');
    let moved = 0;
    for (const t of [7.3, 19.9, 41.2]) {
      for (let i = 0; i < c.layout.hazards.length; i++) {
        const d = c.layout.hazards[i]!;
        const a = c.at(d, d.h ?? 0, t);
        c.lookAt(a.x, a.y, a.z);
        c.runtime.update(0.2, t, c.camera, c.world(t));
        const slot = slots(c.runtime.group, HAZARD_MESH[d.kind])[i]!;
        expect(slot).toBeGreaterThanOrEqual(0);
        const drawn = instance(c.runtime.group, HAZARD_MESH[d.kind], slot);
        const rise = Math.max(-3, Math.min(3, a.rise));
        expect(Math.abs(drawn.y - (a.y + FLOAT_Y[d.kind] + rise))).toBeLessThanOrEqual(OWN_BOB + 1e-3);
        if (Math.abs(rise) > 0.3) moved++;
      }
    }
    // Ironvale's swell is the heavy one: without wave-riding these props would sit in the crests
    if (id === 'ironvale') expect(moved).toBeGreaterThan(5);
    c.runtime.dispose();
  }, T);

  it('a scripted wave event lifts a mine', () => {
    const c = course('solaris');
    c.runtime.setMode('gauntlet');
    const i = c.layout.hazards.findIndex((h) => h.kind === 'mine');
    const d = c.layout.hazards[i]!;
    const t = 12;
    const calm = c.at(d, d.h ?? 0, t);
    c.water.addEvent({
      shape: 'ring', x: calm.x + 24, z: calm.z, baseY: calm.y, dirX: 0, dirZ: 0, speed: 24, amplitude: 2, width: 3,
      halfSpan: 55, duration: 3, delay: 0,
    }, t - 1);
    const surged = c.at(d, d.h ?? 0, t);
    expect(surged.rise - calm.rise).toBeGreaterThan(0.4);
    c.lookAt(calm.x, calm.y, calm.z);
    c.runtime.update(0.2, t, c.camera, c.world(t));
    const drawn = instance(c.runtime.group, 'hazards:mines', slots(c.runtime.group, 'hazards:mines')[i]!);
    expect(Math.abs(drawn.y - (calm.y + FLOAT_Y.mine + surged.rise))).toBeLessThanOrEqual(OWN_BOB + 1e-3);
    c.runtime.dispose();
  }, T);

  it('rafts ride the waves and fixed architecture does not', () => {
    const c = course('ironvale');
    const t = 23.4;
    c.runtime.update(1 / 60, t, c.camera, c.world(t));
    let rafts = 0;
    let moved = 0;
    c.layout.destructibles.forEach((d, i) => {
      const group = c.runtime.group.getObjectByName(`destructible:${i}:${d.kind}`)!;
      if (d.kind !== 'raft') {
        expect(group.position.y).toBe(0);
        return;
      }
      rafts++;
      const rise = Math.max(-3, Math.min(3, c.at(d, d.h ?? 0, t).rise));
      expect(group.position.y).toBeCloseTo(rise, 5);
      if (Math.abs(rise) > 0.1) moved++;
    });
    expect(rafts).toBeGreaterThanOrEqual(8);
    expect(moved).toBeGreaterThan(0);
    c.runtime.dispose();
  }, T);

  it.each(IDS)('%s: surface canisters ride the waves; aerial cores float only where the grab test does', (id) => {
    const c = course(id);
    const t = 31.7;
    const beat = c.water.beatSwellField !== null; // that course's grab test floats every canister
    expect(beat).toBe(id === 'synesthesia');
    for (let i = 0; i < c.layout.pickups.length; i++) {
      const p = c.layout.pickups[i]!;
      const a = c.at(p, p.h ?? 1.2, t);
      c.lookAt(a.x, a.y, a.z);
      c.runtime.update(1 / 60, t, c.camera, c.world(t));
      const slot = slots(c.runtime.group, 'pickups:caps')[i]!;
      expect(slot).toBeGreaterThanOrEqual(0);
      const rise = beat || (p.h ?? 1.2) <= SURFACE_PICKUP_MAX_H ? a.rise : 0;
      expect(Math.abs(instance(c.runtime.group, 'pickups:caps', slot).y - (a.y + rise))).toBeLessThanOrEqual(0.25 + 1e-3);
    }
    c.runtime.dispose();
  }, T);
});

describe('magnet grab', () => {
  /** Draws pickup 0, collects it with boat 0 standing 3 m to its side, and returns what is drawn `dt` later. */
  function collect(id: PlayableTrackId, withBoats: boolean) {
    const c = course(id);
    const k = 0;
    const p = c.layout.pickups[k]!;
    const t = 5;
    const a = c.at(p, p.h ?? 1.2, t);
    c.lookAt(a.x, a.y, a.z);
    const w = c.world(t);
    c.runtime.update(1 / 60, t, c.camera, w);
    const boat = { root: { position: new THREE.Vector3(a.x + 3, a.y + a.rise - 1, a.z), quaternion: new THREE.Quaternion() } };
    if (withBoats) c.runtime.setBoats([boat]);
    c.bus.emit('pickup', 0, 0, a, 0, k);
    w.pickupReadyAt[k] = t + 12;
    const step = (dt: number) => {
      c.runtime.update(dt, t, c.camera, w);
      const slot = slots(c.runtime.group, 'pickups:caps')[k]!;
      return slot < 0 ? null : instance(c.runtime.group, 'pickups:caps', slot);
    };
    return { c, a, step };
  }

  it.each(['solaris', 'synesthesia'] as const)('%s: the canister arcs into the boat within 120 ms and is gone', (id) => {
    const { c, a, step } = collect(id, true);
    const early = step(MAGNET_S * 0.4)!;
    const late = step(MAGNET_S * 0.45)!;
    expect(early.x - a.x).toBeGreaterThan(0.2);
    expect(late.x).toBeGreaterThan(early.x);
    expect(late.x - a.x).toBeLessThanOrEqual(3);
    expect(late.scale).toBeLessThan(early.scale);
    const after = step(MAGNET_S * 0.3);
    expect(after === null || after.scale < 1e-6).toBe(true);
    c.runtime.dispose();
  }, T);

  it('without drawn boats it shrinks where it was', () => {
    const { c, a, step } = collect('solaris', false);
    const drawn = step(MAGNET_S * 0.5)!;
    expect(drawn.x).toBeCloseTo(a.x, 3);
    expect(drawn.z).toBeCloseTo(a.z, 3);
    c.runtime.dispose();
  }, T);
});

describe('moving lamps and waterfall emitters', () => {
  it('the light pool re-reads the height of a moving source only', () => {
    const pool = new RuntimeLightPool(new THREE.Group(), { spots: 0, points: 2 });
    const moving = pool.add({ x: 0, y: 1, z: 0, color: '#ffffff', intensity: 100, distance: 30, moving: true });
    const fixed = pool.add({ x: 2, y: 1, z: 0, color: '#ffffff', intensity: 100, distance: 30 });
    const camera = new THREE.PerspectiveCamera();
    pool.update(1, 0, camera);
    moving.y = 2.5;
    fixed.y = 9;
    pool.update(1, 1, camera);
    expect(pool.pointLights.map((l) => l.position.y).sort()).toEqual([1, 2.5]);
    pool.dispose();
  });

  it('lists every cascade with its reach; the neon course has none', () => {
    const solaris = course('solaris');
    expect(solaris.runtime.waterfallEmitters.length).toBeGreaterThan(3);
    for (const e of solaris.runtime.waterfallEmitters) {
      expect(Number.isFinite(e.x + e.y + e.z)).toBe(true);
      expect(e.radius).toBeGreaterThan(0);
    }
    // the same list drives ambience(): standing in a cascade reads full proximity
    const first = solaris.runtime.waterfallEmitters[0]!;
    expect(solaris.runtime.ambience(new THREE.Vector3(first.x, first.y, first.z)).waterfall).toBe(1);
    solaris.runtime.dispose();
    const syn = course('synesthesia');
    expect(syn.runtime.waterfallEmitters).toHaveLength(0);
    syn.runtime.dispose();
  }, T);
});
