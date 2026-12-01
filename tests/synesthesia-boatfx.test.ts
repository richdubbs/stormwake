/**
 * Boat effects and camera of the music-reactive course: soft explosions and the one foam column of The Drop, neon
 * spray, and the trip camera view with the untouched probe view the AI uses. (RainbowWakes has its tests in
 * synesthesia-visuals.test.ts.) Everything here is CPU or headless shader building; nothing is rendered.
 */
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { BOATS } from '../src/boats/boatCatalog';
import { createChaseCameraRig, type ChaseCameraRig } from '../src/camera/ChaseCameraRig';
import { CAMERA } from '../src/camera/tuning';
import { EventBus } from '../src/core/EventBus';
import { redRatio, RED_RATIO_MAX, hexToLinear } from '../src/core/flashSafety';
import { createBoatState } from '../src/core/state';
import { KT, type BoatState, type WaterSampler } from '../src/core/types';
import { createVFXSystem } from '../src/rendering/GPUVFXSystem';
import type { EmitSinks } from '../src/rendering/vfx/boatEmitters';
import { BurstQueue, SOFT_GLOW, type BurstType } from '../src/rendering/vfx/bursts';
import { CommandBuffer, EmitParams } from '../src/rendering/vfx/commands';
import {
  BUDGETS, COLOR_NEON, COLOR_PICKUP_CRIMSON, COMMAND_VEC4S, DebrisKind, GlowKind, MAX_COMMANDS, MistKind,
} from '../src/rendering/vfx/constants';
import { bindVFXEvents } from '../src/rendering/vfx/events';
import { createPool } from '../src/rendering/vfx/pool';
import { createSprayLayer } from '../src/rendering/vfx/sprayMaterial';
import { createSpriteAtlases } from '../src/rendering/vfx/textures';
import { T } from '../src/rendering/vfx/tsl';
import { createSharedUniforms, LightingState } from '../src/rendering/vfx/uniforms';
import { WaterProbe } from '../src/rendering/vfx/waterPlane';
import { createWeatherLayer } from '../src/rendering/vfx/weather';
import { createTestLayout } from '../src/tracks/testTrack';
import { TrackSpline } from '../src/tracks/TrackSpline';

const flatWater: WaterSampler = {
  sample(_x, _y, _z, _t, _cursor, out) {
    out.height = 0;
    out.nx = 0;
    out.ny = 1;
    out.nz = 0;
    out.wake = 0;
    return out;
  },
};

// ───────────────────────────── soft effects ─────────────────────────────

/** Every command a burst emits over two seconds, by pool. */
function expand(kind: BurstType, reduce = false) {
  const budget = BUDGETS.ultra;
  const queue = new BurstQueue();
  queue.setBudget(budget);
  queue.setReduceFlash(reduce);
  const probe = new WaterProbe(createSharedUniforms());
  probe.bind(flatWater, 0);
  const sinks: EmitSinks = {
    spray: new CommandBuffer(MAX_COMMANDS.spray, budget.spray), mist: new CommandBuffer(MAX_COMMANDS.mist, budget.mist),
    glow: new CommandBuffer(MAX_COMMANDS.glow, budget.glow), debris: new CommandBuffer(MAX_COMMANDS.debris, budget.debris),
    params: new EmitParams(),
  };
  queue.push(kind, 0, 0, 0, 1, 0, 0, 0);
  const pools = ['spray', 'mist', 'glow', 'debris'] as const;
  const commands = { spray: [], mist: [], glow: [], debris: [] } as Record<
    (typeof pools)[number], { kind: number; slot: number; count: number; up: number; glow: number }[]
  >;
  for (let f = 0; f < 120; f++) {
    for (const p of pools) sinks[p].begin();
    queue.update(1 / 60, probe, sinks);
    for (const p of pools) {
      for (let i = 0; i < sinks[p].count; i++) {
        const o = i * COMMAND_VEC4S;
        const v = sinks[p].vectors;
        commands[p].push({
          kind: v[o + 3]!.w % 16, slot: Math.floor(v[o + 3]!.w / 16), count: v[o + 1]!.w, up: v[o + 5]!.x,
          glow: v[o + 5]!.w,
        });
      }
    }
  }
  const total = (p: (typeof pools)[number]) => commands[p].reduce((sum, c) => sum + c.count, 0);
  return { commands, total };
}

describe('soft explosions and The Drop', () => {
  it('a soft explosion has no flame, no black smoke, no orange sparks and no glowing wreckage', () => {
    const soft = expand('softExplosion');
    const mist = new Set(soft.commands.mist.map((c) => c.kind));
    expect(mist.has(MistKind.Fire)).toBe(false);
    expect(mist.has(MistKind.Smoke)).toBe(false);
    expect(soft.commands.glow.some((c) => c.kind === GlowKind.Spark)).toBe(false);
    for (const c of soft.commands.glow) expect(c.slot).toBe(COLOR_NEON);
    for (const c of soft.commands.debris) {
      expect(c.slot).not.toBe(COLOR_NEON); // the fire slot is what makes debris glow hot
      expect([DebrisKind.Metal, DebrisKind.Wood]).toContain(c.kind);
    }
    const hard = expand('explosion');
    expect(soft.total('glow')).toBeLessThanOrEqual(hard.total('glow') * SOFT_GLOW);
    expect(soft.total('spray')).toBeGreaterThan(1200); // still a big splash
  });

  it('Reduce Flashing removes its flash and dims its glow', () => {
    const soft = expand('softExplosion');
    const reduced = expand('softExplosion', true);
    expect(soft.commands.glow.some((c) => c.kind === GlowKind.Flash)).toBe(true);
    expect(reduced.commands.glow.some((c) => c.kind === GlowKind.Flash)).toBe(false);
    expect(reduced.total('glow')).toBeLessThan(soft.total('glow') * 0.6);
    const glow = (run: ReturnType<typeof expand>) => Math.max(...run.commands.mist.map((c) => c.glow));
    expect(glow(reduced)).toBeLessThan(glow(soft));
  });

  it('the foam column of The Drop is a fraction of a geyser', () => {
    const column = expand('foamColumn');
    const geyser = expand('geyser');
    expect(column.total('spray')).toBeGreaterThan(800);
    expect(column.total('spray')).toBeLessThan(geyser.total('spray') * 0.5);
    expect(column.total('mist')).toBeLessThan(geyser.total('mist') * 0.5);
    expect(column.total('glow')).toBe(0);
    const fastest = (run: ReturnType<typeof expand>) => Math.max(...run.commands.spray.map((c) => c.up));
    expect(fastest(column)).toBeLessThan(fastest(geyser) * 0.62); // launch speed: about a third of the height
  });

  const listen = (soft: boolean) => {
    const bus = new EventBus();
    const seen: string[] = [];
    bindVFXEvents({ boats: [], soft, emit: (kind) => seen.push(kind), resetBoatHistory: () => {} }, bus);
    return { bus, seen };
  };

  it('on the soft course The Drop throws exactly one foam column, and mines explode softly', () => {
    const { bus, seen } = listen(true);
    const at = { x: -40, y: 1, z: 900 };
    bus.emit('catastrophe', -1, 1, at);
    bus.emit('splash', -1, 20, at);
    expect(seen).toEqual(['foamColumn']);
    bus.emit('explode', -1, 8, at);
    expect(seen.slice(1)).toEqual(['softExplosion']);
  });

  it('with soft effects off, every handler emits what it did before', () => {
    const { bus, seen } = listen(false);
    const at = { x: -40, y: 1, z: 900 };
    bus.emit('catastrophe', -1, 1, at);
    bus.emit('splash', -1, 20, at);
    bus.emit('explode', -1, 8, at);
    expect(seen).toEqual(['geyser', 'mist', 'explosion']);
  });
});

// ───────────────────────────── the system hooks ─────────────────────────────

const fakeRenderer = () => ({
  backend: { isWebGPUBackend: true }, computeAsync: async () => {}, compute: () => {},
}) as unknown as THREE.WebGPURenderer;

/** The parts of the system the hooks change. */
interface Inside {
  uniforms: ReturnType<typeof createSharedUniforms>;
}

describe('system hooks', () => {
  it('soft effects recolour the fire and crimson slots, and put them back', () => {
    const system = createVFXSystem(fakeRenderer(), 'high');
    const colors = (system as unknown as Inside).uniforms.boatColorData;
    const shipped = [colors[COLOR_NEON]!.getHexString(), colors[COLOR_PICKUP_CRIMSON]!.getHexString()];
    expect(shipped).toEqual(['ff5a14', 'ff2a4b']);
    system.setCourseSoftFx(true, false);
    for (const slot of [COLOR_NEON, COLOR_PICKUP_CRIMSON]) {
      expect(redRatio(colors[slot]!)).toBeLessThanOrEqual(RED_RATIO_MAX);
      expect(redRatio(hexToLinear(`#${colors[slot]!.getHexString()}`))).toBeLessThanOrEqual(RED_RATIO_MAX);
    }
    system.setCourseSoftFx(false, false);
    expect([colors[COLOR_NEON]!.getHexString(), colors[COLOR_PICKUP_CRIMSON]!.getHexString()]).toEqual(shipped);
    system.dispose();
  });

  it('direct burst() calls are softened too', () => {
    const system = createVFXSystem(fakeRenderer(), 'ultra');
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 4, 25);
    const spawn = (soft: boolean, kind: 'explosion' | 'geyser') => {
      system.clear();
      system.setCourseSoftFx(soft, false);
      system.burst(kind as 'explosion', 0, 0, 0, 1);
      system.update(1 / 60, 1, camera, [], [], flatWater);
      return system.stats().spawned;
    };
    expect(spawn(true, 'explosion')).toBeLessThan(spawn(false, 'explosion') * 0.9);
    expect(spawn(true, 'geyser')).toBeLessThan(spawn(false, 'geyser') * 0.6);
    system.dispose();
  });

  it('spray saturation relaxes the white-water clamp only while it is above zero, and stays red-safe', () => {
    const uniforms = createSharedUniforms();
    const lighting = new LightingState(uniforms);
    const tint = uniforms.foamTint.value as THREE.Color;
    lighting.setSpraySaturation(0.8); // before any course colour: nothing to saturate
    expect(tint.toArray()).toEqual([0.9, 0.95, 1]);
    lighting.setSpraySaturation(0);
    for (const hex of ['#f3e8ff', '#ff5040', '#cfe0e4']) {
      const raw = new THREE.Color(hex);
      lighting.setFoamTint(hex);
      const shipped = [0.55 + 0.45 * raw.r, 0.55 + 0.45 * raw.g, 0.55 + 0.45 * raw.b];
      expect(tint.toArray()).toEqual(shipped);
      lighting.setSpraySaturation(1);
      const chroma = (c: number[]) => Math.max(...c) - Math.min(...c);
      expect(chroma(tint.toArray()), hex).toBeGreaterThan(chroma(shipped));
      expect(redRatio(tint), hex).toBeLessThanOrEqual(RED_RATIO_MAX + 1e-6);
      for (const bad of [Number.NaN, -3, 0]) {
        lighting.setSpraySaturation(bad);
        expect(tint.toArray()).toEqual(shipped);
      }
    }
  });

  it('swaps in the neon spray mesh and back without growing, through a quality change too', () => {
    const system = createVFXSystem(fakeRenderer(), 'high');
    const sprayMaterials = () => system.group.children
      .filter((c) => c.name === 'vfx.spray').map((c) => ((c as THREE.Mesh).material as THREE.Material).name);
    const children = system.group.children.length;
    expect(sprayMaterials()).toEqual(['vfx.spray']);
    system.setSpraySaturation(0.7);
    expect(sprayMaterials()).toEqual(['vfx.spray.neon']);
    const neon = system.group.children.find((c) => c.name === 'vfx.spray')!;
    system.setSpraySaturation(0);
    expect(sprayMaterials()).toEqual(['vfx.spray']);
    system.setSpraySaturation(1);
    expect(system.group.children.find((c) => c.name === 'vfx.spray')).toBe(neon); // built once
    system.setQuality('extreme');
    expect(sprayMaterials()).toEqual(['vfx.spray.neon']);
    expect(system.group.children.length).toBe(children);
    system.setSpraySaturation(0);
    expect(sprayMaterials()).toEqual(['vfx.spray']);
    system.dispose();
    expect(system.group.children.length).toBe(0);
  });
});

// ───────────────────────────── shader graphs ─────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** A renderer that is never initialised, stubbed just enough for the node builders. */
function stubRenderer(webgl: boolean): Any {
  const canvas = { style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => null, setAttribute() {} };
  const renderer: Any = new THREE.WebGPURenderer({ canvas: canvas as Any, forceWebGL: webgl });
  renderer.hasFeature = () => false;
  renderer.hasCompatibility = () => false;
  renderer.backend.compatibilityMode = false;
  renderer.backend.extensions = { has: () => false, get: () => null };
  renderer.backend.gl = { getParameter: () => 16 };
  renderer._bindings = { getSharedBindGroup: (g: Any) => g };
  renderer.backend.utils = renderer.backend.utils ?? {};
  renderer.backend.utils.getTextureSampleData = () => ({ samples: 1, primarySamples: 1, isMSAA: false });
  renderer.backend.utils.getPreferredCanvasFormat = () => 'bgra8unorm';
  const target = new THREE.RenderTarget(1280, 720, { samples: 0 });
  renderer.getRenderTarget = () => target;
  renderer.backend.device = { features: new Set(), limits: { maxUniformBufferBindingSize: 65536 } };
  renderer.backend.hasFeature = () => false;
  return renderer;
}

function buildShaders(mesh: THREE.Object3D, webgl: boolean) {
  const problems: string[] = [];
  const collect = (...args: unknown[]) => problems.push(args.map(String).join(' '));
  const spies = [vi.spyOn(console, 'error').mockImplementation(collect),
    vi.spyOn(console, 'warn').mockImplementation(collect)];
  try {
    const renderer = stubRenderer(webgl);
    const Builder: Any = webgl ? (THREE as Any).GLSLNodeBuilder : (THREE as Any).WGSLNodeBuilder;
    const builder = new Builder(mesh, renderer);
    builder.scene = new THREE.Scene();
    builder.camera = new THREE.PerspectiveCamera();
    builder.material = (mesh as THREE.Mesh).material;
    builder.fogNode = null;
    builder.environmentNode = null;
    builder.renderContext = { currentSamples: 0, textures: null, depth: true, sampleCount: 1 };
    renderer._currentRenderContext = builder.renderContext;
    builder.build();
    return { code: `${builder.vertexShader}\n${builder.fragmentShader}`, problems };
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

describe('the new shader variants build', () => {
  it.each([['WGSL', false], ['GLSL', true]] as const)('%s: neon spray and the denser rain', (_name, webgl) => {
    const uniforms = createSharedUniforms();
    const atlases = createSpriteAtlases();
    const pool = createPool('spray', 1000, uniforms);
    const plain = buildShaders(createSprayLayer(pool, uniforms, atlases, null).mesh, webgl);
    const neon = buildShaders(createSprayLayer(pool, uniforms, atlases, null, T.uniform(1)).mesh, webgl);
    expect(plain.problems).toEqual([]);
    expect(neon.problems).toEqual([]);
    expect(plain.code).not.toContain('vSprayNeon');
    expect(neon.code).toContain('vSprayNeon');
    const rain = buildShaders(createWeatherLayer(uniforms, null, 24000, 700, 0.8).mesh, webgl);
    expect(rain.problems).toEqual([]);
    expect(rain.code.length).toBeGreaterThan(2000);
  });
});

// ───────────────────────────── trip view and probe view ─────────────────────────────

const spline = new TrackSpline(createTestLayout().branches);
const DT = 1 / 60;

function driven() {
  const camera = new THREE.PerspectiveCamera(66, 16 / 9, 0.1, 6000);
  const bus = new EventBus();
  const rig = createChaseCameraRig(camera, bus);
  const boat: BoatState = createBoatState(0, BOATS[0]!);
  let frame = 0;
  const run = (frames: number, each?: (f: number) => void) => {
    for (let i = 0; i < frames; i++, frame++) {
      boat.speed = (90 + 60 * Math.abs(Math.sin(frame * 0.02))) * KT;
      boat.velocity.set(0, 0, -boat.speed);
      boat.position.z -= boat.speed * DT;
      boat.steer = Math.sin(frame * 0.03);
      if (frame % 90 === 20) bus.emit('overdrive:on', 0);
      if (frame % 130 === 70) bus.emit('slam', 0, 0.7, boat.position);
      rig.update(DT, frame * DT, boat, boat.position, boat.quaternion, spline, flatWater);
      each?.(frame);
    }
  };
  return { camera, rig, boat, run };
}

const rollOf = (rig: ChaseCameraRig, camera: THREE.PerspectiveCamera): number => {
  const probe = new THREE.PerspectiveCamera();
  rig.writeProbeView(probe);
  const delta = probe.quaternion.clone().invert().multiply(camera.quaternion);
  return (2 * Math.atan2(delta.z, delta.w)) / (Math.PI / 180);
};

describe('trip camera view', () => {
  it('adds at most 4 degrees of FOV and 15 degrees of roll, eased in', () => {
    const base = driven();
    const trip = driven();
    base.run(60);
    trip.run(60);
    trip.rig.setTripView({ fovBoostDeg: 99, rollDeg: 99 });
    let lastRoll = 0;
    let fastest = 0;
    base.run(1);
    trip.run(1, () => {});
    expect(trip.camera.fov - base.camera.fov).toBeGreaterThan(0);
    expect(trip.camera.fov - base.camera.fov).toBeLessThan(1);
    lastRoll = rollOf(trip.rig, trip.camera);
    expect(lastRoll).toBeLessThan(1);
    trip.run(240, () => {
      const roll = rollOf(trip.rig, trip.camera);
      fastest = Math.max(fastest, Math.abs(roll - lastRoll) / DT);
      lastRoll = roll;
    });
    base.run(240);
    expect(trip.camera.fov - base.camera.fov).toBeCloseTo(CAMERA.trip.fovMaxDeg, 1);
    expect(lastRoll).toBeCloseTo(CAMERA.trip.rollMaxDeg, 1);
    expect(fastest).toBeLessThanOrEqual(CAMERA.trip.rollMaxDegPerS + 0.01);
    trip.rig.setTripView({ fovBoostDeg: -5, rollDeg: -400 });
    trip.run(400);
    base.run(400);
    expect(trip.camera.fov).toBeCloseTo(base.camera.fov, 1);
    expect(rollOf(trip.rig, trip.camera)).toBeCloseTo(-CAMERA.trip.rollMaxDeg, 1);
  });

  it('never moves the camera, and the probe view is what the camera would be without it', () => {
    const base = driven();
    const trip = driven();
    const probe = new THREE.PerspectiveCamera(10, 1, 1, 10);
    const expected: number[][] = [];
    base.run(600, () => {
      const c = base.camera;
      expected.push([...c.position.toArray(), ...c.quaternion.toArray(), c.fov]);
    });
    let f = 0;
    let worst = 0;
    trip.run(600, (frame) => {
      if (frame % 45 === 0) {
        trip.rig.setTripView(frame % 90 === 0 ? { fovBoostDeg: 4, rollDeg: 15 } : { fovBoostDeg: 1, rollDeg: -9 });
      }
      trip.rig.writeProbeView(probe);
      const got = [...probe.position.toArray(), ...probe.quaternion.toArray(), probe.fov];
      // The FOV write threshold (0.01 degrees) is the only difference allowed.
      for (let i = 0; i < got.length; i++) worst = Math.max(worst, Math.abs(got[i]! - expected[f]![i]!) / (i === 7 ? 100 : 1));
      f++;
    });
    expect(worst).toBeLessThan(2.1e-4);
    expect(probe.aspect).toBe(trip.camera.aspect);
    expect(probe.near).toBe(trip.camera.near);
    expect(probe.far).toBe(trip.camera.far);
    const reference = new THREE.PerspectiveCamera(probe.fov, probe.aspect, probe.near, probe.far);
    reference.updateProjectionMatrix();
    expect(probe.projectionMatrix.elements).toEqual(reference.projectionMatrix.elements);
  });

  it('null releases it completely', () => {
    const base = driven();
    const trip = driven();
    trip.rig.setTripView({ fovBoostDeg: 4, rollDeg: 15 });
    base.run(120);
    trip.run(120);
    trip.rig.setTripView(null);
    base.run(600);
    trip.run(600);
    expect(trip.camera.fov).toBeCloseTo(base.camera.fov, 1);
    expect(trip.camera.quaternion.angleTo(base.camera.quaternion)).toBeLessThan(1e-6);
    expect(trip.camera.position.distanceTo(base.camera.position)).toBeLessThan(1e-9);
  });

  it('photo mode and the podium start without it, and hand the offsets back afterwards', () => {
    const base = driven();
    const trip = driven();
    trip.rig.setTripView({ fovBoostDeg: 4, rollDeg: 15 });
    base.run(200);
    trip.run(200);
    const probe = new THREE.PerspectiveCamera();
    for (const pass of ['photo', 'podium'] as const) {
      if (pass === 'photo') trip.rig.startOrbit(trip.boat.position);
      else trip.rig.startPodium(trip.boat.position, trip.boat);
      trip.rig.updateOrbit(DT, trip.boat.position, 0.2);
      trip.rig.writeProbeView(probe);
      expect(trip.camera.fov, pass).toBe(CAMERA.fov.orbit);
      expect(probe.fov, pass).toBe(CAMERA.fov.orbit);
      expect(probe.quaternion.angleTo(trip.camera.quaternion), pass).toBeLessThan(1e-9);
      base.rig.startOrbit(base.boat.position);
      base.rig.endOrbit();
      trip.rig.endOrbit();
      expect(trip.camera.fov - base.camera.fov, pass).toBeCloseTo(CAMERA.trip.fovMaxDeg, 1);
      expect(rollOf(trip.rig, trip.camera), pass).toBeCloseTo(15, 1);
    }
  });
});
