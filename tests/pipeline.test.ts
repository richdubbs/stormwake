/** Headless tests for the render pipeline's pure logic. GPU behaviour is checked by dev/pipeline.html. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { DEG } from '../src/core/math';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { MAX_ACTIVE_BEAMS, VolumetricBeams } from '../src/rendering/WeatherBeams';
import { exposeForWarmup } from '../src/rendering/RendererPipeline';
import { LightningDirector } from '../src/rendering/WeatherLightning';
import { LENS_MAX_LIFE, LensDropletSim, LensKind } from '../src/rendering/WeatherLensSim';
import { createSkyNoiseData } from '../src/rendering/SkyNoise';
import { cascadeBreaks, cascadeFov, FLASH_PEAK_INTENSITY, SHADOW_CONFIG, SkySunRig } from '../src/rendering/SkySunRig';
import { featuresForQuality } from '../src/rendering/PostEffectsTSL';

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
