/**
 * KOWLOON DELUGE scenery: what can be proved on the CPU. Visibility is the whole risk of this course ("i cant even see the game
 * at all"), so this file proves the lit-marker plan (posts on both edges at regular spacing, denser at every corner / squeeze /
 * drop, three lit arrows before every corner), that every emitter is bright enough to read through the fog at 150 m, that the
 * registered lights are inside what the pool can use, that no surface of the course's own modules is a black void, that the
 * skyline keeps out of every channel, that the build is deterministic, and that the terrain style consumes the secrets agent's
 * `./secrets/omit` (omitRow delegation and wall skips over the doorway mouths).
 *
 * NOT proved here (no GPU): how any of it looks. The report lists every visual as NOT VERIFIED.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { createRng } from '../src/core/math';
import type { MaterialLibrary } from '../src/core/contracts';
import { createTrackSample } from '../src/core/types';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { TRACKS } from '../src/tracks/trackCatalog';
import type { LightSource } from '../src/tracks/scenery/kit/types';
import type { TrackRuntime } from '../src/tracks/scenery/runtime/TrackRuntime';
import { ARROW_QUAY_OUT_M, EDGE, QUAY_OUT_M, RELIEF_M, planEdges } from '../src/tracks/scenery/kowloon/edges';
import { KOW_PATTERNS } from '../src/tracks/scenery/kowloon/patterns';
import { Clear, KOWLOON_LAP, PAL, edgeAt, inDoorway, mainDoorways, mainFeatures, omitted, pointAt } from '../src/tracks/scenery/kowloon/kit';
import { planSkyline } from '../src/tracks/scenery/kowloon/skyline';
import { monorailReport } from '../src/tracks/scenery/kowloon/monorail';
import { kowloonModules } from '../src/tracks/scenery/kowloon';
import { kowloonSecretModules } from '../src/tracks/scenery/kowloon/secrets';
import { kowloonSecretMouths, kowloonSecretOmit } from '../src/tracks/scenery/kowloon/secrets/omit';
import { kowloonMouthSkips, kowloonTerrainStyle } from '../src/tracks/scenery/kowloon/terrainStyle';
import { PAINTS } from '../src/tracks/scenery/kowloon/city/material';
import { createRampPose, rampSurfaceHeight } from '../src/tracks/ramps';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildRamps } from '../src/tracks/scenery/dynamic/ramps';

const layout = getTrackLayout('kowloon');
const spline = new TrackSpline(layout.branches);
const L = spline.mainLength;
const env = TRACKS.find((t) => t.id === 'kowloon')!.environment;
const feats = mainFeatures(spline);

/** Linear luma of a colour (Rec. 709 on the linear working space). */
const luma = (c: THREE.Color): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

describe('kowloon: lit edge markers', () => {
  const clear = new Clear(spline);
  /** The doorways the module itself uses: the layout's hidden-route doorways and the mouths the secrets agent exports. */
  const doorways = mainDoorways({ layout } as never);
  const plan = planEdges({ spline, doorways, layout, clear });

  /** Why the planner leaves the post site at s bare: a doorway of a hidden route, a row the terrain omits, or another channel standing there. */
  const skipReason = (s: number, side: -1 | 1, quayOut = QUAY_OUT_M): string | null => {
    if (inDoorway(doorways, side, s)) return 'doorway';
    if (omitted(s)) return 'omitted row';
    const e0 = edgeAt(spline, s, side, 0);
    const e = edgeAt(spline, s, side, e0.wall === 'soft' ? quayOut : -RELIEF_M);
    return clear.blocked(e.x, e.y + 1, e.z, 0.1, s) ? 'another channel' : null;
  };
  const explained = (a: number, b: number, side: -1 | 1): boolean => {
    for (let s = a + 2; s < b; s += 2) if (skipReason(s, side)) return true;
    return false;
  };

  it('both edges carry a post at least every 24 m around the whole lap, except where a doorway, an omitted row or another channel stands', () => {
    expect(doorways.length, 'doorways of the hidden routes (layout and mouths)').toBeGreaterThanOrEqual(4);
    for (const side of [-1, 1] as const) {
      const ps = plan.posts.filter((p) => p.side === side);
      expect(ps.length, `posts on side ${side}`).toBeGreaterThan(L / EDGE.postSpacing - 4 - 12);
      const gaps: Array<[number, number]> = [];
      for (let i = 1; i < ps.length; i++) if (ps[i]!.s - ps[i - 1]!.s > EDGE.postSpacing + 0.01) gaps.push([ps[i - 1]!.s, ps[i]!.s]);
      // the closing gap of the lap
      const first = ps[0]!.s; const last = ps[ps.length - 1]!.s;
      if (first + L - last > EDGE.postSpacing + 0.01) gaps.push([last, first + L]);
      let unmarked = 0;
      for (const [a, b] of gaps) {
        expect(explained(a % L, a % L + (b - a), side), `side ${side}: ${(b - a).toFixed(0)} m without a post from ${a.toFixed(0)} to ${b.toFixed(0)}`).toBe(true);
        unmarked += b - a - EDGE.postSpacing;
      }
      expect(unmarked / L, `share of the lap bare on side ${side}`).toBeLessThan(0.1);
    }
  });

  it('the sides start half a spacing apart, so at the start line one post is always ahead', () => {
    const left = plan.posts.filter((p) => p.side < 0);
    const right = plan.posts.filter((p) => p.side > 0);
    expect(left[0]!.s).toBeLessThan(EDGE.postSpacing / 2);
    expect(right.find((p) => !p.dense && p.s > 0)!.s).toBeGreaterThanOrEqual(0);
    // stretches of plain spacing: the left and right posts alternate (no pair within 4 m) for most of the lap
    const lefts = left.filter((p) => !p.dense).map((p) => p.s);
    const plainRight = right.filter((p) => !p.dense);
    const apart = plainRight.filter((r) => Math.min(...lefts.map((l) => Math.abs(l - r.s))) >= 4).length;
    expect(apart / plainRight.length, 'share of plain right posts at least 4 m from a left post').toBeGreaterThan(0.5);
  });

  it('every corner, squeeze and drop is marked every 8 m from 40 m before it to 10 m after (where nothing stands in the way)', () => {
    const marked = feats;
    expect(marked.length).toBeGreaterThan(10);
    let checked = 0;
    for (const f of marked) {
      for (const side of [-1, 1] as const) {
        const ps = plan.posts.filter((p) => p.side === side && p.s >= f.s0 - EDGE.denseBefore && p.s <= f.s1 + EDGE.denseAfter);
        for (let i = 1; i < ps.length; i++) {
          const g = ps[i]!.s - ps[i - 1]!.s;
          if (g <= EDGE.denseSpacing + 0.01) { checked++; continue; }
          expect(explained(ps[i - 1]!.s, ps[i]!.s, side), `${f.kind} [${f.s0}-${f.s1}] side ${side}: ${g.toFixed(0)} m gap at ${ps[i - 1]!.s.toFixed(0)}`).toBe(true);
        }
      }
    }
    expect(checked, 'dense neighbour pairs found').toBeGreaterThan(100);
  });

  it('three lit lane arrows (1, 2, 3 chevrons at 80, 55 and 30 m) on the outer wall before every corner', () => {
    const corners = feats.map((f, i) => ({ f, i })).filter(({ f }) => f.kind === 'corner' && f.turn !== 0);
    expect(corners.length).toBeGreaterThan(5);
    let missing = 0;
    for (const { f, i } of corners) {
      const side = f.turn > 0 ? 1 : -1;
      const mine = plan.arrows.filter((a) => a.feature === i);
      for (const a of mine) expect(a.side, `arrow at ${a.s}`).toBe(side);
      EDGE.arrowStations.forEach((before, k) => {
        const a = mine.find((x) => x.chevrons === k + 1);
        if (a) { expect(a.s).toBeCloseTo(f.s0 - before, 6); return; }
        // the only explanations of a missing board: a doorway, an omitted row or another channel in the way (a soft bank gets a board on legs)
        const why = skipReason(f.s0 - before, side, ARROW_QUAY_OUT_M) !== null;
        expect(why, `corner [${f.s0}-${f.s1}] arrow ${k + 1} is missing without a reason`).toBe(true);
        missing++;
      });
    }
    expect(plan.arrows.length + missing).toBe(corners.length * EDGE.arrowStations.length);
    expect(plan.arrows.length, 'boards placed of the planned').toBeGreaterThan(corners.length * EDGE.arrowStations.length * 0.7);
    expect(plan.arrows.some((a) => a.soft), 'boards standing on a soft quay').toBe(true);
  });

  it('a doorway of a hidden route is left open: no post, stud or arrow inside it (and none on the other side)', () => {
    const doorway = { s0: 782, s1: 860, side: 1 as const };
    const base = planEdges({ spline, doorways: [], layout, clear });
    const cut = planEdges({ spline, doorways: [doorway], layout, clear });
    const inside = (s: number): boolean => s >= doorway.s0 - 2 && s <= doorway.s1 + 2;
    expect(cut.posts.filter((p) => p.side === 1 && inside(p.s))).toHaveLength(0);
    expect(cut.studs.filter((p) => p.side === 1 && inside(p.s))).toHaveLength(0);
    expect(cut.posts.length).toBeLessThan(base.posts.length);
    // the other wall is untouched
    expect(cut.posts.filter((p) => p.side === -1).length).toBe(base.posts.filter((p) => p.side === -1).length);
  });

  it('soft banks get a post on the quay, hard walls get relief of at most 0.3 m (the terrain starts at the edge)', () => {
    expect(RELIEF_M).toBeLessThanOrEqual(0.3);
    expect(QUAY_OUT_M).toBeGreaterThan(0.5);
    expect(plan.posts.some((p) => p.soft), 'the basin soft edge carries buoy posts').toBe(true);
    const soft = plan.posts.filter((p) => p.soft);
    const first = soft[0]!;
    const last = soft[soft.length - 1]!;
    // the soft edge of the landing basin is s 3836-4151 on the layout's own account
    expect(soft.some((p) => p.s >= 3836 && p.s <= 4151)).toBe(true);
    expect(first.s).toBeGreaterThanOrEqual(0);
    expect(last.s).toBeLessThanOrEqual(L);
  });

  it('rim, flood and beacon lights are planned along the whole lap (a light within 70 m of every 50 m)', () => {
    const lights = plan.lights;
    expect(lights.filter((l) => l.kind === 'flood').length).toBeGreaterThan(L / 64 * 0.8);
    expect(lights.filter((l) => l.kind === 'rim').length).toBeGreaterThan(L / 32 * 0.8);
    expect(lights.filter((l) => l.kind === 'beacon').length).toBeGreaterThan(8);
    let blind = 0;
    for (let s = 0; s < L; s += 50) {
      const d = Math.min(...lights.map((l) => Math.min(Math.abs(l.s - s), L - Math.abs(l.s - s))));
      if (d > 70) blind++;
    }
    expect(blind, 'stations (every 50 m) with no planned light within 70 m').toBe(0);
  });
});

describe('kowloon: emitters read through the storm fog', () => {
  /** The storm fog of rendering/WeatherFog.ts (atmosphereFactor), on the CPU. */
  const fogAt = (dist: number, camH: number, fragH: number): number => {
    const near = env.fogNear; const far = env.fogFar;
    const range = Math.max(dist - near, 0) / Math.max(far - near, 1);
    const haze = 1 - Math.exp(-2.7 * range);
    const cH = Math.min(600, Math.max(-6, camH)); const fH = Math.min(600, Math.max(-6, fragH));
    let dh = (fH - cH) / 48;
    if (Math.abs(dh) < 0.001) dh = 0.001;
    const integral = (1 - Math.exp(-dh)) / dh;
    const optical = env.fogHeightDensity * 0.55 * Math.max(dist - near * 0.18, 0) * Math.exp(-cH / 48) * integral;
    const low = 1 - Math.exp(-optical);
    return Math.min(0.97, 1 - (1 - haze) * (1 - low));
  };

  it('the fog never hides the next 150 m: under 0.55 at 150 m for a camera at the water, at the concourse, on the market and in the upper city', () => {
    for (const camH of [0, 4, 8, 12, 36, 74]) {
      const f = fogAt(150, camH, camH - 2);
      expect(f, `camera ${camH} m`).toBeLessThan(0.55);
    }
  });

  it('a neon post stays above the bloom threshold at 150 m (the brightest channel of its colour times what the fog lets through)', () => {
    const worst = fogAt(150, 0, 0);
    for (const hex of [PAL.cyan, PAL.pink, PAL.amber]) {
      const c = new THREE.Color(hex);
      const seen = Math.max(c.r, c.g, c.b) * EDGE.postIntensity * (1 - worst);
      expect(seen, `${hex}`).toBeGreaterThan(env.bloom.threshold);
    }
    // the cyan and the amber also clear it by luma; the hot pink does not (luma 0.25 of full), so it reads as a saturated pink point
    for (const hex of [PAL.cyan, PAL.amber]) {
      expect(luma(new THREE.Color(hex)) * EDGE.postIntensity * (1 - worst), `${hex} luma`).toBeGreaterThan(env.bloom.threshold);
    }
    expect(EDGE.studIntensity).toBeGreaterThanOrEqual(EDGE.postIntensity * 0.9);
    expect(EDGE.lineIntensity * luma(new THREE.Color(PAL.cyan))).toBeGreaterThan(env.bloom.threshold);
  });

  it('the registered pattern of the posts is a few small lamps (safe per core/flashSafety)', () => {
    expect(KOW_PATTERNS.posts.periodM).toBe(EDGE.postSpacing);
    expect(KOW_PATTERNS.postsDense.periodM).toBe(EDGE.denseSpacing);
  });
});

describe('kowloon: built scene', () => {
  let materials: MaterialLibrary;
  let runtime: TrackRuntime;
  let report = { segments: 0, columns: 0, debris: 0, sparkSeeds: 0 };
  let sources: LightSource[] = [];

  beforeAll(() => {
    materials = createFlatMaterialLibrary();
    runtime = buildTrackRuntime({ layout, spline, materials, quality: 'high', bus: new EventBus() });
    report = { ...monorailReport };
    sources = (runtime as unknown as { lights: { sources: LightSource[] } }).lights.sources.slice();
  }, 300000);

  afterAll(() => { runtime?.dispose(); materials?.dispose(); });

  it('registers well over 50 light sources: spots look down and are of sane width, floods are volumetric', () => {
    expect(sources.length).toBeGreaterThan(50);
    const spots = sources.filter((s) => s.spot);
    expect(spots.length).toBeGreaterThan(20);
    for (const s of spots) {
      expect(s.spot!.dy, 'a floodlight spot aims down').toBeLessThan(0.2);
      expect(s.spot!.angle).toBeGreaterThanOrEqual(0.05);
      expect(s.spot!.angle).toBeLessThanOrEqual(1.2);
    }
    const volumetric = sources.filter((s) => (s.volumetric ?? (s.spot ? 1 : 0)) > 0);
    expect(volumetric.length, 'lights whose cone shows in the rain').toBeGreaterThan(20);
    for (const s of sources) {
      expect(Number.isFinite(s.x + s.y + s.z + s.intensity + s.distance)).toBe(true);
      expect(s.intensity).toBeGreaterThan(0);
      expect(s.distance).toBeGreaterThan(0);
    }
  });

  it('a light within 90 m of every 50 m of the main loop (the pool always has something to take)', () => {
    const p = new THREE.Vector3();
    let blind = 0;
    const where: number[] = [];
    for (let s = 0; s < L; s += 50) {
      pointAt(spline, s, 0, 0, p);
      const near = sources.some((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 + (q.z - p.z) ** 2 < 90 * 90);
      if (!near) { blind++; where.push(s); }
    }
    expect(blind, `unlit stretches at ${where.join(', ')}`).toBe(0);
  });

  it('no flat colour of the modules is black: every surface kind the course names and every paint of the city material is lit-readable', () => {
    const files = import.meta.glob('../src/tracks/scenery/kowloon/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const kinds = new Set<string>();
    for (const [name, src] of Object.entries(files)) {
      if (/\/(index|patterns)\.ts$/.test(name)) continue;
      for (const m of src.matchAll(/(?:\.surface|\.terrain)\(\s*['"]([A-Za-z]+)['"]/g)) kinds.add(m[1]!);
      for (const m of src.matchAll(/materials\.surface\(\s*['"]([A-Za-z]+)['"]/g)) kinds.add(m[1]!);
    }
    expect(kinds.size).toBeGreaterThan(0);
    const dark: string[] = [];
    for (const k of kinds) {
      const mat = materials.surface(k as never) as THREE.MeshStandardMaterial;
      if (mat.color && luma(mat.color) < 0.08) dark.push(`${k} ${luma(mat.color).toFixed(3)}`);
    }
    expect(dark, 'surface kinds this course names that render near black').toEqual([]);
    // the course's own city material: apart from the few paints meant to be dark trim, tyres, wet shadow and unlit glass, a
    // paint's wall colour is light enough to catch the night's light, or the paint lights itself
    const TRIM = /^(black|wet|navy|slate|farCool|farWarm|farDim|glassDark)$/;
    const paints = Object.entries(PAINTS) as Array<[string, readonly unknown[]]>;
    expect(paints.length).toBeGreaterThan(30);
    const black = paints.filter(([name, p]) => !TRIM.test(name) && !((p[5] as number | undefined) ?? 0) && luma(new THREE.Color(p[0] as string)) < 0.03)
      .map(([name, p]) => `${name} ${luma(new THREE.Color(p[0] as string)).toFixed(3)}`);
    expect(black, 'city paints that render near black').toEqual([]);
    // the terrain style's own walls, floors and tunnel shells are light kinds as well
    for (const k of ['darkConcrete', 'carbon', 'rubber', 'glass']) {
      const src = Object.entries(files).find(([n]) => n.endsWith('/terrainStyle.ts'))![1];
      expect(new RegExp(`material: '${k}'`).test(src), `terrainStyle must not use ${k}`).toBe(false);
    }
  });

  it('no blank poured concrete: from a chase camera at every main and hidden-route station it covers under 2 % of the screen', () => {
    // The banks, retaining walls and tunnel shells of the shared terrain pass are painted by the course's own ground skin; what
    // is left of the library's plain concrete is small fittings. Every mesh of plain concrete (unskinned terrain or a poured
    // surface) is raycast over a grid of the frame; a hit above the water counts, whatever may stand in front of it.
    const group = (runtime as unknown as { group: THREE.Object3D }).group;
    group.updateMatrixWorld(true);
    const poured = new Set<THREE.Material>([materials.surface('concrete'), materials.surface('darkConcrete'), materials.terrain('concrete'), materials.terrain('darkConcrete')]);
    const plain: THREE.Mesh[] = [];
    let skinned = 0;
    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if (m.name.startsWith('kit:terrain:skin-concrete')) skinned++;
      if (poured.has(m.material as THREE.Material) || /^kit:terrain:(dark)?concrete/i.test(m.name)) plain.push(m);
    });
    expect(skinned, 'the terrain concrete is drawn by the ground skin of the course').toBeGreaterThan(0);
    const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.5, 400);
    const ray = new THREE.Raycaster();
    ray.far = 400;
    const ndc = new THREE.Vector2();
    const sample = createTrackSample();
    const COLS = 24; const ROWS = 14;
    let worst = 0; let at = ''; let stations = 0;
    for (let b = 0; b < spline.branchCount; b++) {
      const length = spline.length(b);
      const step = b === 0 ? 40 : 25;
      for (let s = 0; s < length; s += step) {
        spline.sampleAt(b, Math.max(0, s - 8), 0, sample);
        camera.position.set(sample.cx, sample.cy + 4.2, sample.cz);
        camera.lookAt(sample.cx + sample.tx * 36, sample.cy + 1 + sample.ty * 36, sample.cz + sample.tz * 36);
        camera.updateMatrixWorld(true);
        const water = sample.cy;
        let hits = 0;
        for (let i = 0; i < COLS; i++) {
          for (let j = 0; j < ROWS; j++) {
            ray.setFromCamera(ndc.set(((i + 0.5) / COLS) * 2 - 1, ((j + 0.5) / ROWS) * 2 - 1), camera);
            if (ray.intersectObjects(plain, false).some((h) => h.point.y > water - 0.3)) hits++;
          }
        }
        stations++;
        const share = hits / (COLS * ROWS);
        if (share > worst) { worst = share; at = `branch ${b} at ${s} m`; }
      }
    }
    expect(stations).toBeGreaterThan(150);
    expect(worst, `plain concrete on screen, worst at ${at}`).toBeLessThan(0.02);
  }, 120000);

  it('every start lamp is seen from the water in front of it: nothing of the drum housing covers its lens', () => {
    const group = (runtime as unknown as { group: THREE.Object3D }).group;
    group.updateMatrixWorld(true);
    const lamps = group.getObjectByName('gantry:startLamps') as THREE.InstancedMesh;
    expect(lamps, 'the five start lamps').toBeDefined();
    const ray = new THREE.Raycaster();
    const m = new THREE.Matrix4(); const centre = new THREE.Vector3(); const face = new THREE.Vector3();
    const across = new THREE.Vector3(); const from = new THREE.Vector3(); const to = new THREE.Vector3();
    const covered: string[] = [];
    for (let i = 0; i < 5; i++) {
      lamps.getMatrixAt(i, m);
      m.premultiply(lamps.matrixWorld);
      centre.setFromMatrixPosition(m);
      face.setFromMatrixColumn(m, 2).normalize();
      across.setFromMatrixColumn(m, 0).normalize();
      for (const [u, v] of [[0, 0], [-0.7, 0], [0.7, 0], [0, -0.7], [0, 0.45]] as const) {
        to.copy(centre).addScaledVector(across, u); to.y += v;
        from.copy(to).addScaledVector(face, 30); from.y -= 6;
        const dist = from.distanceTo(to);
        ray.set(from, to.clone().sub(from).normalize());
        ray.far = dist - 0.01;
        const hit = ray.intersectObject(group, true).find((h) => {
          const mat = (h.object as THREE.Mesh).material as THREE.Material | undefined;
          return h.object !== lamps && (h.object as THREE.Mesh).isMesh && !mat?.transparent;
        });
        if (hit) covered.push(`lamp ${i} at (${u}, ${v}): ${hit.object.name} ${(dist - hit.distance).toFixed(2)} m in front`);
      }
    }
    expect(covered).toEqual([]);
  });

  it('no terrain stands across a racing line, the hidden routes\' doorways included', () => {
    const walls: THREE.Mesh[] = [];
    runtime.group.updateMatrixWorld(true);
    runtime.group.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.name.startsWith('kit:terrain')) walls.push(o as THREE.Mesh); });
    expect(walls.length).toBeGreaterThan(0);
    const ray = new THREE.Raycaster();
    const a = new THREE.Vector3(); const b = new THREE.Vector3(); const d = new THREE.Vector3();
    const hits: string[] = [];
    for (let br = 0; br < spline.branchCount; br++) {
      for (let s = 0; s < spline.length(br) - 3; s += 3) {
        // three lines along the channel, a boat's height over the water
        for (const k of [-0.35, 0, 0.35]) {
          for (const [out, at] of [[a, s], [b, s + 3]] as const) {
            const p = spline.sampleAt(br, at, 0, createTrackSample());
            out.set(p.cx + p.rx * k * p.halfWidth, p.cy + 1.2, p.cz + p.rz * k * p.halfWidth);
          }
          d.subVectors(b, a);
          ray.far = d.length();
          ray.set(a, d.normalize());
          if (ray.intersectObjects(walls, false).length) hits.push(`b${br} s${s} k${k}`);
        }
      }
    }
    expect(hits).toEqual([]);
  }, 600000);

  it('the monorail model is complete: spans, columns, debris, sparks', () => {
    expect(report.segments).toBeGreaterThan(10);
    expect(report.columns).toBeGreaterThan(3);
    expect(report.debris).toBeGreaterThan(4);
    expect(report.sparkSeeds).toBeGreaterThan(40);
  });

  it('no module of the course uses Math.random (every random thing is seeded through ctx.rng)', () => {
    const files = import.meta.glob('../src/tracks/scenery/kowloon/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    for (const [name, src] of Object.entries(files)) {
      const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(/Math\.random/.test(code), name).toBe(false);
    }
  });
});

describe('kowloon: ramp decks', () => {
  it('nothing laid on any ramp stands more than 5 cm proud of the deck the boat runs on (rails, bars, coamings, rubble)', () => {
    const rt = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
    buildRamps(rt.ctx);
    const flushed = new THREE.Group();
    rt.kit.flush(flushed);
    rt.root.add(...flushed.children);
    const proud: string[] = [];
    let checked = 0;
    layout.ramps.forEach((def, i) => {
      const pose = createRampPose(def, spline);
      rt.root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || mesh.userData['nonSolid'] === true) return;
        const pos = mesh.geometry.getAttribute('position');
        let worst = 0;
        for (let v = 0; v < pos.count; v++) {
          const dx = pos.getX(v) - pose.x; const dz = pos.getZ(v) - pose.z;
          if (Math.abs(dx * pose.rx + dz * pose.rz) > def.width * 0.495 || Math.abs(dx * pose.fx + dz * pose.fz) > def.length * 0.49) continue;
          checked++;
          const over = pos.getY(v) - rampSurfaceHeight(pose, pos.getX(v), pos.getZ(v));
          if (over <= 3) worst = Math.max(worst, over);
        }
        if (worst > 0.0501) proud.push(`ramp ${i} (${def.kind}, s ${def.s}): ${mesh.name} stands ${worst.toFixed(3)} m proud`);
      });
    });
    expect(checked, 'vertices over the decks').toBeGreaterThan(1000);
    expect(proud).toEqual([]);
    for (const p of rt.dynamics) p.dispose();
    rt.kit.dispose();
    rt.fx.dispose();
  });
});

describe('kowloon: skyline and determinism', () => {
  it('the skyline keeps out of every channel: no tower within 60 m of the main loop, none standing in a channel footprint', () => {
    const ctx = { spline, layout, rng: (salt: string | number) => createRng(typeof salt === 'number' ? salt : salt.length * 7919 + 17) } as unknown as Parameters<typeof planSkyline>[0];
    const towers = planSkyline(ctx, 190);
    expect(towers.length).toBeGreaterThan(100);
    const clear = new Clear(spline);
    for (const t of towers) {
      expect(t.dist, `tower at ${t.x.toFixed(0)},${t.z.toFixed(0)}`).toBeGreaterThanOrEqual(60);
      expect(clear.blocked(t.x, t.base + 4, t.z, 4)).toBe(false);
      expect(t.top).toBeGreaterThan(t.base + 40);
    }
  });

  it('building twice gives the same scene: same meshes, same vertex data, same lights', () => {
    const signature = (): string => {
      const mats = createFlatMaterialLibrary();
      const rt = buildTrackRuntime({ layout, spline, materials: mats, quality: 'low', bus: new EventBus() });
      let h = 2166136261;
      const mix = (v: number): void => { h = Math.imul(h ^ (Math.round(v * 100) | 0), 16777619) >>> 0; };
      let meshes = 0;
      rt.group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        meshes++;
        for (let i = 0; i < o.name.length; i++) mix(o.name.charCodeAt(i));
        const pos = m.geometry.getAttribute('position');
        mix(pos.count);
        const step = Math.max(1, Math.floor(pos.count / 40));
        for (let i = 0; i < pos.count; i += step) { mix(pos.getX(i)); mix(pos.getY(i)); mix(pos.getZ(i)); }
      });
      const src = (rt as unknown as { lights: { sources: LightSource[] } }).lights.sources;
      for (const s of src) { mix(s.x); mix(s.y); mix(s.z); mix(s.intensity); }
      const sig = `${meshes}:${src.length}:${h}`;
      rt.dispose(); mats.dispose();
      return sig;
    };
    expect(signature()).toBe(signature());
  }, 600000);
});

describe('kowloon: module order and the secrets agent\'s terrain hooks', () => {
  it('the secrets modules come last in kowloonModules and the main modules before them', () => {
    expect(kowloonSecretModules.length).toBeGreaterThanOrEqual(0);
    const tail = kowloonModules.slice(kowloonModules.length - kowloonSecretModules.length);
    expect(tail).toEqual(kowloonSecretModules);
    const head = kowloonModules.slice(0, kowloonModules.length - kowloonSecretModules.length);
    expect(head.length).toBeGreaterThanOrEqual(10);
    for (const m of kowloonSecretModules) expect(head.includes(m)).toBe(false);
  });

  it('omitRow delegates to kowloonSecretOmit for every branch and distance', () => {
    for (const b of [0, 1, 2, 3, 4]) {
      for (let s = 0; s < KOWLOON_LAP; s += 137) {
        expect(kowloonTerrainStyle.omitRow!(b, s), `branch ${b} s ${s}`).toBe(kowloonSecretOmit(b, s));
      }
    }
  });

  it('the wall skips are cut over every doorway mouth the secrets agent exports (the real ./secrets/omit)', () => {
    expect(kowloonMouthSkips([])).toEqual([]);
    const mouths = kowloonSecretMouths();
    expect(mouths.length, 'level routes with a doorway in the main loop\'s wall').toBeGreaterThanOrEqual(1);
    const skips = kowloonTerrainStyle.skips(layout, spline);
    expect(skips).toHaveLength(mouths.length);
    for (const m of mouths) {
      expect(skips, `mouth ${m.key}`).toContainEqual({ branch: 0, s0: m.s0, s1: m.s1, side: m.side });
      expect(m.s1).toBeGreaterThan(m.s0);
      expect(m.s0).toBeGreaterThanOrEqual(0);
      expect(m.s1).toBeLessThanOrEqual(L);
    }
  });

  it('no marker of the course stands in a doorway mouth, and the markers on the other side of the main loop are kept', () => {
    const mouths = kowloonSecretMouths();
    // the planner as the module calls it (mainDoorways reads the same mouths): rebuild with the mouths as doorways
    const withMouths = planEdges({ spline, doorways: mouths.map((m) => ({ s0: m.s0, s1: m.s1, side: m.side })), layout, clear: new Clear(spline) });
    for (const m of mouths) {
      expect(withMouths.posts.filter((p) => p.side === m.side && p.s >= m.s0 - 2 && p.s <= m.s1 + 2), `posts in the ${m.key} mouth`).toHaveLength(0);
      expect(withMouths.studs.filter((p) => p.side === m.side && p.s >= m.s0 - 2 && p.s <= m.s1 + 2), `studs in the ${m.key} mouth`).toHaveLength(0);
    }
  });

  it('omitRow and the wall skips follow a replaced ./secrets/omit (mock of the secrets agent\'s exports)', async () => {
    vi.resetModules();
    vi.doMock('../src/tracks/scenery/kowloon/secrets/omit', () => ({
      kowloonSecretOmit: (branch: number, s: number): boolean => branch === 2 && s > 10 && s < 20,
      kowloonSecretMouths: () => [
        { key: 'atriumSkylight', s0: 782, s1: 842, side: 1 },
        { key: 'garageShutter', s0: 3395, s1: 3455, side: -1 },
      ],
    }));
    try {
      const style = (await import('../src/tracks/scenery/kowloon/terrainStyle')).kowloonTerrainStyle;
      expect(style.omitRow!(2, 15)).toBe(true);
      expect(style.omitRow!(2, 25)).toBe(false);
      expect(style.omitRow!(0, 15)).toBe(false);
      // wall skips over each doorway mouth on its own side of the main loop
      expect(style.skips(layout, spline)).toEqual([
        { branch: 0, s0: 782, s1: 842, side: 1 },
        { branch: 0, s0: 3395, s1: 3455, side: -1 },
      ]);
      // the edge planner treats the same ranges as doorways (no marker in a doorway)
      const kit = await import('../src/tracks/scenery/kowloon/kit');
      const doorways = kit.mainDoorways({ layout: { branches: [] } } as never);
      expect(doorways).toEqual(expect.arrayContaining([{ s0: 782, s1: 842, side: 1 }, { s0: 3395, s1: 3455, side: -1 }]));
    } finally {
      vi.doUnmock('../src/tracks/scenery/kowloon/secrets/omit');
      vi.resetModules();
    }
  });

  it('a module without the export leaves the skips empty (safe default)', async () => {
    vi.resetModules();
    vi.doMock('../src/tracks/scenery/kowloon/secrets/omit', () => ({ kowloonSecretOmit: (): boolean => false }));
    try {
      const style = (await import('../src/tracks/scenery/kowloon/terrainStyle')).kowloonTerrainStyle;
      expect(style.skips(layout, spline)).toEqual([]);
    } finally {
      vi.doUnmock('../src/tracks/scenery/kowloon/secrets/omit');
      vi.resetModules();
    }
  });
});
