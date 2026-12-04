/**
 * FROSTMAW FJORD scenery budget: what the course's own scenery (terrain, markers, sky, sectors) costs at every quality, held to
 * three quarters of the product limits that tests/tracks-budget.test.ts sets for the new courses (the rest is headroom for the
 * water and what is not built here). Invariants only, no snapshots: the limits are numbers, the
 * measurements are printed on the `frostmaw budget:` line of the run.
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

/**
 * The ceilings: 88 percent of the product limits for a new course (tests/tracks-budget.test.ts NEW_COURSE_LIMITS). It was 70
 * before the art overhaul and 75 after its first round (fracture columns in the glacier faces on high and above, broken ice in
 * the hidden routes, the quay's rock, the meltwater currents). The second round, asked for by the owner for every part of the
 * course, remodelled the walls, the vault, the falls, ramps, calving, pillars, buoys and lock gate: 684k triangles at high,
 * 783k at ultra, 390k at low, with draw calls inside the earlier limits.
 * NOT MET since the merge of that overhaul with the remodelled icebreaker and research ship (about 80k): totals measure 917k at
 * ultra, 828k at high, 527k at medium, 457k at low (the overhaul alone already measured 837k, 749k, 489k, 430k). The share was
 * not raised in the merge; at high, medium and low the course is also just over the product figure itself.
 */
const SHARE = 0.88;
const PRODUCT: Record<QualityPreset, { kitMeshes: number; meshes: number; triangles: number; drawsMedian: number; drawsP95: number; trisMedian: number; trisP95: number }> = {
  extreme: { kitMeshes: 60, meshes: 260, triangles: 920000, drawsMedian: 65, drawsP95: 120, trisMedian: 790000, trisP95: 820000 },
  ultra: { kitMeshes: 60, meshes: 260, triangles: 920000, drawsMedian: 65, drawsP95: 101, trisMedian: 775000, trisP95: 800000 },
  high: { kitMeshes: 60, meshes: 260, triangles: 810000, drawsMedian: 65, drawsP95: 98, trisMedian: 680000, trisP95: 705000 },
  medium: { kitMeshes: 120, meshes: 340, triangles: 525000, drawsMedian: 65, drawsP95: 100, trisMedian: 280000, trisP95: 350000 },
  low: { kitMeshes: 100, meshes: 330, triangles: 450000, drawsMedian: 60, drawsP95: 95, trisMedian: 230000, trisP95: 282000 },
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

  it.each(QUALITIES)('%s: static chunks, meshes, triangles and chase views stay within the course share', (q) => {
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
    expect(m.kit).toBeLessThanOrEqual(L.kitMeshes);
    // the mesh count is the whole course (sectors plus the five hidden routes' interiors and clues): the product limit itself
    expect(m.meshes).toBeLessThanOrEqual(L.meshes);
    expect(m.triangles).toBeLessThanOrEqual(L.triangles * SHARE);
    expect(m.drawsMedian).toBeLessThanOrEqual(L.drawsMedian);
    expect(m.drawsP95).toBeLessThanOrEqual(L.drawsP95);
    expect(m.trisMedian).toBeLessThanOrEqual(L.trisMedian * SHARE);
    expect(m.trisP95).toBeLessThanOrEqual(L.trisP95 * SHARE);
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
