import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { positionWorld } from 'three/tsl';
import { EXTREME_KNOBS, setExtremeKnobOverride } from '../src/core/quality';
import {
  EXTREME_WATER_DETAIL_REACH, EXTREME_WATER_LOD_DISTANCES, WATER_SHADOW_SLOTS, WaterSunShadow, waterDetailReach,
  waterLodDistances, waterSunShadowEnabled,
} from '../src/water/WaterSunShadow';

/** Three cascade shadows as the pipeline hands them over, once three has given each a map. */
function cascades(size = 2048): THREE.DirectionalLightShadow[] {
  return [2.2, 1.6, 0.5].map((radius) => {
    const shadow = new THREE.DirectionalLight().shadow;
    shadow.mapSize.set(size, size);
    shadow.radius = radius;
    const map = new THREE.RenderTarget(size, size);
    map.depthTexture = new THREE.DepthTexture(size, size);
    shadow.map = map as unknown as typeof shadow.map;
    return shadow;
  });
}
const mapOf = (s: THREE.DirectionalLightShadow) => s.map as unknown as THREE.RenderTarget;

function expectReleased(sun: WaterSunShadow): void {
  expect(sun.active).toBe(false);
  for (const slot of sun.slots) {
    expect(slot.map.value).toBe(slot.placeholder);
    expect(slot.enabled.value).toBe(0);
    expect((slot.matrix.value as THREE.Matrix4).equals(new THREE.Matrix4())).toBe(true);
  }
}

describe('WaterSunShadow', () => {
  it('starts fully lit on three separate comparison placeholders', () => {
    const sun = new WaterSunShadow();
    expect(sun.slots).toHaveLength(WATER_SHADOW_SLOTS);
    expectReleased(sun);
    // shared placeholders would be merged into one binding by three
    expect(new Set(sun.slots.map((s) => s.placeholder.uuid)).size).toBe(WATER_SHADOW_SLOTS);
    for (const slot of sun.slots) expect(slot.placeholder.compareFunction).toBe(THREE.LessEqualCompare);
    const reversed = new WaterSunShadow({ reversedDepth: true });
    expect(reversed.slots[0]!.placeholder.compareFunction).toBe(THREE.GreaterEqualCompare);
  });

  it('stays off until every cascade has a map', () => {
    const sun = new WaterSunShadow();
    const full = cascades();
    expect(sun.update([])).toBe(false);
    expect(sun.update(full.slice(0, 2))).toBe(false);
    const missing = cascades();
    missing[2]!.map = null;
    expect(sun.update(missing)).toBe(false);
    expectReleased(sun);
    expect(sun.update(full)).toBe(true);
    expect(sun.update(missing)).toBe(false);
    expectReleased(sun);
  });

  it('binds each depth map and the LIVE shadow matrix', () => {
    const sun = new WaterSunShadow();
    const shadows = cascades();
    expect(sun.update(shadows)).toBe(true);
    shadows.forEach((shadow, i) => {
      const slot = sun.slots[i]!;
      expect(slot.map.value).toBe(mapOf(shadow).depthTexture);
      expect(slot.matrix.value).toBe(shadow.matrix);
      expect(slot.enabled.value).toBe(1);
    });
    expect((sun.slots[0]!.radius.value as THREE.Vector2).x).toBeCloseTo(2.2 / 2048, 9);
    expect((sun.slots[2]!.radius.value as THREE.Vector2).y).toBeCloseTo(1 / 2048, 9); // never under one texel

    // three rewrites the matrix during the shadow pass, after update(): the uniform must see it
    const light = new THREE.DirectionalLight();
    light.position.set(40, 80, 20);
    light.updateMatrixWorld();
    light.target.updateMatrixWorld();
    const before = (sun.slots[0]!.matrix.value as THREE.Matrix4).clone();
    shadows[0]!.updateMatrices(light);
    expect((sun.slots[0]!.matrix.value as THREE.Matrix4).equals(before)).toBe(false);
  });

  it('lets go of a map the moment it is freed, and re-points after a rig rebuild', () => {
    const sun = new WaterSunShadow();
    const old = cascades(2048);
    sun.update(old);
    sun.update(old);
    mapOf(old[1]!).dispose();
    expectReleased(sun);
    expect(sun.update(old)).toBe(false); // a stale list cannot bring a freed map back
    expectReleased(sun);

    const rebuilt = cascades(3072);
    expect(sun.update(rebuilt)).toBe(true);
    expect(sun.slots[1]!.matrix.value).toBe(rebuilt[1]!.matrix);
    expect(sun.slots[1]!.map.value).toBe(mapOf(rebuilt[1]!).depthTexture);
    mapOf(old[0]!).dispose(); // the old rig finishing its cleanup changes nothing
    expect(sun.active).toBe(true);
  });

  it('frees its placeholders and ignores everything once disposed', () => {
    const sun = new WaterSunShadow();
    let freed = 0;
    for (const slot of sun.slots) slot.placeholder.addEventListener('dispose', () => freed++);
    const shadows = cascades();
    sun.update(shadows);
    sun.dispose();
    sun.dispose();
    expect(freed).toBe(WATER_SHADOW_SLOTS);
    expect(sun.update(shadows)).toBe(false);
    expectReleased(sun);
  });

  it('builds its shader nodes', () => {
    const sun = new WaterSunShadow();
    expect(sun.visibility(positionWorld)).toBeTruthy();
    expect(sun.sunFactor(positionWorld)).toBeTruthy();
  });
});

describe('water resolvers', () => {
  afterEach(() => setExtremeKnobOverride(null));
  const base = [105, 240, 560] as const;

  it('gives shadows only to HIGH QUALITY on WebGPU', () => {
    expect(waterSunShadowEnabled('extreme', true)).toBe(true);
    expect(waterSunShadowEnabled('extreme', false)).toBe(false);
    expect(waterSunShadowEnabled('extreme', true, true)).toBe(false); // a storm sky keeps its sheen
    for (const preset of ['ultra', 'high', 'medium', 'low'] as const) {
      expect(waterSunShadowEnabled(preset, true)).toBe(false);
    }
    setExtremeKnobOverride([...EXTREME_KNOBS]);
    expect(waterSunShadowEnabled('extreme', true)).toBe(false);
  });

  it('keeps the preset LOD distances and detail reach unless waterLod is on', () => {
    setExtremeKnobOverride(['waterLod']);
    expect(waterLodDistances('extreme', true, base)).toBe(base);
    expect(waterDetailReach('extreme', true)).toBe(1);
    setExtremeKnobOverride(null);
    expect(waterDetailReach('extreme', true)).toBe(EXTREME_WATER_DETAIL_REACH);
    expect(waterDetailReach('extreme', false)).toBe(1);
    for (const preset of ['ultra', 'high', 'medium', 'low'] as const) expect(waterDetailReach(preset, true)).toBe(1);
    expect(waterLodDistances('extreme', true, base)).toBe(EXTREME_WATER_LOD_DISTANCES);
    expect(waterLodDistances('extreme', false, base)).toBe(base);
    expect(waterLodDistances('ultra', true, base)).toBe(base);
  });
});
