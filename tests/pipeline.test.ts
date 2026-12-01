/** Headless tests for the render pipeline's pure logic. GPU behaviour is checked by dev/pipeline.html. */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { DEG } from '../src/core/math';
import { EXTREME_KNOBS, setExtremeKnobOverride, type ExtremeKnob } from '../src/core/quality';
import type { QualityPreset } from '../src/core/types';
import { drawScale, onDrawScaleChange } from '../src/rendering/drawScale';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { MAX_ACTIVE_BEAMS, VolumetricBeams } from '../src/rendering/WeatherBeams';
import {
  MAX_BUFFER_PIXELS, MAX_BUFFER_SIDE, RendererPipeline, clampResolutionScale, exposeForWarmup, renderPixelRatio,
  SUPERSAMPLE_FACTOR, SUPERSAMPLE_MAX_PIXELS, supersampledPixelRatio, skipFramebufferCopiesDuringPrecompile,
  type RendererPipelineOptions,
} from '../src/rendering/RendererPipeline';
import { LightningDirector } from '../src/rendering/WeatherLightning';
import { LENS_MAX_LIFE, LensDropletSim, LensKind } from '../src/rendering/WeatherLensSim';
import { createSkyNoiseData } from '../src/rendering/SkyNoise';
import {
  cascadeBreaks, cascadeFov, FLASH_PEAK_INTENSITY, SHADOW_CONFIG, shadowConfigFor, SkySunRig,
} from '../src/rendering/SkySunRig';
import { SkyRig } from '../src/rendering/SkyRig';
import { featuresForQuality, type PostFeatures } from '../src/rendering/PostEffectsTSL';

const DT = 1 / 60;

function runLens(sim: LensDropletSim, seconds: number, wind = 0): void {
  for (let i = 0; i < Math.round(seconds / DT); i++) sim.update(DT, wind);
}

function strikeTimes(director: LightningDirector, seconds: number): number[] {
  const times: number[] = [];
  for (let t = 0; t < seconds; t += DT) if (director.update(DT)) times.push(t);
  return times;
}

describe('LightningDirector', () => {
  it('never strikes while disabled', () => {
    const d = new LightningDirector(1);
    expect(strikeTimes(d, 60)).toHaveLength(0);
    expect(d.envelope).toBe(0);
  });

  it('strikes every 8-16 s after an early first strike', () => {
    const d = new LightningDirector(7);
    d.setEnabled(true);
    const times = strikeTimes(d, 300);
    expect(times[0]!).toBeGreaterThanOrEqual(2.9);
    expect(times[0]!).toBeLessThanOrEqual(7.1);
    expect(times.length).toBeGreaterThan(15);
    for (let i = 1; i < times.length; i++) {
      const gap = times[i]! - times[i - 1]!;
      expect(gap).toBeGreaterThanOrEqual(8 - 2 * DT);
      expect(gap).toBeLessThanOrEqual(16 + 2 * DT);
    }
  });

  it('produces a short flickering envelope in 0..1 that returns to zero', () => {
    const d = new LightningDirector(3);
    d.trigger(1);
    let peak = d.envelope;
    for (let t = 0; t < 2.5; t += DT) {
      d.update(DT);
      expect(d.envelope).toBeGreaterThanOrEqual(0);
      expect(d.envelope).toBeLessThanOrEqual(1);
      peak = Math.max(peak, d.envelope);
    }
    expect(peak).toBeGreaterThan(0.6);
    expect(d.envelope).toBe(0);
  });

  it('aims the discharge above the horizon and honours a requested azimuth', () => {
    const d = new LightningDirector(5);
    d.trigger(0.9, 1.2);
    expect(d.direction.length()).toBeCloseTo(1, 6);
    expect(d.direction.y).toBeGreaterThan(0.4);
    expect(Math.atan2(d.direction.x, d.direction.z)).toBeCloseTo(1.2, 5);
  });

  it('is deterministic for a seed and clears when disabled', () => {
    const a = new LightningDirector(11);
    const b = new LightningDirector(11);
    a.setEnabled(true);
    b.setEnabled(true);
    expect(strikeTimes(a, 60)).toEqual(strikeTimes(b, 60));
    a.trigger();
    a.setEnabled(false);
    expect(a.envelope).toBe(0);
    expect(a.timeToNext).toBe(Infinity);
  });
});

describe('LensDropletSim', () => {
  it('beads water on impact and evaporates it over about 2.2 s', () => {
    const sim = new LensDropletSim(640, 1);
    const a = new Float32Array(640 * 4);
    const b = new Float32Array(640 * 4);
    // visible water on the glass: sum of alpha x droplet area (object counts include trails).
    // Streak films are drawn at roughly a third of a droplet's optical weight.
    const visible = (): number => {
      const n = sim.writeInstances(a, b);
      let sum = 0;
      for (let i = 0; i < n; i++) {
        const weight = b[i * 4 + 3] === LensKind.Streak ? 0.3 : 1;
        sum += weight * b[i * 4 + 1]! * a[i * 4 + 2]! ** 2 * a[i * 4 + 3]!;
      }
      return sum;
    };
    sim.addWater(0.5);
    expect(sim.activeCount).toBeGreaterThan(30);
    expect(sim.sliderCount).toBeGreaterThan(1);
    runLens(sim, 0.2);
    const fresh = visible();
    runLens(sim, 0.9); // 1.1 s
    expect(visible()).toBeGreaterThan(fresh * 0.25);
    runLens(sim, 1.1); // 2.2 s: nearly gone
    expect(visible()).toBeLessThan(fresh * 0.15);
    // and bone dry shortly after: no trail outlives its runner by more than a moment
    runLens(sim, LENS_MAX_LIFE + 0.4 - 2.2);
    expect(sim.activeCount).toBe(0);
    expect(sim.isDry).toBe(true);
  });

  it('slides heavy drops downward and leaves trails', () => {
    const sim = new LensDropletSim(640, 2);
    sim.addWater(0.5);
    const start: { i: number; y: number }[] = [];
    for (let i = 0; i < sim.capacity; i++) {
      if (sim.kind[i] === LensKind.Slider) start.push({ i, y: sim.y[i]! });
    }
    runLens(sim, 0.7);
    const fell = start.filter(({ i, y }) => sim.kind[i] === LensKind.Slider && sim.y[i]! > y + 0.02);
    expect(fell.length).toBeGreaterThan(0);
    let streaks = 0;
    let beads = 0;
    for (let i = 0; i < sim.capacity; i++) {
      if (sim.kind[i] === LensKind.Streak) streaks++;
      if (sim.kind[i] === LensKind.TrailBead) beads++;
    }
    expect(streaks).toBeGreaterThan(3);
    expect(beads).toBeGreaterThan(3);
  });

  it('only sheets the whole lens for a drench, then drains', () => {
    const sim = new LensDropletSim(640, 3);
    sim.addWater(0.4);
    expect(sim.sheet).toBe(0);
    sim.addWater(1);
    expect(sim.sheet).toBeCloseTo(1, 5);
    runLens(sim, 0.4);
    expect(sim.sheet).toBeLessThan(0.5);
    runLens(sim, 2);
    expect(sim.sheet).toBe(0);
  });

  it('accumulates tiny per-frame impulses and never exceeds capacity', () => {
    const drizzle = new LensDropletSim(640, 4);
    for (let i = 0; i < 60; i++) {
      drizzle.addWater(0.004);
      drizzle.update(DT);
    }
    expect(drizzle.activeCount).toBeGreaterThan(8);

    const flood = new LensDropletSim(96, 5);
    for (let i = 0; i < 240; i++) {
      flood.addWater(1);
      flood.update(DT, 1);
      expect(flood.activeCount).toBeLessThanOrEqual(96);
      expect(flood.sliderCount).toBeGreaterThanOrEqual(0);
    }
  });

  it('keeps the live count consistent and writes finite instance data', () => {
    const sim = new LensDropletSim(256, 6);
    const a = new Float32Array(256 * 4);
    const b = new Float32Array(256 * 4);
    for (let i = 0; i < 400; i++) {
      if (i % 25 === 0) sim.addWater(0.35);
      sim.addRain(DT, 1);
      sim.update(DT, (i % 100) / 100);
      let live = 0;
      let sliders = 0;
      for (let k = 0; k < sim.capacity; k++) {
        if (sim.kind[k] !== LensKind.Free) live++;
        if (sim.kind[k] === LensKind.Slider) sliders++;
      }
      expect(sim.activeCount).toBe(live);
      expect(sim.sliderCount).toBe(sliders);
      const n = sim.writeInstances(a, b);
      expect(n).toBe(live);
      for (let k = 0; k < n * 4; k++) {
        expect(Number.isFinite(a[k]!)).toBe(true);
        expect(Number.isFinite(b[k]!)).toBe(true);
      }
    }
    sim.clear();
    expect(sim.activeCount).toBe(0);
    expect(sim.writeInstances(a, b)).toBe(0);
  });

  it('ignores zero, negative and NaN impulses', () => {
    const sim = new LensDropletSim(64, 7);
    sim.addWater(0);
    sim.addWater(-1);
    sim.addWater(Number.NaN);
    sim.addRain(DT, 0);
    expect(sim.isDry).toBe(true);
  });
});

describe('shadow cascades', () => {
  it('splits at 35 / 140 / 550 m for a long far plane', () => {
    const out = cascadeBreaks(SHADOW_CONFIG.ultra.splits, 7000, []);
    expect(out[0]!).toBeCloseTo(35 / 550, 6);
    expect(out[1]!).toBeCloseTo(140 / 550, 6);
    expect(out[2]).toBe(1);
  });

  it('stays strictly increasing when the camera far plane is short', () => {
    for (const far of [10, 60, 150, 400]) {
      const out = cascadeBreaks(SHADOW_CONFIG.ultra.splits, far, []);
      expect(out).toHaveLength(3);
      expect(out[0]!).toBeGreaterThan(0);
      expect(out[1]!).toBeGreaterThan(out[0]!);
      expect(out[2]).toBe(1);
      expect(out[1]!).toBeLessThan(1);
    }
  });

  it('uses 2048 maps on ultra, 1024 on medium and one cascade count everywhere', () => {
    expect(SHADOW_CONFIG.ultra.mapSize).toBe(2048);
    expect(SHADOW_CONFIG.medium.mapSize).toBe(1024);
    for (const config of Object.values(SHADOW_CONFIG)) expect(config.splits).toHaveLength(3);
  });
});

describe('cascade fit under the speed FOV warp', () => {
  it('re-fits only a few times across a boost, and never fits narrower than the camera', () => {
    let fit = -1;
    let changes = 0;
    // accelerate 66 -> 89 degrees, wobble at the top, then ease back down
    const path: number[] = [];
    for (let i = 0; i <= 120; i++) path.push(66 + 23 * (i / 120));
    for (let i = 0; i < 120; i++) path.push(88 + Math.sin(i / 3) * 1.2);
    for (let i = 120; i >= 0; i--) path.push(66 + 23 * (i / 120));
    for (const fov of path) {
      const next = cascadeFov(fov, fit);
      if (next !== fit) changes++;
      fit = next;
      expect(fit).toBeGreaterThanOrEqual(fov);
      expect(fit - fov).toBeLessThan(21);
    }
    expect(changes).toBeLessThanOrEqual(7);
  });

  it('leaves the real camera projection untouched', () => {
    const rig = new SkySunRig('ultra');
    const camera = new THREE.PerspectiveCamera(68, 16 / 9, 0.3, 7000);
    const csm = rig.csm as unknown as { _init(o: unknown): void };
    csm._init({ camera, renderer: { coordinateSystem: THREE.WebGPUCoordinateSystem, reversedDepthBuffer: false } });
    camera.updateProjectionMatrix();
    const before = camera.projectionMatrix.clone();
    rig.syncCascades(camera);
    expect(camera.fov).toBe(68);
    expect(camera.projectionMatrix.equals(before)).toBe(true);
    rig.dispose();
  });
});

describe('sky noise', () => {
  const size = 64;
  const data = createSkyNoiseData(size, 9);

  it('is deterministic and uses the full byte range in every channel', () => {
    expect(createSkyNoiseData(size, 9)).toEqual(data);
    for (let c = 0; c < 4; c++) {
      let lo = 255;
      let hi = 0;
      for (let i = c; i < data.length; i += 4) {
        lo = Math.min(lo, data[i]!);
        hi = Math.max(hi, data[i]!);
      }
      expect(lo).toBe(0);
      expect(hi).toBe(255);
    }
  });

  it('tiles: the wrap seam is no rougher than the interior', () => {
    for (let c = 0; c < 3; c++) {
      const at = (x: number, y: number) => data[(y * size + x) * 4 + c]!;
      let seam = 0;
      let inside = 0;
      for (let y = 0; y < size; y++) {
        seam += Math.abs(at(0, y) - at(size - 1, y)) + Math.abs(at(y, 0) - at(y, size - 1));
        inside += Math.abs(at(31, y) - at(32, y)) + Math.abs(at(y, 31) - at(y, 32));
      }
      expect(seam).toBeLessThan(inside * 1.8 + size);
    }
  });
});

describe('quality presets', () => {
  it('follows spec 10.1', () => {
    expect(featuresForQuality('ultra', true)).toMatchObject({ ao: true, ssr: true, bloom: 'full' });
    expect(featuresForQuality('high', true)).toMatchObject({ ao: false, ssr: true, bloom: 'full' });
    expect(featuresForQuality('medium', true)).toMatchObject({ ao: false, ssr: false, bloom: 'full' });
    expect(featuresForQuality('low', true)).toMatchObject({ ao: false, ssr: false, bloom: 'light' });
  });

  it('drops ray-marched effects on the WebGL2 fallback', () => {
    expect(featuresForQuality('ultra', false)).toMatchObject({ ao: false, ssr: false, aa: 'fxaa' });
  });

  it('always keeps some anti-aliasing, since MSAA is off', () => {
    for (const q of ['ultra', 'high', 'medium', 'low'] as const) {
      expect(featuresForQuality(q, true).aa).not.toBe('none');
      expect(featuresForQuality(q, false).aa).not.toBe('none');
    }
  });
});

describe('lightning hand-off on the one key light', () => {
  const env = TRACK_BY_ID.ironvale.environment;
  const sunDirection = new THREE.Vector3().setFromSphericalCoords(1, (90 - 6) * DEG, 250 * DEG);

  it('is dark whenever the shadow direction swaps, so shadows never visibly jump', () => {
    const rig = new SkySunRig('ultra');
    rig.configure(env, sunDirection);
    const director = new LightningDirector(17);
    director.setEnabled(true);
    const focus = new THREE.Vector3();
    const previous = new THREE.Vector3();
    const now = new THREE.Vector3();
    let previousIntensity = 0;
    let swaps = 0;
    let darkSwaps = 0;
    let peak = 0;
    for (let i = 0; i < 60 * 90; i++) {
      director.update(DT);
      rig.update(focus, null, director.envelope, director.direction, DT);
      now.copy(rig.sun.position).sub(rig.sun.target.position).normalize();
      if (i > 0 && now.angleTo(previous) > 0.05) {
        swaps++;
        // a swap into a strike is hidden by the flash itself; a swap back must be near black
        if (director.envelope > 0.2 || Math.min(previousIntensity, rig.sun.intensity) < 0.2) darkSwaps++;
      }
      previous.copy(now);
      previousIntensity = rig.sun.intensity;
      peak = Math.max(peak, rig.sun.intensity);
    }
    expect(swaps).toBeGreaterThan(8);
    expect(darkSwaps).toBe(swaps);
    expect(peak).toBeGreaterThan(4);
    expect(peak).toBeLessThanOrEqual(FLASH_PEAK_INTENSITY);
    rig.dispose();
  });

  it('brings the key light fully back between strikes', () => {
    const rig = new SkySunRig('ultra');
    rig.configure(env, sunDirection);
    const away = new THREE.Vector3(0, 1, 0);
    rig.update(new THREE.Vector3(), null, 0.8, away, DT);
    for (let i = 0; i < 90; i++) rig.update(new THREE.Vector3(), null, 0, away, DT);
    expect(rig.sun.intensity).toBeCloseTo(env.sunIntensity, 5);
    rig.dispose();
  });
});

describe('floodlight beams', () => {
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.3, 1000);
  camera.position.set(0, 3, 10);
  camera.updateMatrixWorld();

  const lamp = (z: number, flagged = true): THREE.PointLight => {
    const light = new THREE.PointLight('#ff9b26', 500, 40);
    light.position.set(0, 8, z);
    if (flagged) light.userData['volumetric'] = 1;
    return light;
  };

  it('only collects flagged point and spot lights', () => {
    const scene = new THREE.Scene();
    scene.add(lamp(-10), lamp(-20, false), new THREE.DirectionalLight(), new THREE.Group());
    const spot = new THREE.SpotLight();
    spot.userData['volumetric'] = true;
    scene.add(spot);
    const beams = new VolumetricBeams();
    expect(beams.collect(scene)).toBe(2);
  });

  it('keeps at most the eight that matter and skips hidden, dark, detached and rear lights', () => {
    const scene = new THREE.Scene();
    const many = Array.from({ length: 20 }, (_, i) => lamp(-5 - i * 6));
    const behind = lamp(120); // its whole lit sphere is behind the camera
    const dark = lamp(-3);
    dark.intensity = 0;
    const hidden = lamp(-4);
    const holder = new THREE.Group();
    holder.visible = false;
    holder.add(hidden);
    const gone = lamp(-2);
    scene.add(...many, behind, dark, holder, gone);
    const beams = new VolumetricBeams();
    beams.collect(scene);
    scene.remove(gone);
    scene.updateMatrixWorld();
    beams.update(camera);
    expect(beams.activeCount).toBe(MAX_ACTIVE_BEAMS);
    for (const l of many) l.visible = false;
    beams.update(camera);
    expect(beams.activeCount).toBe(0);
    many[19]!.visible = true;
    beams.update(camera);
    expect(beams.activeCount).toBe(1);
    beams.clear();
    expect(beams.registeredCount).toBe(0);
  });
});

describe('compile warm-up', () => {
  it('shows and un-culls everything, then restores it, without revealing hidden lights', () => {
    const root = new THREE.Scene();
    const offscreen = new THREE.Mesh();
    const debris = new THREE.Mesh();
    debris.visible = false;
    const neverCulled = new THREE.Mesh();
    neverCulled.frustumCulled = false;
    const dormantRig = new THREE.Group();
    dormantRig.visible = false;
    const dormantLight = new THREE.PointLight();
    dormantRig.add(dormantLight);
    root.add(offscreen, debris, neverCulled, dormantRig);

    const restore = exposeForWarmup(root);
    expect(offscreen.frustumCulled).toBe(false);
    expect(debris.visible).toBe(true);
    expect(dormantRig.visible).toBe(false);
    restore();
    expect(offscreen.frustumCulled).toBe(true);
    expect(debris.visible).toBe(false);
    expect(neverCulled.frustumCulled).toBe(false);
    expect(dormantRig.visible).toBe(false);
  });
});

// ───────────────────────────── HIGH QUALITY ─────────────────────────────

/** Turn on exactly these knobs. */
const onlyKnobs = (...on: ExtremeKnob[]): void => {
  setExtremeKnobOverride(EXTREME_KNOBS.filter((knob) => !on.includes(knob)));
};

const differing = (a: PostFeatures, b: PostFeatures): string[] =>
  (Object.keys(a) as (keyof PostFeatures)[]).filter((key) => a[key] !== b[key]);

const FOUR = ['low', 'medium', 'high', 'ultra'] as const;

describe('HIGH QUALITY post features', () => {
  afterEach(() => setExtremeKnobOverride(null));

  const constants = {
    ssrScale: 0.5, ssrQuality: 0.58, ssrDistance: 38, ssrBlur: 2, aoScale: 0.5, aoSamples: 16, beamSamples: 10,
  };

  it('leaves the four old presets as they were, with every knob on', () => {
    onlyKnobs(...EXTREME_KNOBS);
    const rows = {
      ultra: { ao: true, ssr: true, godrays: true, bloom: 'full', aa: 'smaa', blurTaps: 8, blurFineTaps: 6 },
      high: { ao: false, ssr: true, godrays: true, bloom: 'full', aa: 'smaa', blurTaps: 7, blurFineTaps: 5 },
      medium: { ao: false, ssr: false, godrays: true, bloom: 'full', aa: 'fxaa', blurTaps: 6, blurFineTaps: 4 },
      low: { ao: false, ssr: false, godrays: false, bloom: 'light', aa: 'fxaa', blurTaps: 5, blurFineTaps: 4 },
    } as const;
    for (const q of FOUR) {
      const lit = q !== 'low';
      expect(featuresForQuality(q, true)).toEqual({ ...rows[q], beams: lit, chroma: lit, dof: false, ...constants });
    }
  });

  it('is exactly ultra with every knob off', () => {
    setExtremeKnobOverride(EXTREME_KNOBS);
    for (const dof of [false, true]) {
      expect(featuresForQuality('extreme', true, dof)).toEqual(featuresForQuality('ultra', true, dof));
    }
  });

  it('ships with the sharper reflections and the smoother blur and beams', () => {
    expect(featuresForQuality('extreme', true)).toEqual({
      ...featuresForQuality('ultra', true), ssrScale: 0.6, blurTaps: 12, blurFineTaps: 8, beamSamples: 16,
    });
  });

  it('lets each post knob change only its own fields', () => {
    const ultra = featuresForQuality('ultra', true);
    onlyKnobs('ssr');
    expect(differing(featuresForQuality('extreme', true), ultra)).toEqual(['ssrScale']);
    expect(featuresForQuality('extreme', true).ssrScale).toBe(0.6);
    onlyKnobs('polish');
    const polished = featuresForQuality('extreme', true);
    expect(differing(polished, ultra).sort()).toEqual(['beamSamples', 'blurFineTaps', 'blurTaps']);
    expect(polished).toMatchObject({ blurTaps: 12, blurFineTaps: 8, beamSamples: 16 });
    onlyKnobs('spray', 'waterShadow', 'farView', 'farTexture', 'waterLod', 'shadowRes', 'heroRivals', 'supersample');
    expect(featuresForQuality('extreme', true)).toEqual(ultra);
  });

  it('builds what HIGH builds on the WebGL2 fallback, whatever the knobs', () => {
    onlyKnobs(...EXTREME_KNOBS);
    expect(featuresForQuality('extreme', false)).toEqual(featuresForQuality('high', false));
  });
});

describe('HIGH QUALITY shadows', () => {
  afterEach(() => setExtremeKnobOverride(null));

  it('changes only the map size, and only for extreme', () => {
    setExtremeKnobOverride(EXTREME_KNOBS);
    expect(shadowConfigFor('extreme')).toEqual(SHADOW_CONFIG.ultra);
    setExtremeKnobOverride(null);
    expect(shadowConfigFor('extreme')).toEqual({ mapSize: 3072, splits: [35, 140, 550] });
    for (const q of FOUR) expect(shadowConfigFor(q)).toBe(SHADOW_CONFIG[q]);
    const rig = new SkySunRig('extreme');
    expect(rig.sun.shadow.mapSize.width).toBe(3072);
    expect(rig.needsRebuildFor('extreme')).toBe(false);
    expect(rig.needsRebuildFor('ultra')).toBe(true);
    rig.dispose();
  });

  it('lends one cached list of cascade shadows, empty until they exist', () => {
    const rig = new SkySunRig('ultra');
    expect(rig.cascadeShadows()).toHaveLength(0);
    expect(rig.cascadeShadows()).toBe(rig.cascadeShadows());
    const camera = new THREE.PerspectiveCamera(68, 16 / 9, 0.3, 7000);
    const csm = rig.csm as unknown as { _init(o: unknown): void; lights: { shadow: unknown }[] };
    csm._init({ camera, renderer: { coordinateSystem: THREE.WebGPUCoordinateSystem, reversedDepthBuffer: false } });
    const shadows = rig.cascadeShadows();
    expect(shadows).toHaveLength(3);
    for (let i = 0; i < 3; i++) expect(shadows[i]).toBe(csm.lights[i]!.shadow);
    expect(rig.cascadeShadows()).toBe(shadows);
    rig.dispose();
  });
});

describe('framebuffer copies during precompile', () => {
  it('copies nothing, but creates the destination for the pass being compiled', () => {
    const calls: unknown[][] = [];
    const target = { name: 'scene pass' };
    const renderer = {
      _precompilationState: null as unknown,
      _textures: {
        updateRenderTarget: (t: unknown) => calls.push(['target', t]),
        updateTexture: (texture: unknown, options: unknown) => calls.push(['texture', texture, options]),
      },
      getRenderTarget: (): unknown => target,
      copyFramebufferToTexture(this: unknown, texture: unknown) { calls.push(['copy', texture, this === renderer]); },
    };
    const original = renderer.copyFramebufferToTexture;
    const restore = skipFramebufferCopiesDuringPrecompile(renderer as unknown as THREE.WebGPURenderer);
    const colour = { isFramebufferTexture: true };
    renderer.copyFramebufferToTexture(colour);
    expect(calls).toEqual([['copy', colour, true]]); // a real frame: untouched
    calls.length = 0;
    renderer._precompilationState = {};
    renderer.copyFramebufferToTexture(colour);
    expect(calls).toEqual([['target', target], ['texture', colour, { renderTarget: target }]]);
    calls.length = 0;
    renderer.getRenderTarget = () => null;
    renderer.copyFramebufferToTexture(colour);
    expect(calls).toEqual([]);
    restore();
    expect(renderer.copyFramebufferToTexture).toBe(original);
  });
});

describe('HIGH QUALITY supersampling', () => {
  afterEach(() => setExtremeKnobOverride(null));

  it('draws 1080p at 1.25 and never lowers a screen that already has more pixels', () => {
    expect(supersampledPixelRatio(1, 1920, 1080, 1.25)).toBe(1.25);
    // 1080p at 150 % scaling: a 1280 x 720 page
    expect(supersampledPixelRatio(1.5, 1280, 720, 1.25)).toBe(1.875);
    expect(supersampledPixelRatio(1, 2560, 1440, 1.25)).toBe(1);
    expect(supersampledPixelRatio(1.25, 1920, 1080, 1.25)).toBe(1.25);
    expect(supersampledPixelRatio(1, 1920, 1080, 1)).toBe(1);
    for (const [w, h] of [[1280, 720], [1600, 900], [1920, 1080], [2200, 1300]] as const) {
      const ratio = supersampledPixelRatio(1, w, h, 1.25);
      if (ratio > 1) expect(w * ratio * h * ratio).toBeLessThanOrEqual(SUPERSAMPLE_MAX_PIXELS + 1);
    }
  });

  it('follows the live switch, only for HIGH QUALITY on core WebGPU', () => {
    const renderer = fakeRenderer();
    const p = fakePipeline('high', renderer);
    expect(renderer.ratio).toBe(1);
    p.setQuality('extreme');
    expect(renderer.ratio).toBe(SUPERSAMPLE_FACTOR);
    p.setQuality('ultra');
    expect(renderer.ratio).toBe(1);
    p.dispose();
    const fallback = fakeRenderer({});
    fakePipeline('extreme', fallback).dispose();
    expect(fallback.ratio).toBe(1);
    setExtremeKnobOverride(['supersample']);
    const plain = fakeRenderer();
    fakePipeline('extreme', plain).dispose();
    expect(plain.ratio).toBe(1);
  });

  it('reports how much larger than the Resolution Scale it really draws, for the settings caption', () => {
    const seen: number[] = [];
    const off = onDrawScaleChange(() => seen.push(drawScale()));
    const p = fakePipeline('high'); // a 1280 x 720 page at DPR 1
    expect(drawScale()).toBe(1);
    p.setQuality('extreme');
    expect(drawScale()).toBe(SUPERSAMPLE_FACTOR);
    p.setResolutionScale(0.8);
    expect(drawScale()).toBe(SUPERSAMPLE_FACTOR);
    p.setResolutionScale(1.6); // the pixel cap stops at 1.875, short of 1.6 x 1.25
    expect(drawScale()).toBeCloseTo(1.875 / 1.6, 10);
    p.resize(2560, 1440); // no room left at all
    expect(drawScale()).toBe(1);
    p.resize(1280, 720);
    p.setQuality('ultra');
    expect(drawScale()).toBe(1);
    expect(seen).toEqual([SUPERSAMPLE_FACTOR, 1.875 / 1.6, 1, 1.875 / 1.6, 1]);
    p.dispose();
    off();
    const clamped = fakePipeline('extreme', fakeRenderer({})); // no core WebGPU: HIGH QUALITY draws as HIGH
    expect(drawScale()).toBe(1);
    clamped.dispose();
  });
});

describe('resolution scale', () => {
  const buffer = (dpr: number, w: number, h: number, scale: number): [number, number] => {
    const ratio = renderPixelRatio(dpr, w, h, scale);
    return [Math.floor(w * ratio), Math.floor(h * ratio)];
  };

  it('clamps to 0.6 .. 2', () => {
    expect([0.1, 0.6, 1.25, 1.7, 2, 5].map(clampResolutionScale)).toEqual([0.6, 0.6, 1.25, 1.7, 2, 2]);
    expect([Number.NaN, 0, -1].map(clampResolutionScale)).toEqual([1, 1, 1]);
  });

  it('is unchanged up to 1.25 on any screen', () => {
    for (const dpr of [1, 1.5, 2]) {
      for (const [w, h] of [[1280, 720], [1920, 1080], [3840, 2160], [8000, 2000]] as const) {
        for (const scale of [0.6, 1, 1.25]) {
          expect(renderPixelRatio(dpr, w, h, scale)).toBe(Math.min(dpr, 1.5) * scale);
        }
      }
    }
  });

  it('supersamples 1080p up to a 4K buffer at DPR 1 and 1.5', () => {
    expect(buffer(1, 1920, 1080, 1.5)).toEqual([2880, 1620]);
    expect(buffer(1, 1920, 1080, 2)).toEqual([3840, 2160]);
    expect(buffer(1.5, 1920, 1080, 2)).toEqual([3840, 2160]);
  });

  it('never goes below what 1.25 gives on a 4K screen', () => {
    expect(renderPixelRatio(1, 3840, 2160, 2)).toBe(1.25);
    // a 4K panel at 150 % scaling
    expect(renderPixelRatio(1.5, 2560, 1440, 2)).toBe(1.875);
  });

  it('keeps every capped buffer within 4K pixels and 8192 a side', () => {
    expect(buffer(1, 6000, 400, 2)[0]).toBeLessThanOrEqual(MAX_BUFFER_SIDE);
    for (const [w, h] of [[1280, 720], [2200, 1300], [3000, 1700], [3440, 900]] as const) {
      for (const dpr of [1, 1.5]) {
        if (renderPixelRatio(dpr, w, h, 2) <= Math.min(dpr, 1.5) * 1.25) continue;
        const [bw, bh] = buffer(dpr, w, h, 2);
        expect(bw * bh).toBeLessThanOrEqual(MAX_BUFFER_PIXELS);
        expect(Math.max(bw, bh)).toBeLessThanOrEqual(MAX_BUFFER_SIDE);
      }
    }
  });
});

/** Just enough renderer for the pipeline's own logic. Nothing here draws. */
function fakeRenderer(backend: Record<string, unknown> = { isWebGPUBackend: true }) {
  const seen: { name: string; self: unknown }[] = [];
  return {
    backend, seen, ratio: 0,
    shadowMap: { enabled: false, type: 0 }, toneMapping: 0, toneMappingExposure: 1, outputColorSpace: '',
    info: { autoReset: true, reset() {}, render: { drawCalls: 0, triangles: 0 } },
    domElement: { style: {} as Record<string, string>, remove() {} },
    setPixelRatio(value: number) { this.ratio = value; },
    setSize() {},
    getDrawingBufferSize: (v: THREE.Vector2) => v.set(1280, 720),
    onDeviceLost(this: unknown, _info: unknown) { seen.push({ name: 'lost', self: this }); },
    onError(this: unknown, _info: unknown) { seen.push({ name: 'error', self: this }); },
    resolveTimestampsAsync: async (type: string) => (type === 'render' ? 6.5 : 1.25),
    dispose() {},
  };
}

function fakePipeline(
  quality: QualityPreset, renderer = fakeRenderer(), extra: Partial<RendererPipelineOptions> = {},
): RendererPipeline {
  const container = { appendChild() {}, clientWidth: 1280, clientHeight: 720 };
  return new RendererPipeline(renderer as unknown as THREE.WebGPURenderer, container as unknown as HTMLElement,
    { quality, resolutionScale: 1, bus: new EventBus(), ...extra });
}

describe('pipeline hooks', () => {
  beforeAll(() => {
    vi.spyOn(SkyRig.prototype, 'captureEnvironment').mockReturnValue(new THREE.Texture());
  });
  afterAll(() => {
    vi.restoreAllMocks();
  });

  it('keeps the HIGH QUALITY choice but builds HIGH without core WebGPU', () => {
    const cases: { backend: Record<string, unknown>; active: QualityPreset }[] = [
      { backend: { isWebGPUBackend: true }, active: 'extreme' },
      { backend: { isWebGPUBackend: true, compatibilityMode: true }, active: 'high' },
      { backend: {}, active: 'high' },
    ];
    for (const { backend, active } of cases) {
      const p = fakePipeline('extreme', fakeRenderer(backend));
      expect(p.quality).toBe('extreme');
      expect(p.activeQuality).toBe(active);
      expect(p.gpuCaps()).toEqual({
        isWebGPU: backend['isWebGPUBackend'] === true, compatibilityMode: backend['compatibilityMode'] === true,
      });
      p.setQuality('ultra');
      expect(p.activeQuality).toBe('ultra');
      p.dispose();
    }
  });

  it('rebuilds nothing when the switch changes only the request: HIGH to HIGH QUALITY on WebGL2', () => {
    const p = fakePipeline('high', fakeRenderer({}));
    p.applyEnvironment(new THREE.Scene(), TRACK_BY_ID.solaris.environment);
    p.setView(new THREE.Scene(), new THREE.PerspectiveCamera());
    const built = p.features;
    expect(built).not.toBeNull();
    for (const quality of ['extreme', 'high', 'extreme'] as const) {
      p.setQuality(quality);
      expect(p.quality).toBe(quality);
      expect(p.features).toBe(built);
    }
    p.setQuality('medium');
    expect(p.features).not.toBe(built);
    p.dispose();
  });

  it('reports no shadows before the cascades exist', () => {
    const p = fakePipeline('extreme');
    expect(p.sunShadows()).toHaveLength(0);
    p.applyEnvironment(new THREE.Scene(), TRACK_BY_ID.solaris.environment);
    expect(p.sunShadows()).toHaveLength(0);
    expect(p.sunShadows()).toBe(p.sunShadows());
    p.dispose();
  });

  it('forwards device loss and GPU errors, still calling three with the renderer', () => {
    const renderer = fakeRenderer();
    const p = fakePipeline('high', renderer);
    const failures: unknown[] = [];
    const off = p.onGpuFailure((failure) => failures.push(failure));
    renderer.onError({ api: 'WebGPU', type: 'GPUValidationError', message: 'bad bind group' });
    renderer.onDeviceLost({ api: 'WebGPU', reason: null, message: 'gone' });
    expect(failures).toEqual([
      { kind: 'error', message: 'WebGPU: GPUValidationError: bad bind group' },
      { kind: 'lost', message: 'WebGPU: gone' },
    ]);
    expect(renderer.seen.map((s) => s.name)).toEqual(['error', 'lost']);
    expect(renderer.seen.every((s) => s.self === renderer)).toBe(true);
    off();
    renderer.onError({ message: 'later' });
    expect(failures).toHaveLength(2);
    expect(renderer.seen).toHaveLength(3);
    p.dispose();
  });

  it('has no GPU time unless timestamps were asked for and the backend has them', async () => {
    const run = async (trackTimestamp: boolean, supported: boolean): Promise<number | null> => {
      const renderer = fakeRenderer({ isWebGPUBackend: true, trackTimestamp: supported });
      const p = fakePipeline('high', renderer, { trackTimestamp });
      const inner = p as unknown as {
        graph: unknown; viewCamera: THREE.PerspectiveCamera; lens: { render(): void };
      };
      inner.graph = { prepare() {}, pipeline: { render() {} }, dispose() {} };
      inner.viewCamera = new THREE.PerspectiveCamera();
      inner.lens.render = () => {};
      p.render();
      await new Promise((resolve) => setTimeout(resolve, 0));
      return p.gpuTimeMs();
    };
    expect(await run(false, true)).toBeNull();
    expect(await run(true, false)).toBeNull();
    expect(await run(true, true)).toBe(7.75);
  });

  it('applies the resolution cap through the setter and on resize', () => {
    const renderer = fakeRenderer();
    const p = fakePipeline('high', renderer);
    p.setResolutionScale(2);
    expect(renderer.ratio).toBe(2);
    p.resize(3840, 2160);
    expect(renderer.ratio).toBe(1.25);
    p.dispose();
  });

  it('stops new lens rain where the course is covered, and starts each course exposed', () => {
    const p = fakePipeline('high');
    const focus = new THREE.Vector3();
    const rainFor = (seconds: number): void => {
      for (let t = 0; t < seconds; t += DT) p.update(DT, t, focus);
    };
    const scene = new THREE.Scene();
    p.applyEnvironment(scene, TRACK_BY_ID.ironvale.environment);
    p.setRainExposure(0);
    rainFor(3);
    expect(p.lensDroplets).toBe(0);
    p.setRainExposure(1);
    rainFor(3);
    expect(p.lensDroplets).toBeGreaterThan(0);
    // inside the tunnel the old drops run off instead of vanishing at once
    p.setRainExposure(0);
    p.update(DT, 3, focus);
    expect(p.lensDroplets).toBeGreaterThan(0);
    rainFor(6);
    expect(p.lensDroplets).toBe(0);
    p.applyEnvironment(scene, TRACK_BY_ID.ironvale.environment);
    rainFor(3);
    expect(p.lensDroplets).toBeGreaterThan(0);
    p.dispose();
  });

  it('kicks the radial blur for a Super Start, and it dies away by itself', () => {
    const p = fakePipeline('high');
    const { uniforms } = p as unknown as {
      uniforms: { speedBlur: { value: number }; chroma: { value: number } };
    };
    const focus = new THREE.Vector3();
    p.setSpeedEffects(0, 0);
    p.update(DT, 0, focus);
    expect(uniforms.speedBlur.value).toBe(0);
    p.kickRadialBlur();
    p.setSpeedEffects(0, 0);
    p.update(DT, DT, focus);
    expect(uniforms.speedBlur.value).toBeGreaterThan(0.35);
    expect(uniforms.chroma.value).toBeGreaterThan(0.002);
    for (let i = 0; i < 120; i++) p.update(DT, i * DT, focus);
    expect(uniforms.speedBlur.value).toBeLessThan(0.01);
    p.dispose();
  });
});
