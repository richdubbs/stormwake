/**
 * CALDERA ABYSS budget: what the scenery costs at each quality preset, against the product limits of the new courses (the same
 * numbers as NEW_COURSE_LIMITS in tests/tracks-budget.test.ts, which runs the full chase-view model; this file checks the course's
 * own parts: static chunks, meshes, triangles, light pool, shadow casters, the cosmetic families that low and medium drop, and that
 * density scales down with the preset).
 *
 * Measured numbers are printed with the verbose reporter:
 *   STORMWAKE_READY=caldera npx vitest run tests/caldera-budget.test.ts --exclude '**\/.claude/**' --reporter=verbose --disableConsoleIntercept
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import type { QualityPreset } from '../src/core/types';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { LIGHT_POOL_BY_QUALITY, MAX_REAL_LIGHTS, type RuntimeLightPool } from '../src/tracks/scenery/runtime/LightPool';
import { cosmeticDrops } from '../src/tracks/scenery/runtime/budgetConfig';

const T = 240_000;
const QUALITIES: QualityPreset[] = ['ultra', 'high', 'medium', 'low'];
const layout = getTrackLayout('caldera');
const spline = new TrackSpline(layout.branches);

/**
 * Static chunks and meshes are the product limits of the new courses (tests/tracks-budget.test.ts NEW_COURSE_LIMITS). Triangles
 * (indexed geometry, as counted here) were raised for Caldera alone after art round 4, about 4 % above the product figure at
 * ultra, high and medium: relief on the bare walls, humped lava-flow ramps, the open derrick, the Great Geyser's stepped foot and
 * churned foam replaced shapes players could not read. The written exception is CALDERA_CEILING in tests/tracks-budget.test.ts.
 * (Measured after round 4: ultra 937k, high 835k, medium 538k.)
 */
const LIMITS: Record<QualityPreset, { kitMeshes: number; meshes: number; triangles: number }> = {
  extreme: { kitMeshes: 60, meshes: 260, triangles: 952000 },
  ultra: { kitMeshes: 60, meshes: 260, triangles: 952000 },
  high: { kitMeshes: 60, meshes: 260, triangles: 848000 },
  medium: { kitMeshes: 120, meshes: 340, triangles: 547000 },
  low: { kitMeshes: 100, meshes: 330, triangles: 450000 },
};

interface Measured {
  kitMeshes: number;
  meshes: number;
  triangles: number;
  casters: string[];
  lights: number;
  poolSources: number;
  sprites: number;
  cosmetics: Array<{ name: string; visible: boolean; layer: boolean }>;
  rigCasts: boolean[];
}

const cache = new Map<QualityPreset, Measured>();

function measure(quality: QualityPreset): Measured {
  const hit = cache.get(quality);
  if (hit) return hit;
  const materials = createFlatMaterialLibrary();
  const runtime = buildTrackRuntime({ layout, spline, materials, quality, bus: new EventBus() });
  const cam = new THREE.PerspectiveCamera();
  const drops = cosmeticDrops(quality);
  const m: Measured = { kitMeshes: 0, meshes: 0, triangles: 0, casters: [], lights: 0, poolSources: 0, sprites: 0, cosmetics: [], rigCasts: [] };
  runtime.group.traverse((o) => {
    if ((o as THREE.Light).isLight) m.lights++;
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    m.meshes++;
    if (o.name.startsWith('kit:')) m.kitMeshes++;
    const idx = mesh.geometry.getIndex();
    m.triangles += idx ? idx.count / 3 : 0;
    if (mesh.castShadow && o.name.includes('caldera:')) m.casters.push(o.name);
    if (o.name.startsWith('caldera:rigSteel')) m.rigCasts.push(mesh.castShadow);
    if (o.name.includes('caldera:embers') || o.name.includes('caldera:ash') || o.name.includes('caldera:fallSteam')) {
      const g = mesh.geometry as THREE.InstancedBufferGeometry;
      m.sprites += Number.isFinite(g.instanceCount) ? g.instanceCount : g.getAttribute('aOrg')?.count ?? 0;
    }
    if (drops.some((re) => re.test(o.name))) m.cosmetics.push({ name: o.name, visible: o.visible, layer: o.layers.test(cam.layers) });
  });
  m.poolSources = (runtime as unknown as { lights: RuntimeLightPool }).lights.count;
  runtime.dispose();
  materials.dispose();
  cache.set(quality, m);
  return m;
}

describe.each(QUALITIES)('caldera budget at %s', (q) => {
  it('stays inside the new courses\' static chunk, mesh and triangle limits', () => {
    const m = measure(q);
    const lim = LIMITS[q];
    expect(m.kitMeshes, 'static kit chunks').toBeLessThanOrEqual(lim.kitMeshes);
    expect(m.meshes, 'meshes').toBeLessThanOrEqual(lim.meshes);
    expect(m.triangles, 'triangles').toBeLessThanOrEqual(lim.triangles);
    // the course's rock looks stand in the terrain's own three kinds, so the static pieces pack into few chunks
    expect(m.kitMeshes).toBeGreaterThan(12);
    // eslint-disable-next-line no-console
    console.info(`caldera budget ${q}: kit ${m.kitMeshes}/${lim.kitMeshes} meshes ${m.meshes}/${lim.meshes} tris ${Math.round(m.triangles / 1000)}k/${Math.round(lim.triangles / 1000)}k lights ${m.lights} sources ${m.poolSources}`);
  }, T);

  it('keeps the light pool inside its real-light budget and feeds it the magma underlight', () => {
    const m = measure(q);
    const cfg = LIGHT_POOL_BY_QUALITY[q];
    expect(m.lights).toBeLessThanOrEqual(cfg.spots + cfg.points);
    expect(m.lights).toBeLessThanOrEqual(MAX_REAL_LIGHTS);
    // the course adds dozens of lit sources (markers, lamps, lava, the rig): the pool picks the best few near the camera
    expect(m.poolSources).toBeGreaterThan(40);
  }, T);

  it('casts shadows from no caldera part on the presets without shadow distance (objects have no shadowDist)', () => {
    const m = measure(q);
    if (q === 'ultra' || q === 'high') {
      expect(m.rigCasts.length).toBeGreaterThan(0);
      expect(m.rigCasts.every(Boolean)).toBe(true);
    } else {
      expect(m.casters).toEqual([]);
      expect(m.rigCasts.every((c) => !c)).toBe(true);
    }
  }, T);
});

describe('caldera cosmetic families and density', () => {
  it('names its buoys so medium and low drop them (a layer the camera never renders), and keeps them on ultra and high', () => {
    for (const q of ['medium', 'low'] as const) {
      const m = measure(q);
      expect(m.cosmetics.some((c) => c.name.includes('caldera:buoys'))).toBe(true);
      for (const c of m.cosmetics) expect(c.layer, `${c.name} on ${q}`).toBe(false);
    }
    for (const q of ['ultra', 'high'] as const) expect(measure(q).cosmetics).toEqual([]);
  }, T);

  it('thins the sprite fields with the preset: the embers, the ash and the steam of the falls are never denser on a lower preset', () => {
    const counts = QUALITIES.map((q) => measure(q).sprites);
    for (let i = 1; i < counts.length; i++) expect(counts[i]!, `${QUALITIES[i]} vs ${QUALITIES[i - 1]}`).toBeLessThanOrEqual(counts[i - 1]!);
    expect(counts[0]!).toBeGreaterThan(counts[3]!);
  }, T);

  it('builds fewer triangles on every lower preset', () => {
    const tris = QUALITIES.map((q) => measure(q).triangles);
    for (let i = 1; i < tris.length; i++) expect(tris[i]!).toBeLessThan(tris[i - 1]!);
  }, T);
});
