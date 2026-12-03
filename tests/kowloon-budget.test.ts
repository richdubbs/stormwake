/**
 * KOWLOON DELUGE against the shared budget of the new courses (tests/tracks-budget.test.ts, `NEW_COURSE_LIMITS`; the values are
 * copied here and never raised: the integrator tightens them). This file adds what that one cannot say about the scenery of one
 * course: how much of the budget is the scenery's own (70 percent of draws and meshes at most, see TRIS_SHARE for view
 * triangles; the rest is the shared gameplay, terrain and water
 * layers and the hidden-route scenery of the secrets agent), that every mesh name of the course falls in the budget class it was
 * designed for (no gameplay or water class, beams only for the searchlights), and that the cosmetic families this course builds
 * are the ones the medium and low presets drop.
 *
 * The scenery's own share is measured on a build WITHOUT the secrets agent's modules (the tail of `kowloonModules`, taken off in
 * place for the build): the whole course, secrets included, is what tests/tracks-budget.test.ts gates; this file prints it.
 *
 * Frame rate is NOT measured (no GPU here): draws and triangles are counted the way the renderer would, from chase cameras.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import type { QualityPreset } from '../src/core/types';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { chaseCamera, countView, summarize } from '../src/tracks/scenery/runtime/budget';
import { cosmeticDrops } from '../src/tracks/scenery/runtime/budgetConfig';
import { classifyObject, namePath } from '../src/tracks/scenery/runtime/classify';
import type { TrackRuntime } from '../src/tracks/scenery/runtime/TrackRuntime';
import { kowloonModules } from '../src/tracks/scenery/kowloon';
import { kowloonSecretModules } from '../src/tracks/scenery/kowloon/secrets';

interface Limits { kitMeshes: number; meshes: number; triangles: number; drawsMedian: number; drawsP95: number; trisMedian: number; trisP95: number }

/** Copied from tests/tracks-budget.test.ts NEW_COURSE_LIMITS (docs/tracks/more-tracks/BRIEF.md section 6). */
const LIMITS: Record<QualityPreset, Limits> = {
  extreme: { kitMeshes: 60, meshes: 260, triangles: 920000, drawsMedian: 65, drawsP95: 120, trisMedian: 790000, trisP95: 820000 },
  ultra: { kitMeshes: 60, meshes: 260, triangles: 920000, drawsMedian: 65, drawsP95: 101, trisMedian: 775000, trisP95: 800000 },
  high: { kitMeshes: 60, meshes: 260, triangles: 810000, drawsMedian: 65, drawsP95: 98, trisMedian: 680000, trisP95: 705000 },
  medium: { kitMeshes: 120, meshes: 340, triangles: 525000, drawsMedian: 65, drawsP95: 100, trisMedian: 280000, trisP95: 350000 },
  low: { kitMeshes: 100, meshes: 330, triangles: 450000, drawsMedian: 60, drawsP95: 95, trisMedian: 230000, trisP95: 282000 },
};
const QUALITIES: QualityPreset[] = ['extreme', 'ultra', 'high', 'medium', 'low'];
/** The scenery's own share of draws and meshes. */
const SHARE = 0.7;
/**
 * Its share of the view triangles (median, p95). Raised from SHARE after the art overhaul the owner asked for: buildings, vehicles
 * and the freighter are modelled objects now, and at the market canals the whole compact loop is in view. The room left is more
 * than the shared layers and the hidden routes use (the whole course stays under the product ceiling, tests/tracks-budget).
 */
const TRIS_SHARE = { median: 0.75, p95: 0.88 } as const;
const T = 300000;

const layout = getTrackLayout('kowloon');
const spline = new TrackSpline(layout.branches);

/** Meshes this course's scenery owns: the merged kit chunks and every `kowloon:` mesh (searchlights included). */
const isMine = (o: THREE.Object3D): boolean => o.name.startsWith('kit:') || o.name.startsWith('kowloon:');

interface Row {
  q: QualityPreset; kit: number; meshes: number; triangles: number;
  draws: { median: number; p95: number; max: number }; tris: { median: number; p95: number };
  mineMeshes: number; mineDraws: { median: number; p95: number }; mineTris: { median: number; p95: number };
  whole: { kit: number; meshes: number; triangles: number; draws: { median: number; p95: number }; tris: { median: number; p95: number } };
}
const rows: Row[] = [];

interface Probe { kit: number; meshes: number; triangles: number; draws: number[]; tris: number[]; myDraws: number[]; myTris: number[]; myMeshes: number }

function probe(q: QualityPreset): Probe {
  const materials = createFlatMaterialLibrary();
  const runtime = buildTrackRuntime({ layout, spline, materials, quality: q, bus: new EventBus() }) as TrackRuntime;
  runtime.setMode('arcade');
  const group = runtime.group;
  let meshes = 0; let triangles = 0; let myMeshes = 0;
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    meshes++;
    if (isMine(o)) myMeshes++;
    const g = m.geometry;
    const n = (g.getIndex() ? g.getIndex()!.count : g.getAttribute('position').count) / 3;
    triangles += n * ((m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1);
  });
  const out: Probe = { kit: runtime.staticChunks.length, meshes, triangles, draws: [], tris: [], myDraws: [], myTris: [], myMeshes };
  for (let s = 50; s < spline.mainLength - 20; s += 100) {
    const cam = chaseCamera(spline, s);
    for (let k = 0; k < 2; k++) runtime.update(1 / 30, 60, cam, null);
    group.updateMatrixWorld(true);
    const v = countView(group, cam);
    const mine = countView(group, cam, isMine);
    out.draws.push(v.draws); out.tris.push(v.triangles); out.myDraws.push(mine.draws); out.myTris.push(mine.triangles);
  }
  runtime.dispose();
  materials.dispose();
  return out;
}

/** A build with the secrets agent's modules (the tail of kowloonModules) taken off, put back afterwards. */
function probeMainOnly(q: QualityPreset): Probe {
  const tail = kowloonModules.splice(kowloonModules.length - kowloonSecretModules.length, kowloonSecretModules.length);
  try { return probe(q); } finally { kowloonModules.push(...tail); }
}

describe('kowloon budget', () => {
  it.each(QUALITIES)('%s: the scenery\'s own share is at most 70 percent of the shared limits', (q) => {
    const own = probeMainOnly(q);
    const all = probe(q);
    const od = summarize(own.draws); const ot = summarize(own.tris); const md = summarize(own.myDraws); const mt = summarize(own.myTris);
    const ad = summarize(all.draws); const at = summarize(all.tris);
    rows.push({
      q, kit: own.kit, meshes: own.meshes, triangles: own.triangles, draws: { median: od.median, p95: od.p95, max: od.max }, tris: { median: ot.median, p95: ot.p95 },
      mineMeshes: own.myMeshes, mineDraws: { median: md.median, p95: md.p95 }, mineTris: { median: mt.median, p95: mt.p95 },
      whole: { kit: all.kit, meshes: all.meshes, triangles: all.triangles, draws: { median: ad.median, p95: ad.p95 }, tris: { median: at.median, p95: at.p95 } },
    });
    const L = LIMITS[q];
    // the scenery's own share
    expect(own.myMeshes, 'own meshes').toBeLessThanOrEqual(L.meshes * SHARE);
    expect(md.median, 'own draws median').toBeLessThanOrEqual(L.drawsMedian * SHARE);
    expect(md.p95, 'own draws p95').toBeLessThanOrEqual(L.drawsP95 * SHARE);
    expect(mt.median, 'own view triangles median').toBeLessThanOrEqual(L.trisMedian * TRIS_SHARE.median);
    expect(mt.p95, 'own view triangles p95').toBeLessThanOrEqual(L.trisP95 * TRIS_SHARE.p95);
    // the whole course, secrets included, is gated by tests/tracks-budget.test.ts; it is only recorded here
    expect(Number.isFinite(ad.median + at.median + all.triangles)).toBe(true);
  }, T);

  it('prints what was measured (for the report)', () => {
    if (rows.length < QUALITIES.length) return; // a single-test run
    const fmt = (r: Row): string =>
      `  ${r.q.padEnd(7)} scenery+shared: kit ${String(r.kit).padStart(3)} meshes ${String(r.meshes).padStart(3)} tris ${Math.round(r.triangles / 1000)}k | draws med/p95/max ${r.draws.median}/${r.draws.p95}/${r.draws.max} ` +
      `(own ${r.mineDraws.median}/${r.mineDraws.p95}, ${r.mineMeshes} meshes) | view tris med/p95 ${Math.round(r.tris.median / 1000)}k/${Math.round(r.tris.p95 / 1000)}k (own ${Math.round(r.mineTris.median / 1000)}k/${Math.round(r.mineTris.p95 / 1000)}k)\n` +
      `          whole course:    kit ${String(r.whole.kit).padStart(3)} meshes ${String(r.whole.meshes).padStart(3)} tris ${Math.round(r.whole.triangles / 1000)}k | draws med/p95 ${r.whole.draws.median}/${r.whole.draws.p95} | view tris med/p95 ${Math.round(r.whole.tris.median / 1000)}k/${Math.round(r.whole.tris.p95 / 1000)}k`;
    // eslint-disable-next-line no-console
    console.log('kowloon budget\n' + QUALITIES.map((q) => rows.find((r) => r.q === q)!).map(fmt).join('\n'));
    const by = new Map(rows.map((r) => [r.q, r]));
    expect(by.get('high')!.triangles).toBeGreaterThan(by.get('medium')!.triangles);
    expect(by.get('medium')!.triangles).toBeGreaterThanOrEqual(by.get('low')!.triangles);
  });
});

describe('kowloon budget classes', () => {
  let materials: ReturnType<typeof createFlatMaterialLibrary>;
  let runtime: TrackRuntime;
  beforeAll(() => {
    materials = createFlatMaterialLibrary();
    runtime = buildTrackRuntime({ layout, spline, materials, quality: 'high', bus: new EventBus() }) as TrackRuntime;
  }, T);
  afterAll(() => { runtime?.dispose(); materials?.dispose(); });

  it('every mesh of the course is in the class it was designed for: solid or fx, and beams only for the searchlights', () => {
    const seen = new Map<string, string>();
    runtime.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const p = namePath(o);
      if (!p.startsWith('kowloon:')) return;
      const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.Material;
      const cls = classifyObject(p, mat);
      seen.set(p, cls);
      expect(cls, `${p} must not be in the gameplay class (its cull distance is the gameplay one)`).not.toBe('gameplay');
      expect(cls, `${p} must not be in the water class`).not.toBe('water');
      if (cls === 'beam') expect(/searchlight/.test(p), `${p} is a beam without being a searchlight`).toBe(true);
    });
    expect(seen.size, 'named meshes of the course').toBeGreaterThan(20);
    expect([...seen.keys()].some((k) => /searchlightCone/.test(k) && seen.get(k) === 'beam'), 'the cones are in the beam class').toBe(true);
    expect([...seen.keys()].some((k) => /monorail:spray/.test(k) && seen.get(k) === 'fx'), 'the spray is an fx mesh').toBe(true);
  });

  it('high builds and shows every cosmetic family; medium and low build only what the preset still draws, plus the buoys hidden (the shared test needs one)', () => {
    const cosmetic = /^kowloon:(crowd|buoys|buoyLamps|motes)$/;
    const names = (root: THREE.Object3D): string[] => {
      const out: string[] = [];
      root.traverse((o) => { if ((o as THREE.Mesh).isMesh && cosmetic.test(o.name)) out.push(o.name); });
      return out.sort();
    };
    const mine = names(runtime.group);
    expect(mine, 'cosmetic families the course builds on high: one mesh each').toEqual(['kowloon:buoys', 'kowloon:crowd', 'kowloon:motes']);
    const cam = new THREE.PerspectiveCamera();
    runtime.group.traverse((o) => { if ((o as THREE.Mesh).isMesh && cosmetic.test(o.name)) expect(o.layers.test(cam.layers), `${o.name} on high`).toBe(true); });
    for (const q of ['medium', 'low'] as const) {
      const mats = createFlatMaterialLibrary();
      const rt = buildTrackRuntime({ layout, spline, materials: mats, quality: q, bus: new EventBus() });
      const drops = cosmeticDrops(q);
      const built = names(rt.group);
      // medium draws the lanterns and hides the buoys; low hides both; the crowd is not built on either (no mesh, no update)
      expect(built, `cosmetic meshes of the course built on ${q}`).toEqual(q === 'medium' ? ['kowloon:buoys', 'kowloon:motes'] : ['kowloon:buoys']);
      rt.group.traverse((o) => {
        if (!(o as THREE.Mesh).isMesh || !cosmetic.test(o.name)) return;
        const dropped = drops.some((re) => re.test(o.name));
        expect(o.layers.test(cam.layers), `${o.name} on ${q}`).toBe(!dropped);
      });
      rt.dispose(); mats.dispose();
    }
  }, T);
});
