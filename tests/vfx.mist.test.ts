/**
 * Standing mist volumes: placement is copied when a course is activated, density stays live. Checked on the layer alone,
 * through the particle system (which copies the list), and end to end with the real catastrophe scenery of both courses,
 * whose barge and bridge animate the density of the volumes they registered.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import type { WorldState } from '../src/core/contracts';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import type { MistVolume, PlayableTrackId, WaterSampler } from '../src/core/types';
import { createVFXSystem } from '../src/rendering/GPUVFXSystem';
import { createMistVolumeLayer, type MistVolumeLayer } from '../src/rendering/vfx/mistVolumes';
import { createSpriteAtlases } from '../src/rendering/vfx/textures';
import { createSharedUniforms } from '../src/rendering/vfx/uniforms';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { activeNewCourseIds } from './support/courses';

const volume = (x: number, density: number): MistVolume => ({ x, y: 0, z: 0, radius: 10, height: 8, density });
const layer = (): MistVolumeLayer => createMistVolumeLayer(createSharedUniforms(), createSpriteAtlases(), null, 420);

describe('mist volume densities', () => {
  it('follows the source objects every frame, clamped to 0..1, without waiting for a reselection', () => {
    const mist = layer();
    const surge = volume(0, 0); // like the bridge: invisible until the impact
    const steady = volume(30, 0.35);
    const camera = new THREE.Vector3(0, 5, 20);
    mist.set([surge, steady]);
    mist.update(10, camera);
    expect(mist.uploadedDensity(surge)).toBe(0);
    // four frames inside one 0.4 s selection window, rising past the clamp like the bridge peak (1.15)
    for (const [i, d] of [0.3, 0.7, 1.15, 0.5].entries()) {
      surge.density = d;
      mist.update(10 + (i + 1) / 60, camera);
      expect(mist.uploadedDensity(surge)).toBeCloseTo(Math.min(1, d), 6);
    }
    surge.density = -0.2;
    mist.update(10.1, camera);
    expect(mist.uploadedDensity(surge)).toBe(0);
    expect(mist.uploadedDensity(steady)).toBeCloseTo(0.35, 6);
    mist.dispose();
  });

  it('keeps each density with its own volume across nearest-N reselection and a new course', () => {
    const mist = layer();
    // more volumes than the 32 that can be active, each with a distinct density
    const many = Array.from({ length: 50 }, (_, i) => volume(i * 100, (i + 1) / 100));
    const camera = new THREE.Vector3(0, 0, 0);
    mist.set(many);
    expect(mist.update(0, camera)).toBe(32);
    expect(mist.uploadedDensity(many[0]!)).toBeCloseTo(0.01, 6);
    expect(mist.uploadedDensity(many[49]!)).toBeNull();
    camera.x = 4900;
    mist.update(1, camera);
    expect(mist.uploadedDensity(many[49]!)).toBeCloseTo(0.5, 6);
    expect(mist.uploadedDensity(many[0]!)).toBeNull();
    for (const v of many) {
      const d = mist.uploadedDensity(v);
      if (d !== null) expect(d).toBeCloseTo(v.density, 6);
    }
    // a shorter list: nothing of the old selection may be read through it
    const next = [volume(0, 0.9)];
    mist.set(next);
    expect(mist.uploadedDensity(many[49]!)).toBeNull();
    expect(mist.update(1.01, camera)).toBe(1);
    expect(mist.uploadedDensity(next[0]!)).toBeCloseTo(0.9, 6);
    mist.set([]);
    expect(mist.update(1.02, camera)).toBe(0);
    mist.dispose();
  });

  it('stays live through the particle system, which copies the list, and through a quality rebuild', () => {
    const renderer = { backend: { isWebGPUBackend: true }, compute() {} } as unknown as THREE.WebGPURenderer;
    const system = createVFXSystem(renderer, 'high');
    const volumes = (): MistVolumeLayer => (system as unknown as { res: { volumes: MistVolumeLayer } }).res.volumes;
    const flat: WaterSampler = {
      sample(_x, _y, _z, _t, _cursor, out) {
        out.height = 0; out.nx = 0; out.ny = 1; out.nz = 0; out.wake = 0;
        return out;
      },
    };
    const camera = new THREE.PerspectiveCamera();
    const surge = volume(0, 0);
    system.setMistVolumes([surge]);
    system.update(1 / 60, 5, camera, [], [], flat);
    surge.density = 0.8;
    system.update(1 / 60, 5 + 1 / 60, camera, [], [], flat);
    expect(volumes().uploadedDensity(surge)).toBeCloseTo(0.8, 6);
    system.setQuality('medium');
    surge.density = 0.4;
    system.update(1 / 60, 5 + 2 / 60, camera, [], [], flat);
    expect(volumes().uploadedDensity(surge)).toBeCloseTo(0.4, 6);
    system.dispose();
  });
});

describe('catastrophe mist surges reach the particle system', () => {
  it.each(['solaris', 'ironvale', ...activeNewCourseIds()] as PlayableTrackId[])('%s: the splash mist of the real scenery rises after the impact', { timeout: 120000 }, (id) => {
    const layout = getTrackLayout(id);
    const spline = new TrackSpline(layout.branches);
    const materials = createFlatMaterialLibrary();
    const runtime = buildTrackRuntime({ layout, spline, materials, quality: 'high', bus: new EventBus() });
    const cat = layout.catastrophes[0]!;
    const world: WorldState = {
      time: 100, mode: 'arcade', leaderLap: 2, leaderMainS: 0,
      pickupReadyAt: new Float64Array(layout.pickups.length), destroyed: new Uint8Array(layout.destructibles.length),
      hazardReadyAt: new Float64Array(layout.hazards.length), gateOpen: new Float32Array(layout.gates.length).fill(1),
      catastrophes: [{ id: cat.id, phase: 0, triggeredAt: -1, impactAt: -1 }],
    };
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(cat.x, cat.y + 12, cat.z + 60);
    camera.updateMatrixWorld(true);
    runtime.update(1 / 60, world.time, camera, world);

    // exactly what Stage.activate and the system do: a shallow copy of the live list, taken before the impact
    const mist = layer();
    mist.set(runtime.mistVolumes.slice());
    mist.update(world.time, camera.position);
    const before = runtime.mistVolumes.map((v) => v.density);

    const state = world.catastrophes[0]!;
    state.phase = 2;
    state.triggeredAt = 100;
    state.impactAt = 100 + cat.impactDelay;
    const surged = new Map<MistVolume, number>(); // volume -> highest density the particles were given
    for (let frame = 0; frame <= 600; frame++) {
      world.time = state.impactAt + frame / 60;
      runtime.update(1 / 60, world.time, camera, world);
      mist.update(world.time, camera.position);
      runtime.mistVolumes.forEach((v, i) => {
        if (v.density === before[i] && !surged.has(v)) return;
        const uploaded = mist.uploadedDensity(v);
        expect(uploaded, `${id} surge volume ${i} is among the active volumes next to the impact`).not.toBeNull();
        expect(uploaded!).toBeCloseTo(Math.max(0, Math.min(1, v.density)), 6);
        surged.set(v, Math.max(surged.get(v) ?? 0, uploaded!));
      });
    }
    expect(surged.size, 'volumes the impact animates').toBe(2);
    for (const [v, peak] of surged) expect(peak, `peak density at radius ${v.radius}`).toBeGreaterThan(0.5);

    mist.dispose();
    runtime.dispose();
    materials.dispose();
  });
});
