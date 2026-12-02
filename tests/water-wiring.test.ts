/**
 * The water's opt-in features: the music-reactive course style, HIGH QUALITY sun shadows and LOD reach, the compute
 * warm-up, and the guard that the shipped water shader does not change.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { beatSwell } from '../src/core/beatClock';
import { EXTREME_KNOBS, setExtremeKnobOverride } from '../src/core/quality';
import { createTrackCursor, createTrackSample, type QualityPreset } from '../src/core/types';
import { TripUniforms } from '../src/rendering/trip/TripUniforms';
import { createTestLayout, TEST_WAVES } from '../src/tracks/testTrack';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { getTrackLayout } from '../src/tracks/layouts';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { WaterField } from '../src/water/AnalyticalWaves';
import { tripSwellHeightCpu, tripWaveBound } from '../src/water/TripWaterStyle';
import { createWaterSystem, type WaterSystem } from '../src/water/WaterSystem';
import { EXTREME_WATER_LOD_DISTANCES } from '../src/water/WaterSunShadow';
import { bindings, buildShaders, fingerprint, stubRenderer, waterMesh, type Any } from './water-harness';

const testSpline = new TrackSpline(createTestLayout().branches);

async function testWater(quality: QualityPreset, renderer: Any = stubRenderer()): Promise<WaterSystem> {
  const info = TRACK_BY_ID.solaris;
  const water = createWaterSystem({
    renderer, quality, spline: testSpline, field: new WaterField(testSpline, TEST_WAVES),
    optics: info.optics, environment: info.environment,
  });
  await water.init();
  return water;
}

const synLayout = getTrackLayout('synesthesia');
const synSpline = new TrackSpline(synLayout.branches);
const synInfo = TRACK_BY_ID.synesthesia;

async function tripSystem(quality: QualityPreset, renderer: Any = stubRenderer()) {
  const field = new WaterField(synSpline, synInfo.waves);
  const trip = new TripUniforms();
  const water = createWaterSystem({
    renderer, quality, spline: synSpline, field, optics: synInfo.optics, environment: synInfo.environment,
    surfaceStyle: 'trip',
    tripWater: { uniforms: trip, zones: synLayout.trip!.zones, blendM: synLayout.trip!.blendM },
  });
  await water.init();
  return { water, field, trip, renderer };
}

afterEach(() => setExtremeKnobOverride(null));

describe('shipped water shader', () => {
  // Recorded from the shader as it was before the optional branches were added (identical text, checked on Solaris,
  // Ironvale and the test track). A change here changes how the shipped courses look: update only on purpose.
  it('is unchanged on the four old presets and on WebGL2', async () => {
    const seen: Record<string, string> = {};
    for (const preset of ['ultra', 'high', 'medium', 'low', 'webgl2'] as const) {
      const renderer = stubRenderer(preset === 'webgl2');
      const water = await testWater(preset === 'webgl2' ? 'high' : preset, renderer);
      for (const name of ['water.ribbon0', 'water.horizon'] as const) {
        const built = buildShaders(waterMesh(water.group, name), renderer);
        expect(built.problems).toEqual([]);
        seen[`${preset} ${name}`] = `${fingerprint(built.vertex)} ${fingerprint(built.fragment)}`;
      }
      expect(water.tripWater).toBeNull();
      expect(water.sunShadow).toBeNull();
      expect(waterMesh(water.group, 'water.ribbon0').geometry.getAttribute('aTrip')).toBeUndefined();
      water.dispose();
    }
    expect(seen).toMatchInlineSnapshot(`
      {
        "high water.horizon": "12342:2984021e 50016:d4ba6c22",
        "high water.ribbon0": "29055:1460f475 45402:50b3014d",
        "low water.horizon": "12258:b4e34d5c 48478:689182a8",
        "low water.ribbon0": "26889:c2936ddb 43839:69bc7206",
        "medium water.horizon": "12342:1a135396 49316:693d5b5b",
        "medium water.ribbon0": "28642:9b18d3f6 44700:d7ebe8d3",
        "ultra water.horizon": "12342:2984021e 50016:d4ba6c22",
        "ultra water.ribbon0": "29055:1460f475 45402:50b3014d",
        "webgl2 water.horizon": "11584:41aff2b5 51438:51ba988d",
        "webgl2 water.ribbon0": "23666:50220ee1 47296:a0d2c779",
      }
    `);
  }, 120000);
});

describe('HIGH QUALITY water', () => {
  const cascades = (): THREE.DirectionalLightShadow[] => [0, 1, 2].map(() => {
    const shadow = new THREE.DirectionalLight().shadow;
    const map = new THREE.RenderTarget(512, 512);
    map.depthTexture = new THREE.DepthTexture(512, 512);
    shadow.map = map as unknown as typeof shadow.map;
    return shadow;
  });

  it('samples the sun cascades within the default binding limits, and equals ULTRA with the knobs off', async () => {
    const renderer = stubRenderer();
    const water = await testWater('extreme', renderer);
    for (const name of ['water.ribbon0', 'water.horizon'] as const) {
      const built = buildShaders(waterMesh(water.group, name), renderer);
      expect(built.problems).toEqual([]);
      expect(built.fragment).toContain('stormwakeWaterShadowPcf');
      expect(built.fragment).toContain('texture_depth_2d');
      expect(built.vertex).not.toContain('stormwakeWaterShadowPcf');
      const fragment = bindings(built.fragment);
      expect(fragment.textures).toBeLessThanOrEqual(16);
      expect(fragment.samplers).toBeLessThanOrEqual(16);
      expect(fragment.uniformBuffers).toBeLessThanOrEqual(12);
      expect(bindings(built.vertex).uniformBuffers).toBeLessThanOrEqual(12);
    }
    water.dispose();

    setExtremeKnobOverride([...EXTREME_KNOBS]);
    const texts: string[] = [];
    for (const preset of ['extreme', 'ultra'] as const) {
      const plain = stubRenderer();
      const system = await testWater(preset, plain);
      expect(system.sunShadow).toBeNull();
      texts.push(fingerprint(buildShaders(waterMesh(system.group, 'water.ribbon0'), plain).fragment));
      system.dispose();
    }
    expect(texts[0]).toBe(texts[1]);
  }, 120000);

  it('binds shadow maps only on HIGH QUALITY and lets go of them on a preset switch', async () => {
    const water = await testWater('extreme');
    const shadow = water.sunShadow!;
    expect(shadow.active).toBe(false);
    water.setSunShadows([]);
    expect(shadow.active).toBe(false);
    water.setSunShadows(cascades());
    expect(shadow.active).toBe(true);
    water.setQuality('high');
    expect(water.sunShadow).toBeNull();
    expect(shadow.active).toBe(false);
    water.setSunShadows(cascades()); // harmless on the other presets
    water.setQuality('extreme');
    expect(water.sunShadow).not.toBeNull();
    water.dispose();

    const compat = await testWater('extreme', stubRenderer(true));
    expect(compat.sunShadow).toBeNull();
    compat.dispose();
  }, 60000);

  it('reaches further with its LOD knob on, and only on HIGH QUALITY', async () => {
    const lodsOf = (water: WaterSystem) => (water as unknown as { lods: readonly number[] }).lods;
    setExtremeKnobOverride([]); // every knob on
    const far = await testWater('extreme');
    expect(lodsOf(far)).toBe(EXTREME_WATER_LOD_DISTANCES);
    far.setQuality('high');
    expect(lodsOf(far)).toEqual([85, 200, 480]);
    far.dispose();
    const ultra = await testWater('ultra');
    expect(lodsOf(ultra)).toEqual([105, 240, 560]);
    ultra.dispose();
  }, 60000);
});

describe('compute warm-up', () => {
  function warmRenderer(compile: (nodes: unknown[]) => Promise<void> = async () => {}) {
    const renderer = stubRenderer();
    renderer._initialized = true;
    renderer.compileComputeAsync = vi.fn(compile);
    renderer.compute = vi.fn();
    return renderer;
  }

  it('compiles every kernel during init and dispatches none', async () => {
    const renderer = warmRenderer();
    const water = await testWater('high', renderer);
    expect(renderer.compileComputeAsync).toHaveBeenCalledTimes(1);
    const nodes = renderer.compileComputeAsync.mock.calls[0][0] as Any[];
    // FFT: spectrum, rows, columns, one assemble per cascade. Ripples: both parities' inject and resolve, two substeps.
    expect(nodes).toHaveLength(3 + 3 + 6);
    expect(new Set(nodes).size).toBe(nodes.length);
    expect(nodes.every((n) => n.isComputeNode)).toBe(true);
    expect(renderer.compute).not.toHaveBeenCalled();
    water.setQuality('medium');
    await water.warmup();
    expect(renderer.compileComputeAsync.mock.calls[1][0]).toHaveLength(3 + 2 + 6);
    water.dispose();
    await water.warmup();
    expect(renderer.compileComputeAsync).toHaveBeenCalledTimes(2);
  }, 60000);

  it('does nothing on LOW and never fails a load', async () => {
    const quiet = warmRenderer();
    (await testWater('low', quiet)).dispose();
    expect(quiet.compileComputeAsync).not.toHaveBeenCalled();
    const failing = warmRenderer(async () => { throw new Error('no device'); });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const water = await testWater('high', failing);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    water.dispose();
  }, 60000);
});

describe('music-reactive course water', () => {
  it('draws the swell physics floats boats on', async () => {
    const { water, field } = await tripSystem('high');
    const swell = field.beatSwellField!;
    expect(water.tripWater!.field).toBe(swell);
    const gerstner = field.waves.reduce((sum, w) => sum + w.amplitude, 0);
    expect(water.uniforms.waveBound.value).toBeCloseTo(gerstner + tripWaveBound(swell), 9);

    const cursor = createTrackCursor();
    const q = createTrackSample();
    const errors: number[] = [];
    let checked = 0;
    let moved = 0;
    for (const r of water.ribbonData) {
      const trip = r.trip!;
      expect(trip).toHaveLength((r.position.length / 3) * 4);
      expect(trip.every((v) => Number.isFinite(v))).toBe(true);
      for (let v = 0; v < r.position.length / 3; v += 13) {
        if (r.covered[v] || r.base[v * 4 + 3]! < 0.999) continue;
        const s = r.geo[v * 4]!;
        synSpline.sampleAt(r.branch, s, 0, q);
        if (Math.abs(r.geo[v * 4 + 1]!) > q.halfWidth) continue;
        cursor.branch = r.branch;
        cursor.s = s;
        cursor.mainS = synSpline.mainSAt(r.branch, s);
        synSpline.project(r.position[v * 3]!, r.position[v * 3 + 1]!, r.position[v * 3 + 2]!, cursor, q);
        if (q.branch !== r.branch) continue;
        for (const time of [4.1, 5.3, 77.7]) {
          const physics = q.branch === 0 ? beatSwell(q.mainS, time, swell, { h: 0, dhds: 0 }).h : 0;
          const drawn = tripSwellHeightCpu(trip[v * 4]!, trip[v * 4 + 1]!, time, swell);
          errors.push(Math.abs(drawn - physics));
          moved = Math.max(moved, Math.abs(physics));
        }
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(3000);
    expect(moved).toBeGreaterThan(0.2);
    errors.sort((a, b) => a - b);
    // Almost every sample matches physics exactly (the 99th percentile is 0). The ride is bends almost everywhere (63 % of
    // its lap is under R150, v0.2.0's course 0 %), and far out on a bend physics' own along-track distance steps by up to
    // 0.7 m where the nearest spline segment changes: 138 of 101310 samples (0.14 %), all on the inner side of an R76-221
    // bend, miss by more than 5 mm. So the bound is on the 99.5th percentile, not the 99.9th that v0.2.0's gentle course met.
    expect(errors[Math.floor(errors.length * 0.99)]!).toBeLessThan(0.0005);
    expect(errors[Math.floor(errors.length * 0.995)]!).toBeLessThan(0.005);
    // No continuous sheet can follow a step; it is worth at most this much height (measured worst: 0.0275).
    expect(errors[errors.length - 1]!).toBeLessThan(0.035);
    water.dispose();
  }, 120000);

  it('keeps aTrip continuous across the lap seam and copies the owner on merged vertices', async () => {
    const { water } = await tripSystem('high');
    const main = water.ribbonData[0]!;
    let widest = 0;
    for (const chunk of main.chunks) {
      const list = chunk.lods[0]!;
      for (let t = 0; t < list.length; t += 3) {
        const a = main.trip![list[t]! * 4]!;
        const b = main.trip![list[t + 1]! * 4]!;
        const c = main.trip![list[t + 2]! * 4]!;
        widest = Math.max(widest, Math.abs(a - b), Math.abs(a - c), Math.abs(b - c));
      }
    }
    expect(widest).toBeLessThan(5); // an unwrapped seam row, never a jump from the lap length back to 0
    const seam = (main.rows - 1) * main.columns + (main.columns - 1) / 2; // the centreline vertex of the closing row
    expect(main.trip![seam * 4]!).toBeCloseTo(synSpline.mainLength, 0);

    let merged = 0;
    const q = createTrackSample();
    for (const r of water.ribbonData) {
      for (const [v, owner] of r.owners!) {
        expect(owner.branch).toBeLessThan(r.branch);
        synSpline.sampleAt(owner.branch, owner.s, owner.u, q);
        const off = r.trip![v * 4]! - q.mainS;
        expect(Math.abs(off - Math.round(off / synSpline.mainLength) * synSpline.mainLength)).toBeLessThan(0.01);
        if (owner.branch !== 0) expect(r.trip![v * 4 + 1]).toBe(0);
        merged++;
      }
    }
    expect(merged).toBeGreaterThan(100);
    const attribute = waterMesh(water.group, 'water.ribbon0').geometry.getAttribute('aTrip');
    expect(attribute.itemSize).toBe(4);
    expect(attribute.array).toBe(main.trip);
    water.dispose();
  }, 120000);

  it.each([['high', false], ['extreme', false], ['high', true]] as const)(
    'builds within the binding limits (%s, WebGL2 %s)', async (quality, webgl) => {
      const renderer = stubRenderer(webgl);
      const { water } = await tripSystem(quality, renderer);
      for (const name of ['water.ribbon0', 'water.horizon'] as const) {
        const built = buildShaders(waterMesh(water.group, name), renderer);
        expect(built.problems).toEqual([]);
        if (name === 'water.ribbon0') expect(built.vertex).toContain('aTrip');
        else expect(built.vertex).not.toContain('aTrip');
        expect(built.fragment).toContain('vwTrip');
        if (!webgl) {
          const vertex = bindings(built.vertex);
          const fragment = bindings(built.fragment);
          expect(vertex.uniformBuffers).toBeLessThanOrEqual(12);
          expect(vertex.textures).toBeLessThanOrEqual(16);
          expect(fragment.uniformBuffers).toBeLessThanOrEqual(12);
          expect(fragment.textures).toBeLessThanOrEqual(16);
          expect(fragment.samplers).toBeLessThanOrEqual(16);
        }
      }
      water.dispose();
    }, 120000,
  );

  it('follows the unwrapped sim time and survives a quality switch', async () => {
    const { water, field } = await tripSystem('high');
    const camera = new THREE.PerspectiveCamera();
    const phase = () => water.tripWater!.uSwellPhase.value as number;
    const renderer = (water as unknown as { opts: { renderer: Any } }).opts.renderer;
    renderer.compute = vi.fn();
    water.update(1 / 60, 3601.3, camera, new THREE.Vector3(), []);
    const late = phase();
    water.tripWater!.update(3601.3);
    expect(late).toBe(phase());
    expect(water.tripWater!.uSwellAmp.value).toBeGreaterThan(0);
    const bound = water.uniforms.waveBound.value;
    water.setQuality('low');
    expect(water.uniforms.waveBound.value).toBe(bound); // counted once
    expect(water.tripWater!.field).toBe(field.beatSwellField);
    water.dispose();
  }, 120000);
});
