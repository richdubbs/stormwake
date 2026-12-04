/**
 * FROSTMAW FJORD scenery budget: what the course's own scenery (terrain, markers, sky, sectors) costs at every quality, held to
 * the product limits that tests/tracks-budget.test.ts sets for the new courses (static chunks, meshes, draws) and to the
 * course's own triangle ceilings below. Invariants only, no snapshots: the limits are numbers, the measurements are printed on
 * the `frostmaw budget:` line of the run.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import type { QualityPreset } from '../src/core/types';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { chaseCamera, countView, summarize } from '../src/tracks/scenery/runtime/budget';
import { cosmeticDrops } from '../src/tracks/scenery/runtime/budgetConfig';
import type { TrackRuntime } from '../src/tracks/scenery/runtime/TrackRuntime';

const T = 240_000;
const QUALITIES: QualityPreset[] = ['extreme', 'ultra', 'high', 'medium', 'low'];

/** Static chunks, meshes and draws: the product limits for a new course (tests/tracks-budget.test.ts NEW_COURSE_LIMITS). */
const PRODUCT: Record<QualityPreset, { kitMeshes: number; meshes: number; drawsMedian: number; drawsP95: number }> = {
  extreme: { kitMeshes: 60, meshes: 260, drawsMedian: 65, drawsP95: 120 },
  ultra: { kitMeshes: 60, meshes: 260, drawsMedian: 65, drawsP95: 101 },
  high: { kitMeshes: 60, meshes: 260, drawsMedian: 65, drawsP95: 98 },
  medium: { kitMeshes: 120, meshes: 340, drawsMedian: 65, drawsP95: 100 },
  low: { kitMeshes: 100, meshes: 330, drawsMedian: 60, drawsP95: 95 },
};
/**
 * Triangles: Frostmaw's own ceilings, the same figures as FROSTMAW_LIMITS in tests/tracks-budget.test.ts (reason there). Until
 * the art overhaul was merged with the remodelled icebreaker and research ship they were a share of the product limits (70, then
 * 75 and 88 percent, headroom for the water and what is not built here). With the art of both sides kept as built no share holds:
 * these are about 2 percent over the merged course, extreme and ultra totals stop at the product figure, and the totals at high,
 * medium and low are over the product figure (the written exception FROSTMAW_CEILING there). Measured: totals 917k (extreme,
 * ultra), 828k, 527k, 457k; view median / p95 672k/763k, 659k/754k, 588k/674k, 170k/240k, 144k/198k.
 */
const TRIANGLES: Record<QualityPreset, { triangles: number; trisMedian: number; trisP95: number }> = {
  extreme: { triangles: 920000, trisMedian: 685000, trisP95: 779000 },
  ultra: { triangles: 920000, trisMedian: 672000, trisP95: 769000 },
  high: { triangles: 845000, trisMedian: 600000, trisP95: 687000 },
  medium: { triangles: 537000, trisMedian: 173000, trisP95: 245000 },
  low: { triangles: 466000, trisMedian: 145000, trisP95: 202000 },
};

interface Measured {
  q: QualityPreset; kit: number; meshes: number; triangles: number;
  drawsMedian: number; drawsP95: number; trisMedian: number; trisP95: number; lights: number;
}
const measured = new Map<QualityPreset, Measured>();

function triangleTotal(root: THREE.Object3D): { meshes: number; triangles: number } {
  let meshes = 0; let triangles = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    meshes++;
    const g = m.geometry;
    const n = (g.getIndex() ? g.getIndex()!.count : g.getAttribute('position').count) / 3;
    triangles += n * ((m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1);
  });
  return { meshes, triangles };
}

describe('frostmaw scenery budget', () => {
  const layout = getTrackLayout('frostmaw');
  const spline = new TrackSpline(layout.branches);

  it.each(QUALITIES)('%s: static chunks, meshes, triangles and chase views stay within the course limits', (q) => {
    const materials = createFlatMaterialLibrary();
    const runtime = buildTrackRuntime({ layout, spline, materials, quality: q, bus: new EventBus() }) as TrackRuntime;
    runtime.setMode('arcade');
    const t = triangleTotal(runtime.group);
    const draws: number[] = []; const tris: number[] = [];
    for (let s = 50; s < spline.mainLength - 20; s += 100) {
      const cam = chaseCamera(spline, s);
      for (let k = 0; k < 2; k++) runtime.update(1 / 30, 60, cam, null);
      runtime.group.updateMatrixWorld(true);
      const v = countView(runtime.group, cam);
      draws.push(v.draws); tris.push(v.triangles);
    }
    const d = summarize(draws); const tr = summarize(tris);
    const pool = (runtime as unknown as { lights: { count: number } }).lights;
    const m: Measured = {
      q, kit: runtime.staticChunks.length, meshes: t.meshes, triangles: t.triangles,
      drawsMedian: d.median, drawsP95: d.p95, trisMedian: tr.median, trisP95: tr.p95, lights: pool.count,
    };
    measured.set(q, m);
    const L = PRODUCT[q];
    const tl = TRIANGLES[q];
    expect(m.kit).toBeLessThanOrEqual(L.kitMeshes);
    // the mesh count is the whole course (sectors plus the five hidden routes' interiors and clues): the product limit itself
    expect(m.meshes).toBeLessThanOrEqual(L.meshes);
    expect(m.triangles).toBeLessThanOrEqual(tl.triangles);
    expect(m.drawsMedian).toBeLessThanOrEqual(L.drawsMedian);
    expect(m.drawsP95).toBeLessThanOrEqual(L.drawsP95);
    expect(m.trisMedian).toBeLessThanOrEqual(tl.trisMedian);
    expect(m.trisP95).toBeLessThanOrEqual(tl.trisP95);
    runtime.dispose();
    materials.dispose();
  }, T);

  it('the preset cuts triangles as it drops, and the lamp posts and buoys keep their lights', () => {
    if (measured.size < QUALITIES.length) return; // single-test run
    const by = (q: QualityPreset): Measured => measured.get(q)!;
    expect(by('extreme').triangles).toBe(by('ultra').triangles);
    expect(by('ultra').triangles).toBeGreaterThanOrEqual(by('high').triangles);
    expect(by('high').triangles).toBeGreaterThan(by('medium').triangles);
    expect(by('medium').triangles).toBeGreaterThanOrEqual(by('low').triangles);
    for (const q of QUALITIES) expect(by(q).lights, q).toBeGreaterThan(50);
    // eslint-disable-next-line no-console
    console.log('frostmaw budget: (kit chunks, meshes, total tris k, draws median/p95, view tris k median/p95, lights)\n' + QUALITIES.map((q) => {
      const m = by(q);
      return `  ${q.padEnd(7)} kit ${m.kit} meshes ${m.meshes} tris ${Math.round(m.triangles / 1000)}k draws ${m.drawsMedian}/${m.drawsP95} view ${Math.round(m.trisMedian / 1000)}k/${Math.round(m.trisP95 / 1000)}k lights ${m.lights}`;
    }).join('\n'));
  });

  it('the cosmetic families (buoys, buoy lamps, motes) are named so medium and low drop them, and nothing else of ours is dropped', () => {
    for (const q of ['medium', 'low'] as QualityPreset[]) {
      const materials = createFlatMaterialLibrary();
      const runtime = buildTrackRuntime({ layout, spline, materials, quality: q, bus: new EventBus() });
      const drops = cosmeticDrops(q);
      const ours: string[] = [];
      let dropped = 0;
      runtime.group.traverse((o) => {
        if (!(o as THREE.Mesh).isMesh || !o.name.startsWith('frostmaw:')) return;
        ours.push(o.name);
        if (drops.some((r) => r.test(o.name))) dropped++;
      });
      expect(ours.some((n) => n === 'frostmaw:buoys'), q).toBe(true);
      expect(dropped, q).toBeGreaterThan(0);
      for (const n of ours) {
        const isDropped = drops.some((r) => r.test(n));
        if (isDropped) expect(/:(buoys|buoyLamps|motes)$/.test(n), `${q}: ${n} is a cosmetic family`).toBe(true);
      }
      runtime.dispose();
      materials.dispose();
    }
  }, T);
});
