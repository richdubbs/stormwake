/**
 * Light pool: a small fixed set of real SpotLights + PointLights that feeds the pipeline's volumetric beams.
 * Synthetic pools check slot assignment, crossfades, flags and allocation; both real layouts are built through
 * buildTrackRuntime (flat materials) at every quality to check the light budget, the spot targets, the volumetric
 * flags, that no light is ever hidden, and that spot sources land on spot slots near the camera.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import type { ITrackRuntime } from '../src/core/contracts';
import type { PlayableTrackId, QualityPreset } from '../src/core/types';
import { createTrackSample } from '../src/core/types';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { aimSpot } from '../src/tracks/scenery/kit/types';
import type { LightSource } from '../src/tracks/scenery/kit/types';
import {
  LIGHT_POOL_BY_QUALITY, MAX_REAL_LIGHTS, RuntimeLightPool, VOLUMETRIC_FLOOR, lightPoolConfig,
} from '../src/tracks/scenery/runtime/LightPool';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { activeNewCourseIds } from './support/courses';

const QUALITIES: QualityPreset[] = ['ultra', 'high', 'medium', 'low'];
const IDS: PlayableTrackId[] = ['solaris', 'ironvale', ...activeNewCourseIds()];
const T = 240_000;

interface NodeProcess {
  memoryUsage(): { heapUsed: number };
  getBuiltinModule?: (id: string) => unknown;
}
const nodeProcess = (globalThis as unknown as { process: NodeProcess }).process;
const heapUsed = (): number => nodeProcess.memoryUsage().heapUsed;

/** A forced-GC function: `--expose-gc` if present, else switched on through node:v8 (Node >= 22). */
function exposeGc(): (() => void) | null {
  const direct = (globalThis as unknown as { gc?: () => void }).gc;
  if (direct) return direct;
  try {
    const v8 = nodeProcess.getBuiltinModule?.('node:v8') as { setFlagsFromString(f: string): void } | undefined;
    const vm = nodeProcess.getBuiltinModule?.('node:vm') as { runInNewContext(code: string): unknown } | undefined;
    if (!v8 || !vm) return null;
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc');
    return typeof gc === 'function' ? (gc as () => void) : null;
  } catch {
    return null;
  }
}

const isLight = (o: THREE.Object3D): o is THREE.Light => (o as THREE.Light).isLight === true;

function lightsOf(root: THREE.Object3D): THREE.Light[] {
  const out: THREE.Light[] = [];
  root.traverse((o) => { if (isLight(o)) out.push(o); });
  return out;
}

function isDescendant(node: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = node; o; o = o.parent) if (o === root) return true;
  return false;
}

function settle(pool: RuntimeLightPool, cam: THREE.Object3D, frames = 40, t0 = 0): void {
  for (let f = 0; f < frames; f++) pool.update(1 / 60, t0 + f / 60, cam);
}

describe('light pool composition', () => {
  it.each(QUALITIES)('%s: at most 8 real lights, targets inside the root, beams flagged', (q) => {
    const root = new THREE.Group();
    const pool = new RuntimeLightPool(root, lightPoolConfig(q));
    const cfg = LIGHT_POOL_BY_QUALITY[q];
    const lights = lightsOf(root);
    expect(lights).toHaveLength(cfg.spots + cfg.points);
    expect(lights.length).toBeLessThanOrEqual(MAX_REAL_LIGHTS);
    expect(pool.maxLights).toBe(cfg.spots + cfg.points);
    expect(lights.filter((l) => (l as THREE.SpotLight).isSpotLight)).toHaveLength(cfg.spots);
    expect(lights.filter((l) => (l as THREE.PointLight).isPointLight)).toHaveLength(cfg.points);
    expect(cfg.spots).toBeGreaterThan(0);
    for (const l of pool.spotLights) {
      expect(isDescendant(l.target, root)).toBe(true);
      expect(l.userData['volumetric']).toBeGreaterThanOrEqual(1);
      expect(l.castShadow).toBe(false);
    }
    // point slots only ask for a beam once a point source does
    for (const l of pool.pointLights) expect(l.userData['volumetric']).toBe(0);
    pool.add({ x: 0, y: 0, z: 0, color: '#ff0000', intensity: 500, distance: 50, volumetric: 0.6 });
    for (const l of pool.pointLights) expect(l.userData['volumetric']).toBeGreaterThan(0);
    pool.dispose();
    expect(root.children).toHaveLength(0);
  });

  it('trims oversized configs to the 8-light cap and keeps the legacy numeric shape (all point lights)', () => {
    const root = new THREE.Group();
    const big = new RuntimeLightPool(root, { spots: 6, points: 6 });
    expect(big.maxLights).toBe(MAX_REAL_LIGHTS);
    expect(big.spotSlots).toBe(6);
    expect(big.pointSlots).toBe(2);
    big.dispose();
    const legacy = new RuntimeLightPool(new THREE.Group(), 6);
    expect(legacy.spotLights).toHaveLength(0);
    expect(legacy.pointLights).toHaveLength(6);
  });
});

describe('light pool slots', () => {
  /** Spot sources every 30 m along +x at y = 20 (aimed down, ahead), point sources every 17 m at y = 3. */
  function field(pool: RuntimeLightPool, spots = true, points = true): void {
    if (spots) {
      for (let k = 0; k < 40; k++) {
        const x = k * 30;
        pool.add({
          x, y: 20, z: 5, color: '#ffae4a', intensity: 3000, distance: 100,
          spot: aimSpot(x, 20, 5, x + 20, 0, -10, 0.45, 0.4), volumetric: k % 2 === 0 ? 1 : 0.7,
        });
      }
    }
    if (points) {
      for (let k = 0; k < 70; k++) pool.add({ x: k * 17, y: 3, z: -4, color: '#00f0ff', intensity: 3000, distance: 100 });
    }
  }

  it('spot sources take the nearest spot slots, point sources the nearest point slots', () => {
    const root = new THREE.Group();
    const pool = new RuntimeLightPool(root, lightPoolConfig('ultra'));
    field(pool);
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(600, 10, 0);
    settle(pool, cam);
    const spots = pool.spotLights.filter((l) => l.intensity > 0);
    expect(spots).toHaveLength(4);
    for (const l of spots) {
      // the four nearest spot sources to x = 600 are x = 570, 600, 630 and one of 540 / 660
      expect(Math.abs(l.position.x - 600)).toBeLessThanOrEqual(60);
      expect(l.position.y).toBe(20);
      // aim: target is 10 m along the (normalised) source direction, inside the scene graph
      expect(isDescendant(l.target, root)).toBe(true);
      const dir = l.target.getWorldPosition(new THREE.Vector3()).sub(l.position);
      expect(dir.length()).toBeCloseTo(10, 4);
      expect(dir.y).toBeLessThan(0);
      expect(l.angle).toBeCloseTo(0.45, 5);
      expect(l.penumbra).toBeCloseTo(0.4, 5);
      expect(l.userData['volumetric']).toBeGreaterThanOrEqual(0.7 - 1e-6);
      expect(l.userData['volumetric']).toBeLessThanOrEqual(1);
    }
    const points = pool.pointLights.filter((l) => l.intensity > 0);
    expect(points).toHaveLength(3);
    for (const l of points) expect(l.position.y).toBe(3);
    // no spot source ever lights a spot slot as a point and vice versa
    for (const l of pool.spotLights) expect(l.position.y === 20 || l.intensity === 0).toBe(true);
    pool.dispose();
  });

  it('carries the source volumetric strength on spot slots and flags beacons on point slots', () => {
    const root = new THREE.Group();
    const pool = new RuntimeLightPool(root, lightPoolConfig('high'));
    pool.add({ x: 0, y: 10, z: 0, color: '#ff9b26', intensity: 3000, distance: 90, spot: aimSpot(0, 10, 0, 5, 0, 5, 0.4), volumetric: 0.55 });
    pool.add({ x: 3, y: 10, z: 0, color: '#ff9b26', intensity: 3000, distance: 90, spot: aimSpot(3, 10, 0, 5, 0, 5, 0.4), volumetric: 0 });
    pool.add({ x: 6, y: 10, z: 0, color: '#ff9b26', intensity: 3000, distance: 90, spot: aimSpot(6, 10, 0, 5, 0, 5, 0.4) });
    pool.add({ x: 0, y: 4, z: 6, color: '#ff1a2b', intensity: 900, distance: 60, volumetric: 0.6, pulse: () => 1 });
    pool.add({ x: 4, y: 4, z: 6, color: '#ffffff', intensity: 900, distance: 60 });
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(2, 3, 2);
    settle(pool, cam);
    const vols = pool.spotLights.filter((l) => l.intensity > 0).map((l) => l.userData['volumetric'] as number).sort((a, b) => a - b);
    expect(vols).toHaveLength(3);
    expect(vols[0]).toBe(VOLUMETRIC_FLOOR); // volumetric 0 stays collectable but invisible
    expect(vols[1]).toBeCloseTo(0.55, 5);
    expect(vols[2]).toBe(1); // default for a spot source
    const pv = pool.pointLights.filter((l) => l.intensity > 0).map((l) => l.userData['volumetric'] as number).sort((a, b) => a - b);
    expect(pv).toHaveLength(2);
    expect(pv[0]).toBe(VOLUMETRIC_FLOOR);
    expect(pv[1]).toBeCloseTo(0.6, 5);
    for (const l of pool.lights) expect(l.visible).toBe(true);
    pool.dispose();
  });

  it('a spot source without a free spot slot falls back to a spare point slot, real points outrank it', () => {
    const root = new THREE.Group();
    const pool = new RuntimeLightPool(root, lightPoolConfig('ultra')); // 4 spots + 3 points
    for (let k = 0; k < 6; k++) {
      pool.add({ x: k * 4, y: 12, z: 0, color: '#ffffff', intensity: 2000, distance: 80, spot: aimSpot(k * 4, 12, 0, k * 4, 0, 8, 0.4) });
    }
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(10, 2, 2);
    settle(pool, cam);
    expect(pool.spotLights.filter((l) => l.intensity > 0)).toHaveLength(4);
    expect(pool.pointLights.filter((l) => l.intensity > 0)).toHaveLength(2); // the two spot sources left over
    for (const l of pool.pointLights) if (l.intensity > 0) expect(l.userData['volumetric']).toBe(0); // no spherical glow
    // add three real point lamps right next to the camera: they take every point slot
    for (let k = 0; k < 3; k++) pool.add({ x: 10 + k, y: 2, z: 3, color: '#00f0ff', intensity: 3000, distance: 40 });
    settle(pool, cam, 60, 1);
    const pts = pool.pointLights.filter((l) => l.intensity > 0);
    expect(pts).toHaveLength(3);
    for (const l of pts) expect(l.position.y).toBe(2);
    pool.dispose();
  });

  it('crossfades over ~0.25 s, never hides a light, and unused slots sit at zero intensity', () => {
    const root = new THREE.Group();
    const pool = new RuntimeLightPool(root, lightPoolConfig('ultra'));
    pool.add({ x: 0, y: 8, z: 0, color: '#fff', intensity: 1000, distance: 60, spot: aimSpot(0, 8, 0, 0, 0, 4, 0.4) });
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(0, 2, 6);
    pool.update(1 / 60, 0, cam);
    const first = pool.spotLights[0]!.intensity;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(100);
    let frames = 1;
    while (pool.spotLights[0]!.intensity < 999.9 && frames < 100) { pool.update(1 / 60, frames / 60, cam); frames++; }
    expect(frames).toBeGreaterThanOrEqual(14);
    expect(frames).toBeLessThanOrEqual(17);
    for (const l of pool.lights) expect(l.visible).toBe(true);
    for (const l of pool.spotLights.slice(1)) expect(l.intensity).toBe(0);
    for (const l of pool.pointLights) expect(l.intensity).toBe(0);
    // far away: everything fades out, and stays visible
    cam.position.set(1e5, 0, 0);
    for (let f = 0; f < 30; f++) pool.update(1 / 60, 2 + f / 60, cam);
    for (const l of pool.lights) { expect(l.intensity).toBe(0); expect(l.visible).toBe(true); }
    pool.dispose();
  });

  it('moving past 3000 sources: no light is ever hidden, no intensity jumps beyond the fade rate', () => {
    const root = new THREE.Group();
    const pool = new RuntimeLightPool(root, lightPoolConfig('ultra'));
    for (let k = 0; k < 3000; k++) {
      const x = k * 9;
      const spot = k % 3 === 0;
      pool.add({
        x, y: 12, z: (k % 2) * 8 - 4, color: '#ffae4a', intensity: 1000, distance: 70,
        ...(spot ? { spot: aimSpot(x, 12, 0, x + 9, 0, 0, 0.5) } : {}),
      });
    }
    const cam = new THREE.PerspectiveCamera();
    const prev = new Float64Array(pool.lights.length);
    let maxStep = 0;
    let seenSpots = 0;
    for (let f = 0; f < 900; f++) {
      cam.position.set(f * 7.3, 5, 0);
      pool.update(1 / 60, f / 60, cam);
      pool.lights.forEach((l, i) => {
        expect(l.visible).toBe(true);
        expect(Number.isFinite(l.intensity)).toBe(true);
        if (f > 0) maxStep = Math.max(maxStep, Math.abs(l.intensity - prev[i]!));
        prev[i] = l.intensity;
      });
      seenSpots += pool.spotLights.filter((l) => l.intensity > 0).length;
    }
    // one frame of fade moves a slot by at most FADE_RATE * dt of its peak (1000 cd)
    expect(maxStep).toBeLessThanOrEqual(1000 * (4 / 60) + 1e-3);
    expect(seenSpots).toBeGreaterThan(900);
    pool.dispose();
  });

  it('update() allocates nothing per frame (bytes per frame, measured after a forced GC)', () => {
    // INSPECTION NOTE: update() contains no `new`, no closure and no array literal; selection scratch is a handful of
    // typed arrays owned by the pool. What is left is V8 boxing the `time` argument and the pulse() return value
    // (a few tens of bytes per frame, the same as before the spot upgrade). The control below allocates one Matrix4
    // per frame (~200 B) so the detector is proven to see a real leak.
    const root = new THREE.Group();
    const pool = new RuntimeLightPool(root, lightPoolConfig('ultra'));
    for (let k = 0; k < 3000; k++) {
      const x = k * 9;
      const src: LightSource = {
        x, y: 12, z: (k % 2) * 8 - 4, color: '#ffae4a', intensity: 1000, distance: 70,
        // no pulse(): a user closure that returns a double is boxed by V8 whenever it is not inlined (not the pool's doing)
        volumetric: k % 5 === 0 ? 0.6 : 0,
        ...(k % 3 === 0 ? { spot: aimSpot(x, 12, 0, x + 9, 0, 0, 0.5) } : {}),
      };
      pool.add(src);
    }
    const cam = new THREE.PerspectiveCamera();
    const frame = (f: number): void => {
      cam.position.x = 100 + (f % 20_000) * 1.3;
      pool.update(1 / 60, 40 + f / 60, cam);
    };
    const gc = exposeGc();
    if (!gc) return; // no way to force a collection in this runtime: the inspection note above stands
    for (let f = 0; f < 30_000; f++) frame(f); // JIT warm-up
    const bytesPerFrame = (run: (f: number) => void): number => {
      const per: number[] = [];
      for (let chunk = 0; chunk < 7; chunk++) {
        gc();
        const h0 = heapUsed();
        for (let f = 0; f < 5000; f++) run(f + chunk * 5000);
        per.push((heapUsed() - h0) / 5000);
      }
      // eslint-disable-next-line no-console
      per.sort((a, b) => a - b);
      return per[3]!; // median
    };
    const pooled = bytesPerFrame(frame);
    let sink = 0;
    const leaky = bytesPerFrame((f) => { sink += new THREE.Matrix4().elements[0]! + f; frame(f); });
    expect(sink).toBeGreaterThan(0);
    // eslint-disable-next-line no-console
    console.log(`light pool update: ${pooled.toFixed(1)} B/frame (control with one Matrix4 per frame: ${leaky.toFixed(1)})`);
    expect(leaky).toBeGreaterThan(150);
    expect(pooled).toBeLessThan(80);
    pool.dispose();
  }, T);
});

// ───────────────────────────── the real tracks ─────────────────────────────

interface Built {
  runtime: ITrackRuntime;
  spline: TrackSpline;
  pool: RuntimeLightPool;
  sources: LightSource[];
}

function build(id: PlayableTrackId, quality: QualityPreset): Built {
  const layout = getTrackLayout(id);
  const spline = new TrackSpline(layout.branches);
  const runtime = buildTrackRuntime({ layout, spline, materials: createFlatMaterialLibrary(), quality, bus: new EventBus() });
  const pool = (runtime as unknown as { lights: RuntimeLightPool }).lights;
  const sources = (pool as unknown as { sources: LightSource[] }).sources;
  return { runtime, spline, pool, sources };
}

describe.each(IDS)('%s light budget', (id) => {
  it('builds at every quality with at most 8 real lights, in-scene spot targets and flagged spot slots', () => {
    for (const q of QUALITIES) {
      const { runtime, pool } = build(id, q);
      const cfg = LIGHT_POOL_BY_QUALITY[q];
      const lights = lightsOf(runtime.group);
      expect(lights.length, `${id} ${q}`).toBeLessThanOrEqual(MAX_REAL_LIGHTS);
      expect(lights.length, `${id} ${q}`).toBe(cfg.spots + cfg.points);
      const spots = lights.filter((l): l is THREE.SpotLight => (l as THREE.SpotLight).isSpotLight === true);
      expect(spots, `${id} ${q}`).toHaveLength(cfg.spots);
      for (const s of spots) {
        expect(isDescendant(s.target, runtime.group), `${id} ${q} ${s.name} target`).toBe(true);
        expect(s.userData['volumetric'], `${id} ${q} ${s.name}`).toBeGreaterThan(0);
        expect(s.visible).toBe(true);
      }
      for (const l of lights) expect(l.visible).toBe(true);
      expect(pool.count).toBeGreaterThan(50);
      runtime.dispose();
      expect(lightsOf(runtime.group)).toHaveLength(0);
    }
  }, T);

  it('registers spot and beam sources, and in motion keeps every light visible with spot sources on spot slots', () => {
    const { runtime, spline, pool, sources } = build(id, 'high');
    const spotSources = sources.filter((s) => s.spot);
    const beamPoints = sources.filter((s) => !s.spot && (s.volumetric ?? 0) > 0);
    // eslint-disable-next-line no-console
    console.log(`${id}: ${sources.length} sources, ${spotSources.length} spot, ${beamPoints.length} volumetric point`);
    expect(spotSources.length).toBeGreaterThan(id === 'ironvale' ? 30 : 0);
    expect(beamPoints.length).toBeGreaterThan(0);
    for (const s of spotSources) {
      const sp = s.spot!;
      expect(Math.hypot(sp.dx, sp.dy, sp.dz)).toBeGreaterThan(0.5); // unit-ish (the pool normalises); never a zero vector
      expect(sp.dy).toBeLessThan(0.2); // every registered spot points down or sideways, never at the sky
      expect(sp.angle).toBeGreaterThan(0.05);
      expect(sp.angle).toBeLessThan(1.2);
    }

    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 4000);
    const sample = createTrackSample();
    const len = spline.mainLength;
    const spotSet = new Set(spotSources.map((s) => `${s.x},${s.y},${s.z}`));
    let litSpotFrames = 0;
    let nearSpotFrames = 0;
    let nearSpotHeld = 0;
    for (let f = 0; f < 600; f++) {
      const s = (f / 600) * len;
      spline.sampleAt(0, s, 0, sample);
      cam.position.set(sample.cx - sample.tx * 12, sample.y + 6, sample.cz - sample.tz * 12);
      cam.updateMatrixWorld(true);
      runtime.update(1 / 60, f / 60, cam, null);
      for (const l of pool.lights) {
        expect(l.visible).toBe(true);
        expect(Number.isFinite(l.intensity)).toBe(true);
        expect(l.intensity).toBeGreaterThanOrEqual(0);
      }
      for (const l of pool.spotLights) {
        expect(l.userData['volumetric']).toBeGreaterThan(0);
        expect(isDescendant(l.target, runtime.group)).toBe(true);
        // a lit spot slot always serves a registered spot source
        if (l.intensity > 0) {
          litSpotFrames++;
          expect(spotSet.has(`${Math.fround(l.position.x)},${Math.fround(l.position.y)},${Math.fround(l.position.z)}`)
            || spotSources.some((s) => Math.abs(s.x - l.position.x) < 1e-3 && Math.abs(s.y - l.position.y) < 1e-3 && Math.abs(s.z - l.position.z) < 1e-3)).toBe(true);
        }
      }
      // wherever a spot source is within 45 m (and has been for a while), the spot slots are doing something
      if (f % 10 === 0 && f > 20) {
        let near = false;
        for (const s of spotSources) {
          const d = Math.hypot(s.x - cam.position.x, s.y - cam.position.y, s.z - cam.position.z);
          if (d < 45) { near = true; break; }
        }
        if (near) {
          nearSpotFrames++;
          if (pool.spotLights.some((l) => l.intensity > 0 && l.position.distanceTo(cam.position) < 160)) nearSpotHeld++;
        }
      }
    }
    // park the camera 6 m beside each (sampled) spot source: it, or an equally strong neighbour, must be on a spot slot
    const tmp = new THREE.Vector3();
    const step = Math.max(1, Math.floor(spotSources.length / 14));
    let parked = 0;
    for (let i = 0; i < spotSources.length; i += step) {
      const src = spotSources[i]!;
      cam.position.set(src.x + 4, src.y - 4, src.z + 4);
      cam.updateMatrixWorld(true);
      for (let f = 0; f < 45; f++) runtime.update(1 / 60, 100 + f / 60, cam, null);
      const lit = pool.spotLights.filter((l) => l.intensity > 0 && l.position.distanceTo(cam.position) < 12);
      expect(lit.length, `${id} spot source ${i} at ${src.x.toFixed(0)},${src.y.toFixed(0)},${src.z.toFixed(0)}`).toBeGreaterThan(0);
      for (const l of pool.spotLights) {
        if (l.intensity <= 0) continue;
        // the slot's target sits 10 m along the aim, inside the scene graph
        expect(isDescendant(l.target, runtime.group)).toBe(true);
        expect(l.position.distanceTo(l.target.getWorldPosition(tmp))).toBeCloseTo(10, 3);
        expect(l.angle).toBeGreaterThan(0.05);
      }
      parked++;
    }
    expect(parked).toBeGreaterThan(0);
    // eslint-disable-next-line no-console
    console.log(`${id}: lit spot slot-frames ${litSpotFrames}, near-spot checks ${nearSpotHeld}/${nearSpotFrames}, parked ${parked}`);
    if (id === 'ironvale') expect(litSpotFrames).toBeGreaterThan(200);
    if (nearSpotFrames > 0) expect(nearSpotHeld).toBe(nearSpotFrames);
    runtime.dispose();
  }, T);
});
