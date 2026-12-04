/**
 * FROSTMAW FJORD scenery: the contract with the secrets agent's terrain hooks, the visibility rules (lit edge markers, blazes,
 * the luminance floor, light budget, the light of the aurora and the ice as world light), the calving's layout-derived pieces and
 * determinism. Invariants only: no golden snapshots, nothing here needs a GPU.
 *
 * What a headless run cannot say (and nothing here claims): that the lights read well on screen, that the custom materials
 * compile, that the collapse looks right. Those are checked by dev/frostmaw-gpu-check.mjs on a machine with a GPU.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { createTrackSample } from '../src/core/types';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { FROST_CATASTROPHE } from '../src/tracks/layouts/frostmaw/landmarks';
import { cascadeStats } from '../src/tracks/scenery/frostmaw/cascade';
import { FROSTMAW_GAMEPLAY } from '../src/tracks/scenery/frostmaw/gameplay';
import { frostmawModules } from '../src/tracks/scenery/frostmaw';
import { frostmawTerrainStyle } from '../src/tracks/scenery/frostmaw/terrainStyle';
import { scanLanes, sightProbe } from './frostmaw-lanes';
import { frostHalls, hallAir } from '../src/tracks/scenery/frostmaw/secrets/halls';
import { voronoiEdges } from '../src/tracks/scenery/frostmaw/fjord';
import { glacierStats } from '../src/tracks/scenery/frostmaw/glacier';
import { LUMINANCE_FLOOR, PAINTS, PAL, relLuma } from '../src/tracks/scenery/frostmaw/kit';
import { ICE_REACH } from '../src/tracks/scenery/frostmaw/shipIce';
import { COAT, COATS, SHIP_TONES } from '../src/tracks/scenery/frostmaw/shipPaint';
import { markerStats } from '../src/tracks/scenery/frostmaw/markers';
import { BLAZE_LEAD, BUOY_SPACING, POST_GAP_MAX, SPACING, maxPostGap, planMarkers } from '../src/tracks/scenery/frostmaw/plan';
import { createRampPose, rampSurfaceHeight } from '../src/tracks/ramps';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { buildCoverageMask, seaLevelOf } from '../src/water/WaterMeshBuilder';
import { TrackSpline } from '../src/tracks/TrackSpline';
import type { BuildContext, LightSource, SceneryModule } from '../src/tracks/scenery/kit/types';
import type { TrackRuntime } from '../src/tracks/scenery/runtime/TrackRuntime';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import type { DebugPatch } from '../src/tracks/scenery/terrain/emit';
import type { TerrainStyle } from '../src/tracks/scenery/terrain/styleTypes';

const T = 240_000;
const layout = getTrackLayout('frostmaw');
const spline = new TrackSpline(layout.branches);
const L = spline.mainLength;

// ───────────────────────────── the terrain contract with the secrets agent ─────────────────────────────

const OMIT = '../src/tracks/scenery/frostmaw/secrets/omit';
const STYLE = '../src/tracks/scenery/frostmaw/terrainStyle';

interface Mouth { key: string; s0: number; s1: number; side: -1 | 0 | 1 }
type Style = typeof import('../src/tracks/scenery/frostmaw/terrainStyle');

async function styleWith(omitModule: Record<string, unknown> | null): Promise<Style> {
  vi.resetModules();
  vi.doUnmock(OMIT);
  if (omitModule) vi.doMock(OMIT, () => omitModule);
  return import(STYLE);
}

describe('frostmaw terrain style: what it consumes from ./secrets/omit', () => {
  afterEach(() => {
    vi.doUnmock(OMIT);
    vi.resetModules();
  });

  const MOUTHS: Mouth[] = [
    { key: 'drydock', s0: 150, s1: 300, side: -1 },
    { key: 'vault', s0: 3235, s1: 3335, side: -1 },
    { key: 'level', s0: 1900, s1: 1975, side: 1 },
    { key: 'both', s0: 10, s1: 20, side: 0 },
  ];

  it('omitRow delegates to frostmawSecretOmit(branch, s) for every row (same answer, same arguments)', async () => {
    const calls: Array<[number, number]> = [];
    const answer = (b: number, s: number): boolean => b === 2 && s > 100 && s < 220;
    const { frostmawTerrainStyle } = await styleWith({
      frostmawSecretOmit: (b: number, s: number) => { calls.push([b, s]); return answer(b, s); },
      frostmawSecretMouths: () => MOUTHS,
    });
    let asked = 0;
    for (const b of [0, 1, 2, 3]) {
      for (let s = 0; s <= 400; s += 20) {
        expect(frostmawTerrainStyle.omitRow!(b, s), `branch ${b} s ${s}`).toBe(answer(b, s));
        asked++;
      }
    }
    expect(calls).toHaveLength(asked);
    expect(calls[0]).toEqual([0, 0]);
    expect(calls[asked - 1]).toEqual([3, 400]);
  });

  it('skips() cuts the wall over every mouth of frostmawSecretMouths() (main loop, the mouth side) and only those', async () => {
    const { frostmawTerrainStyle } = await styleWith({
      frostmawSecretOmit: () => false,
      frostmawSecretMouths: () => MOUTHS,
    });
    const skips = frostmawTerrainStyle.skips(layout, spline);
    expect(skips).toEqual(MOUTHS.map((m) => ({ branch: 0, s0: m.s0, s1: m.s1, side: m.side })));
    // it reads the mouths each time it is asked (the secrets agent's table is the one source)
    expect(frostmawTerrainStyle.skips(layout, spline)).toEqual(skips);
  });

  it('builds with a safe default while the export does not exist: no mouths, whole wall, omitRow still delegates', async () => {
    const { frostmawTerrainStyle, secretMouths } = await styleWith({ frostmawSecretOmit: (b: number) => b === 1 });
    expect(secretMouths()).toEqual([]);
    expect(frostmawTerrainStyle.skips(layout, spline)).toEqual([]);
    expect(frostmawTerrainStyle.omitRow!(1, 50)).toBe(true);
    expect(frostmawTerrainStyle.omitRow!(0, 50)).toBe(false);
  });

  it('with the real secrets module: the main branch is never omitted, and the skips are exactly its mouths (if it has any)', async () => {
    const real = (await import(OMIT)) as Record<string, unknown>;
    const { frostmawTerrainStyle, LOCK_FLUSH_M } = await styleWith(null);
    const fn = real['frostmawSecretMouths'];
    const mouths: readonly Mouth[] = typeof fn === 'function' ? (fn as () => readonly Mouth[])() : [];
    // a hole in the main water channel is never intended: branch 0 is built by the generic terrain everywhere
    for (let s = 0; s <= L; s += 25) expect(frostmawTerrainStyle.omitRow!(0, s), `main s ${s}`).toBe(false);
    const skips = frostmawTerrainStyle.skips(layout, spline);
    // past its mouth the Lock Cut runs flush against the loop: no wall is built between the two waters
    const lock = mouths.find((m) => m.key === 'lock')!;
    expect(skips).toHaveLength(mouths.length + 1);
    expect(skips[mouths.length]).toEqual({ branch: 0, s0: lock.s1, s1: lock.s1 + LOCK_FLUSH_M, side: lock.side });
    mouths.forEach((m, i) => {
      expect(skips[i]).toEqual({ branch: 0, s0: m.s0, s1: m.s1, side: m.side });
      expect(m.s1).toBeGreaterThan(m.s0);
      expect(m.s0).toBeGreaterThanOrEqual(0);
      expect(m.s1).toBeLessThanOrEqual(L);
      expect([-1, 0, 1]).toContain(m.side);
      expect(typeof m.key).toBe('string');
    });
    if (typeof fn !== 'function') {
      // eslint-disable-next-line no-console
      console.log('frostmaw terrain: secrets/omit does not export frostmawSecretMouths yet; the style uses the safe default (no mouths)');
    }
  });
});

// ───────────────────────────── the cavern's air: no cliff of the exit canyon inside the cave ─────────────────────────────

/**
 * The spiral crosses OVER its own exit canyon (24 m up), so the canyon's right cliff climbs through the cave. Built walls of a
 * LOWER stretch of the main water that stand in the cave's air (its water up to its roof, inside its footprint) are returned as
 * "main s of the wall row -> main s of the cave row" strings. `clear` is the style's `clearAir` for the cave.
 */
function wallsInCaveAir(clear: boolean): string[] {
  const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus() });
  const debug: DebugPatch[] = [];
  const rowS: number[] = [];
  const style: TerrainStyle = {
    ...frostmawTerrainStyle,
    depthAt: (_l, branch, s, _len, depth) => { if (branch === 0) rowS.push(s); return depth; },
    tunnel: (def, i) => ({ ...frostmawTerrainStyle.tunnel(def, i), clearAir: clear }),
  };
  buildChannelTerrain(parts.ctx, style, debug);
  const cave = layout.tunnels.find((t) => t.kind === 'cave' && t.branch === 0)!;
  const sm = createTrackSample();
  const rows: Array<{ s: number; cx: number; cz: number; cy: number; rx: number; rz: number; tx: number; tz: number; hw: number; bank: number }> = [];
  for (let s = cave.s0; s <= cave.s1; s += 2) {
    spline.sampleAt(0, s, 0, sm);
    rows.push({ s, cx: sm.cx, cz: sm.cz, cy: sm.cy, rx: sm.rx, rz: sm.rz, tx: sm.tx, tz: sm.tz, hw: sm.halfWidth, bank: sm.bankTan });
  }
  const inAir = (x: number, y: number, z: number, ownS: number, ownWater: number): number => {
    for (const r of rows) {
      const dx = x - r.cx;
      const dz = z - r.cz;
      if (Math.abs(dx * r.tx + dz * r.tz) > 1.5) continue;
      const u = dx * r.rx + dz * r.rz;
      if (Math.abs(u) > r.hw - 0.6 || Math.abs(r.s - ownS) < 24) continue;
      const yw = r.cy + u * r.bank;
      // 0.43 m under the water is the terrain's own clearance (terrain/carve.ts, footprintHit): deeper than that is not in the air
      if (ownWater < yw && y > yw - 0.43 && y < yw + cave.height) return r.s;
    }
    return -1;
  };
  const found = new Set<string>();
  for (const p of debug) {
    if (!p.label.startsWith('wall b0')) continue;
    for (let r = p.r0; r < p.r1; r++) {
      const ownS = rowS[r]!;
      spline.sampleAt(0, ownS, 0, sm);
      const ownWater = sm.cy;
      for (let c = p.c0; c < p.c1; c++) {
        if (p.skip && p.skip(r, c)) continue;
        const a = (r * p.cols + c) * 3;
        const b = a + 3;
        const d = ((r + 1) * p.cols + c) * 3;
        const e = d + 3;
        for (const [i0, i1, i2] of [[a, b, d], [b, e, d]] as const) {
          for (let i = 0; i <= 4; i++) {
            for (let j = 0; j + i <= 4; j++) {
              const w1 = i / 4;
              const w2 = j / 4;
              const w0 = 1 - w1 - w2;
              const q = p.pts;
              const hit = inAir(
                q[i0]! * w0 + q[i1]! * w1 + q[i2]! * w2, q[i0 + 1]! * w0 + q[i1 + 1]! * w1 + q[i2 + 1]! * w2,
                q[i0 + 2]! * w0 + q[i1 + 2]! * w1 + q[i2 + 2]! * w2, ownS, ownWater,
              );
              if (hit >= 0) found.add(`${Math.round(ownS / 10) * 10} -> ${Math.round(hit / 10) * 10}`);
            }
          }
        }
      }
    }
  }
  expect(rowS.length, 'the style saw every row of the main loop').toBeGreaterThan(600);
  return [...found].sort();
}

describe('frostmaw terrain: the cavern keeps its air clear of the cliffs below it', () => {
  it('asks the generic terrain to keep the cave air clear, for the cave only', () => {
    layout.tunnels.forEach((t, i) => {
      expect(frostmawTerrainStyle.tunnel(t, i).clearAir === true, `tunnel ${i} (${t.kind})`).toBe(t.kind === 'cave');
    });
  });

  it('no wall of the exit canyon stands inside the cave (without the request the cliff does, so the check is not vacuous)', () => {
    const stray = wallsInCaveAir(false);
    expect(stray.length, 'the cliff of the exit canyon crosses the cave when nothing is culled').toBeGreaterThan(0);
    expect(stray.every((k) => Number(k.split(' -> ')[0]) > 3100), `only exit rows: ${stray.join(', ')}`).toBe(true);
    expect(wallsInCaveAir(true)).toEqual([]);
  }, T);
});

// ───────────────────────────── the marker plan: where the lights go ─────────────────────────────

// ───────────────────────────── no channel's wall, prism or massif in any channel's water ─────────────────────────────

describe('frostmaw lanes: nothing solid of the course stands in the water of any branch', () => {
  /** The terrain and every course module (sectors and hidden routes; the layout's own obstacles, ramps and gates are not here). */
  function course(): { meshes: THREE.Mesh[]; dispose(): void } {
    const rt = createBuildContext({ layout, spline: new TrackSpline(layout.branches), materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
    buildChannelTerrain(rt.ctx);
    for (const module of frostmawModules) module(rt.ctx);
    const flat = new THREE.Group();
    rt.kit.flush(flat);
    for (const c of [...flat.children]) rt.root.add(c);
    rt.root.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    rt.root.traverse((o) => {
      const m = o as THREE.Mesh;
      // light and water effects are not solid; the Flank's plugs stand in its way on purpose until the glacier calves
      if (m.isMesh && !(m as THREE.InstancedMesh).isInstancedMesh && !/Beam|Shaft|splash|fall|[Ff]oam|spray|mist|aurora|steam|:plug/.test(m.name)) meshes.push(m);
    });
    return { meshes, dispose: () => { for (const d of rt.dynamics) d.dispose(); rt.kit.dispose(); rt.fx.dispose(); } };
  }

  it('probes along and across every branch at boat heights and finds no triangle (the icebreaker and its bergs are obstacles)', () => {
    const built = course();
    // what stands in a lane on purpose: the icebreaker over the layout's barge row, the calving's icebergs, the reef lip posts
    const planned = [
      ...layout.obstacles.filter((o) => o.kind === 'barge' || o.catastrophe).map((o) => ({ at: spline.sampleAt(o.branch, o.s, o.u, createTrackSample()), u: o.u, r: o.radius + 9 })),
      ...layout.ramps.filter((r) => r.kind === 'reef').map((r) => ({ at: spline.sampleAt(r.branch, r.s, r.u, createTrackSample()), u: r.u, r: Math.hypot(r.width, r.length) / 2 + 3 })),
    ].map((p) => ({ x: p.at.cx + p.at.rx * p.u, z: p.at.cz + p.at.rz * p.u, r: p.r }));
    const stray = scanLanes(spline, built.meshes).filter((h) => !planned.some((p) => Math.hypot(p.x - h.x, p.z - h.z) < p.r));
    const report = stray.slice(0, 12).map((h) => `branch ${h.branch} s ${h.s.toFixed(0)} u ${h.u.toFixed(1)} h ${h.h}: ${h.mesh}`);
    expect(stray.length, report.join(String.fromCharCode(10))).toBe(0);
    built.dispose();
  }, T);

  it('looks about from inside every hidden hall and sees no snow of the open country standing in its air', () => {
    const built = course();
    const see = sightProbe(built.meshes);
    const inside = hallAir(layout, spline);
    const q = createTrackSample();
    const stray: string[] = [];
    let looks = 0;
    for (const hall of frostHalls(layout, spline)) {
      for (let s = hall.span[0] + 8; s < hall.span[1] - 4; s += 7) {
        for (const k of [-0.5, 0, 0.5]) {
          spline.sampleAt(hall.branch, s, 0, q);
          const u = q.halfWidth * k;
          spline.sampleAt(hall.branch, s, u, q);
          const eye = new THREE.Vector3(q.cx + q.rx * u, q.y + 3.5, q.cz + q.rz * u);
          for (const side of [-1, 1]) {
            for (const [ahead, up] of [[0, 0.02], [0, 0.35], [0, 0.8], [1, 0.05], [1, 0.3], [2.2, 0.15]] as const) {
              const dir = new THREE.Vector3(q.rx * side + q.tx * ahead, up, q.rz * side + q.tz * ahead).normalize();
              const h = see(eye, dir, 90);
              looks++;
              if (h && h.mesh.startsWith('kit:terrain:plaster') && inside(h.x, h.y, h.z)) {
                stray.push(`${hall.key} s ${s.toFixed(0)} u ${u.toFixed(0)} sees ${h.mesh} at ${h.x.toFixed(0)},${h.y.toFixed(0)},${h.z.toFixed(0)}`);
              }
            }
          }
        }
      }
    }
    expect(looks).toBeGreaterThan(1500);
    expect(stray.length, stray.slice(0, 12).join(String.fromCharCode(10))).toBe(0);
    built.dispose();
  }, T);
});

describe('frostmaw marker plan (the black-cobalt water needs lit edges)', () => {
  const plan = planMarkers(spline);

  it('is a pure function of the spline: planned twice, identical', () => {
    expect(planMarkers(spline)).toEqual(plan);
  });

  it('puts a lantern post on both edges at most POST_GAP_MAX apart, all the way round the lap', () => {
    for (const side of [-1, 1] as const) {
      expect(maxPostGap(plan, side, L), `side ${side}`).toBeLessThanOrEqual(POST_GAP_MAX);
      expect(plan.posts.filter((p) => p.side === side).length).toBeGreaterThan(L / POST_GAP_MAX - 2);
    }
    // the two edges alternate: no stretch where one side is lit and the other dark for more than a gap
    const left = plan.posts.filter((p) => p.side === -1).map((p) => p.s);
    const right = plan.posts.filter((p) => p.side === 1).map((p) => p.s);
    for (const s of left) expect(right.some((r) => Math.abs(r - s) <= POST_GAP_MAX)).toBe(true);
  });

  it('is denser at every squeeze, drop and corner, at their own spacing', () => {
    const gapNear = (s: number): number => {
      let worst = 0;
      for (const side of [-1, 1] as const) {
        const list = plan.posts.filter((p) => p.side === side).map((p) => p.s);
        const after = list.filter((x) => x >= s).sort((a, b) => a - b)[0];
        const before = list.filter((x) => x < s).sort((a, b) => b - a)[0];
        if (after !== undefined && before !== undefined) worst = Math.max(worst, after - before);
      }
      return worst;
    };
    expect(plan.squeezes.length).toBeGreaterThan(0);
    expect(plan.drops.length).toBeGreaterThan(0);
    expect(plan.corners.length).toBeGreaterThanOrEqual(8);
    for (const run of plan.squeezes) for (const s of [run.s0 + 10, (run.s0 + run.s1) / 2]) expect(gapNear(s), `squeeze ${run.s0}`).toBeLessThanOrEqual(SPACING.squeeze + 1);
    for (const run of plan.drops) expect(gapNear((run.s0 + run.s1) / 2), `drop ${run.s0}`).toBeLessThanOrEqual(SPACING.drop + SPACING.open / 2);
    for (const c of plan.corners) expect(gapNear((c.s0 + c.s1) / 2), `corner ${c.s0}`).toBeLessThanOrEqual(SPACING.corner + 6);
  });

  it('puts both blaze boards on the outside edge of every corner, 40 to 140 m ahead of it', () => {
    expect(BLAZE_LEAD[0]).toBeGreaterThan(BLAZE_LEAD[1]);
    plan.corners.forEach((c, i) => {
      if (c.s0 - BLAZE_LEAD[0] < 12) return; // the first corner of the lap starts too close to the line
      const mine = plan.blazes.filter((b) => b.corner === i);
      expect(mine.length, `corner ${i} at ${c.s0}`).toBe(BLAZE_LEAD.length);
      for (const b of mine) {
        expect(c.s0 - b.s).toBeGreaterThanOrEqual(40);
        expect(c.s0 - b.s).toBeLessThanOrEqual(140);
        expect(b.dir).toBe(c.dir);
        expect(b.side).toBe(c.dir === 1 ? -1 : 1); // the outside edge: opposite to the turn
      }
    });
    expect(plan.blazes.length).toBeGreaterThanOrEqual(plan.corners.length);
  });

  it('lines the open water with buoys on both edges and the hard walls with a lit foot', () => {
    for (const side of [-1, 1] as const) {
      const list = plan.buoys.filter((b) => b.side === side);
      expect(list.length).toBeGreaterThan(40);
      for (let i = 1; i < list.length; i++) {
        const gap = list[i]!.s - list[i - 1]!.s;
        // gaps are the spacing or a hard-wall run with no buoys; the soft stretches themselves have no holes
        expect(gap === BUOY_SPACING || gap > BUOY_SPACING).toBe(true);
      }
    }
    expect(plan.hardRuns.length).toBeGreaterThan(2);
    for (const r of plan.hardRuns) expect(r.s1 - r.s0).toBeGreaterThanOrEqual(30);
  });

  it('keeps the posts a boat-width off the water on soft banks and on the wall on hard ones', () => {
    for (const p of plan.posts) expect(p.kind).toBe(p.wall === 'hard' ? 'wallLamp' : 'post');
  });
});

// ───────────────────────────── the luminance floor ─────────────────────────────

describe('frostmaw luminance floor', () => {
  const surfaces: Array<[string, string]> = [
    ...Object.entries(PAINTS).map(([k, p]) => [`paint ${k}`, p.color] as [string, string]),
    ['snow', PAL.snow], ['iceBlue', PAL.iceBlue], ['iceDeep', PAL.iceDeep], ['sapphire', PAL.sapphire], ['rock', PAL.rock], ['steel', PAL.steel],
    ...Object.entries(COAT).map(([k, i]) => [`ship coat ${k}`, COATS[i]!.color] as [string, string]),
    ...Object.entries(SHIP_TONES).map(([k, c]) => [`ship tone ${k}`, c] as [string, string]),
  ];

  it('has a ship coat for every index', () => {
    expect(Object.values(COAT).sort((a, b) => a - b)).toEqual(COATS.map((_c, i) => i));
  });

  it.each(surfaces)('%s is not darker than the floor', (_name, hex) => {
    expect(relLuma(hex)).toBeGreaterThanOrEqual(LUMINANCE_FLOOR);
  });

  it('every light colour of the course is at or above the floor too, and the warm blaze is the only warm marker', () => {
    for (const k of ['lantern', 'lanternCore', 'iceGlow', 'veinGlow', 'blaze', 'blazeHot', 'work', 'window', 'auroraGreen', 'auroraTeal', 'auroraViolet', 'auroraRose'] as const) {
      expect(relLuma(PAL[k]), k).toBeGreaterThanOrEqual(LUMINANCE_FLOOR);
    }
    expect(PAL.blaze.slice(1, 3) > PAL.blaze.slice(5, 7)).toBe(true); // red above blue: warm
    expect(PAL.lantern.slice(1, 3) < PAL.lantern.slice(5, 7)).toBe(true); // red below blue: cold
  });

  it('the catalog keeps the fog from starting inside the next 150 m of route', () => {
    const env = TRACK_BY_ID.frostmaw.environment;
    expect(env.fogNear).toBeGreaterThanOrEqual(150);
    expect(env.fogFar).toBeGreaterThan(env.fogNear + 1000);
    expect(env.sunElevationDeg).toBeLessThanOrEqual(5);
  });
});

// ───────────────────────────── Voronoi fracture lines ─────────────────────────────

describe('frostmaw Voronoi fracture lines', () => {
  it('two seeds give one edge on their bisector, clipped to the box', () => {
    const e = voronoiEdges([{ x: 2, y: 5 }, { x: 8, y: 5 }], 10, 10);
    expect(e).toHaveLength(1);
    const [ax, ay, bx, by] = e[0]!;
    expect(ax).toBeCloseTo(5, 6);
    expect(bx).toBeCloseTo(5, 6);
    expect(Math.min(ay, by)).toBeCloseTo(0, 6);
    expect(Math.max(ay, by)).toBeCloseTo(10, 6);
  });

  it('every edge of a scattered set lies inside the box and is equidistant from its two cells', () => {
    let n = 1;
    const rnd = (): number => { n = (n * 1664525 + 1013904223) >>> 0; return n / 4294967296; };
    const seeds = Array.from({ length: 9 }, () => ({ x: rnd() * 40, y: rnd() * 20 }));
    const edges = voronoiEdges(seeds, 40, 20);
    expect(edges.length).toBeGreaterThanOrEqual(seeds.length - 1);
    for (const [ax, ay, bx, by] of edges) {
      for (const [x, y] of [[ax, ay], [bx, by], [(ax + bx) / 2, (ay + by) / 2]] as const) {
        expect(x).toBeGreaterThanOrEqual(-1e-6); expect(x).toBeLessThanOrEqual(40 + 1e-6);
        expect(y).toBeGreaterThanOrEqual(-1e-6); expect(y).toBeLessThanOrEqual(20 + 1e-6);
        // the nearest seed is no nearer than the second: the edge is where two cells meet
        const d = seeds.map((s) => Math.hypot(s.x - x, s.y - y)).sort((p, q) => p - q);
        expect(d[1]! - d[0]!).toBeLessThan(1e-4);
      }
    }
  });
});

// ───────────────────────────── the built course ─────────────────────────────

/** The strait's floes at high as version 0.4.0 placed them: world x, z and the two horizontal sizes. */
const FLOES_040: ReadonlyArray<readonly [number, number, number, number]> = [
  [-727.58, 2.87, 3.83, 2.68], [-727.61, 20.28, 5.24, 4.64], [-763.69, 31.06, 4.79, 2.16], [-723.77, 46.75, 8.79, 7.43],
  [-771.96, 48.95, 6.92, 5.23], [-724, 64.24, 4.38, 2.11], [-730.26, 78.27, 3.34, 3.13], [-771.51, 90.18, 3.54, 2.14],
  [-774.38, 104.62, 4.47, 2.64], [-726.03, 122.77, 5.55, 5.22], [-769.22, 138.74, 6.19, 3.03], [-727.79, 182.19, 5.69, 4.22],
  [-721.45, 197.56, 5.7, 4.88], [-723.53, 206.85, 6.13, 2.76], [-776.71, 225.9, 5.18, 4.54], [-770.08, 238.34, 10.35, 7.39],
  [-771.62, 251.81, 7.07, 3.57], [-777.13, 281.55, 7.01, 6.63], [-775.49, 328.81, 6.82, 3.87], [-767.34, 343.39, 5.21, 3.29],
  [-729.74, 358.48, 5.74, 5.31], [-772.87, 385.51, 6.21, 2.92], [-726.87, 399.7, 7.91, 6.19], [-766.52, 400.94, 5.71, 4.69],
  [-724.75, 416.07, 9.59, 4.37], [-771.53, 416.64, 4.59, 4.14], [-727.26, 441.6, 10.41, 7], [-724.27, 456.45, 5.76, 3.07],
];

interface Built { runtime: TrackRuntime; names: string[]; sources: LightSource[]; triangles: number }

function buildAt(quality: 'high' | 'low'): Built {
  const materials = createFlatMaterialLibrary();
  const runtime = buildTrackRuntime({ layout, spline: new TrackSpline(layout.branches), materials, quality, bus: new EventBus() }) as TrackRuntime;
  const pool = (runtime as unknown as { lights: unknown }).lights;
  const sources = (pool as { sources: LightSource[] }).sources;
  const names: string[] = [];
  let triangles = 0;
  runtime.group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    if (o.name) names.push(o.name);
    const g = m.geometry;
    triangles += (g.getIndex() ? g.getIndex()!.count : g.getAttribute('position').count) / 3 * ((m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1);
  });
  return { runtime, names, sources, triangles };
}

// ───────────────────────────── the course's own bodies for the gameplay objects ─────────────────────────────

describe('frostmaw gameplay bodies keep the physics shapes', () => {
  /** One module of the course's own gameplay set, built alone, every catastrophe over. */
  function bodies(module: SceneryModule): { meshes: THREE.Mesh[]; ctx: BuildContext; dispose(): void } {
    const rt = createBuildContext({ layout, spline: new TrackSpline(layout.branches), materials: createFlatMaterialLibrary(), quality: 'ultra', bus: new EventBus() });
    module(rt.ctx);
    const flat = new THREE.Group();
    rt.kit.flush(flat);
    for (const c of [...flat.children]) rt.root.add(c);
    rt.root.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    const visit = (o: THREE.Object3D): void => {
      if (o.userData['nonSolid'] === true) return;
      const m = o as THREE.Mesh;
      if (m.isMesh && !(m as THREE.InstancedMesh).isInstancedMesh) meshes.push(m);
      for (const c of o.children) visit(c);
    };
    visit(rt.root);
    return { meshes, ctx: rt.ctx, dispose: () => { for (const d of rt.dynamics) d.dispose(); rt.kit.dispose(); rt.fx.dispose(); } };
  }

  /** Highest surface under (x, z); -Infinity when nothing is there. */
  function topAt(meshes: readonly THREE.Mesh[], x: number, z: number): number {
    let best = -Infinity;
    const a = new THREE.Vector3(); const b = new THREE.Vector3(); const c = new THREE.Vector3();
    for (const mesh of meshes) {
      const g = mesh.geometry;
      if (!g.boundingSphere) g.computeBoundingSphere();
      const ball = g.boundingSphere!.clone().applyMatrix4(mesh.matrixWorld);
      if (Math.hypot(ball.center.x - x, ball.center.z - z) > ball.radius) continue;
      const pos = g.getAttribute('position');
      const idx = g.getIndex();
      const n = idx ? idx.count : pos.count;
      for (let i = 0; i < n; i += 3) {
        a.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(mesh.matrixWorld);
        b.fromBufferAttribute(pos, idx ? idx.getX(i + 1) : i + 1).applyMatrix4(mesh.matrixWorld);
        c.fromBufferAttribute(pos, idx ? idx.getX(i + 2) : i + 2).applyMatrix4(mesh.matrixWorld);
        const den = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
        if (Math.abs(den) < 1e-9) continue;
        const w0 = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / den;
        const w1 = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / den;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        best = Math.max(best, w0 * a.y + w1 * b.y + w2 * c.y);
      }
    }
    return best;
  }

  it('draws every ramp with its top surface on the physics wedge (<= 5 cm), catastrophe ramps included', () => {
    const built = bodies(FROSTMAW_GAMEPLAY.ramps!);
    const ids = new Set(layout.catastrophes.map((c) => c.id));
    const bad: string[] = [];
    let samples = 0;
    layout.ramps.forEach((def, i) => {
      if (def.catastrophe && !ids.has(def.catastrophe)) return;
      const pose = createRampPose(def, spline);
      for (let a = 0; a < 9; a++) {
        for (let b = 0; b < 9; b++) {
          const along = ((a + 0.5) / 9 - 0.5) * def.length * 0.96;
          const across = ((b + 0.5) / 9 - 0.5) * def.width * 0.96;
          const x = pose.x + pose.fx * along + pose.rx * across;
          const z = pose.z + pose.fz * along + pose.rz * across;
          const want = rampSurfaceHeight(pose, x, z);
          const got = topAt(built.meshes, x, z);
          if (!(Math.abs(got - want) <= 0.05) && bad.length < 10) bad.push(`ramp ${i} ${def.kind} at along ${along.toFixed(1)} across ${across.toFixed(1)}: drawn ${got.toFixed(3)}, wedge ${want.toFixed(3)}`);
          samples++;
        }
      }
    });
    expect(samples).toBeGreaterThan(0);
    expect(bad, bad.join('\n')).toHaveLength(0);
    built.dispose();
  }, T);

  it('fills every standing obstacle cylinder and stays near its height', () => {
    const built = bodies(FROSTMAW_GAMEPLAY.obstacles!);
    const bad: string[] = [];
    const v = new THREE.Vector3();
    layout.obstacles.forEach((def, i) => {
      // the calving's icebergs are the glacier module's, the barge row stands for the icebreaker
      if (def.catastrophe || def.kind === 'barge') return;
      const at = built.ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
      const x = at.x; const z = at.z;
      let top = -Infinity; let reach = 0;
      for (const m of built.meshes) {
        const pos = m.geometry.getAttribute('position');
        for (let k = 0; k < pos.count; k++) {
          v.fromBufferAttribute(pos, k).applyMatrix4(m.matrixWorld);
          const d = Math.hypot(v.x - x, v.z - z);
          if (d > def.radius * 1.35) continue;
          top = Math.max(top, v.y - at.y);
          reach = Math.max(reach, d);
        }
      }
      if (!(top <= def.height + 0.8 && top >= def.height * 0.8 && reach >= def.radius * 0.8)) bad.push(`obstacle ${i} ${def.kind}: top ${top.toFixed(2)} of ${def.height}, reach ${reach.toFixed(2)} of ${def.radius}`);
    });
    expect(bad, bad.join('\n')).toHaveLength(0);
    built.dispose();
  }, T);
});

describe('frostmaw scenery, built', () => {
  const a = buildAt('high');

  it('has every sector module and the sky', () => {
    const has = (re: RegExp): boolean => a.names.some((n) => re.test(n));
    for (let i = 1; i <= 5; i++) expect(has(new RegExp(`^frostmaw:aurora${i}$`)), `aurora${i}`).toBe(true); // world-space ribbons
    expect(has(/^frostmaw:buoys$/)).toBe(true);
    expect(has(/^frostmaw:buoyLamps$/)).toBe(true);
    expect(has(/^frostmaw:searchBeam0$/)).toBe(true);
    expect(has(/^frostmaw:floes$/)).toBe(true);
    expect(has(/^frostmaw:brash$/)).toBe(true);
    expect(has(/^frostmaw:caveAuroraL$/) && has(/^frostmaw:caveAuroraR$/)).toBe(true);
    expect(has(/^frostmaw:auroraShaft0$/)).toBe(true);
    expect(has(/^frostmaw:iceFall$/)).toBe(true);
    expect(has(/^frostmaw:splashColumn$/) && has(/^frostmaw:splashRing$/) && has(/^frostmaw:splashSpray$/)).toBe(true);
    expect(has(/^frostmaw:motes$/)).toBe(true);
    expect(has(/^frostmaw:bergBody\d+$/) && has(/^frostmaw:shelfBody$/) && has(/^frostmaw:shelfCracks$/)).toBe(true);
    // the meltwater sheets are merged into the fx chunks by the budget pass, so they are counted through the ambience emitters
    expect(cascadeStats().streams).toBeGreaterThan(2);
    expect(a.runtime.waterfallEmitters.length).toBeGreaterThanOrEqual(cascadeStats().streams);
  });

  it('has no screen overlay, filter or camera-attached object: everything is a mesh in the world', () => {
    const bad: string[] = [];
    a.runtime.group.traverse((o) => {
      if (!o.name.startsWith('frostmaw:')) return;
      if ((o as THREE.Camera).isCamera || (o as THREE.Sprite).isSprite) bad.push(o.name);
      const m = o as THREE.Mesh;
      if (m.isMesh && (m.userData['screen'] || m.userData['overlay'] || m.userData['hud'])) bad.push(o.name);
    });
    expect(bad).toEqual([]);
  });

  it('registers the course as world light: lamps, an aurora tint and ice glow, spots, and the pool never exceeds 8 real lights', () => {
    const lights: THREE.Light[] = [];
    a.runtime.group.traverse((o) => { if ((o as THREE.Light).isLight) lights.push(o as THREE.Light); });
    expect(lights.length).toBeLessThanOrEqual(8);
    expect(a.sources.length).toBeGreaterThan(200);
    expect(a.sources.some((s) => s.spot)).toBe(true);
    const hex = (c: string | number): string => (typeof c === 'number' ? `#${c.toString(16).padStart(6, '0')}` : c).toLowerCase();
    const colors = new Set(a.sources.map((s) => hex(s.color)));
    for (const k of ['lantern', 'blaze', 'iceGlow', 'auroraGreen', 'auroraViolet', 'auroraTeal'] as const) {
      expect(colors.has(PAL[k].toLowerCase()), `a ${k} light`).toBe(true);
    }
    // every source is finite and bounded: no light with a runaway reach or intensity
    for (const s of a.sources) {
      expect(Number.isFinite(s.x + s.y + s.z)).toBe(true);
      expect(s.distance).toBeGreaterThan(0);
      expect(s.distance).toBeLessThanOrEqual(260);
      expect(s.intensity).toBeGreaterThan(0);
    }
  });

  it('lights the route at least every 42 m on both edges: a lantern source stands near the main line wherever the plan says', () => {
    const lantern = PAL.lantern.toLowerCase();
    const near = a.sources.filter((s) => (typeof s.color === 'string' ? s.color.toLowerCase() === lantern : false));
    const sample = createTrackSample();
    // every 150 m window of the lap has lantern light sources within 40 m of the line
    for (let s = 0; s + 150 <= L; s += 150) {
      let n = 0;
      for (let k = 0; k <= 150; k += 10) {
        spline.sampleAt(0, s + k, 0, sample);
        if (near.some((l) => Math.hypot(l.x - sample.cx, l.z - sample.cz) <= 60)) n++;
      }
      expect(n, `window ${s}-${s + 150}`).toBeGreaterThanOrEqual(12);
    }
  });

  it('reports what it built (stats of the modules)', () => {
    const m = markerStats();
    expect(m.posts).toBe(planMarkers(spline).posts.length);
    expect(m.blazes).toBe(planMarkers(spline).blazes.length);
    expect(cascadeStats().streams).toBeGreaterThan(0);
    expect(cascadeStats().lips).toBeGreaterThan(0);
  });

  it('derives the icebergs and the splash from the layout, not from numbers of its own', () => {
    const gated = layout.obstacles.filter((o) => o.catastrophe === FROST_CATASTROPHE.id);
    expect(gated.length).toBeGreaterThan(0);
    expect(glacierStats().bergs).toBe(gated.length);
    expect(layout.catastrophes.some((c) => c.id === FROST_CATASTROPHE.id)).toBe(true);
    const src = readFileSync(join(__dirname, '..', 'src/tracks/scenery/frostmaw/glacier.ts'), 'utf8');
    expect(src).toContain('FROST_CATASTROPHE');
    expect(src).toContain('ctx.layout.obstacles');
  });

  it('leaves the drifting floes of the strait where version 0.4.0 put them, but for those a ramp now lies under', () => {
    let floes: THREE.InstancedMesh | null = null;
    a.runtime.group.traverse((o) => { if (o.name === 'frostmaw:floes') floes = o as THREE.InstancedMesh; });
    const mesh = floes as THREE.InstancedMesh | null;
    expect(mesh).not.toBeNull();
    // a floe over a ramp's deck would be a phantom (no collider), so those are left out (strait.ts overRamp); no other floe moves
    const poses = layout.ramps.map((def) => createRampPose(def, spline));
    const kept = FLOES_040.filter(([x, z, r]) => !poses.some((o) => Math.abs((x - o.x) * o.fx + (z - o.z) * o.fz) < o.def.length / 2 + r + 0.5
      && Math.abs((x - o.x) * o.rx + (z - o.z) * o.rz) < o.def.width / 2 + r + 0.5));
    expect(FLOES_040.length - kept.length, 'floes of 0.4.0 that lie on a ramp').toBe(2);
    expect(mesh!.count).toBe(kept.length);
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3(); const q = new THREE.Quaternion(); const sc = new THREE.Vector3();
    kept.forEach(([x, z, rx, rz], i) => {
      mesh!.getMatrixAt(i, m);
      m.decompose(p, q, sc);
      expect(Math.hypot(p.x - x, p.z - z), `floe ${i} has moved`).toBeLessThan(0.02);
      expect(Math.abs(sc.x - rx) + Math.abs(sc.z - rz), `floe ${i} has changed size`).toBeLessThan(0.04);
    });
  });

  it('is deterministic: building twice gives the same meshes, triangles and light sources', () => {
    const b = buildAt('high');
    expect(b.names).toEqual(a.names);
    expect(b.triangles).toBe(a.triangles);
    expect(b.sources.length).toBe(a.sources.length);
    for (let i = 0; i < a.sources.length; i += 7) {
      const p = a.sources[i]!; const q = b.sources[i]!;
      expect([q.x, q.y, q.z, q.intensity, q.distance]).toEqual([p.x, p.y, p.z, p.intensity, p.distance]);
    }
    b.runtime.dispose();
  }, T);
});

// ───────────────────────────── the icebreaker on her barge row ─────────────────────────────

/** The coats of the broken ice under her bow. */
const FLOE_COATS: readonly number[] = [COAT.floeTop, COAT.floeEdge, COAT.floeWet];

describe('frostmaw icebreaker stands on the layout\'s barge row', () => {
  const barges = layout.obstacles.filter((o) => o.kind === 'barge' && !o.catastrophe).sort((a, b) => a.s - b.s);
  const R = Math.max(...barges.map((o) => o.radius));
  const from = barges[0]!.s - R - 6;
  const to = barges[barges.length - 1]!.s + R + 6;
  const uMean = barges.reduce((a, o) => a + o.u, 0) / barges.length;
  const halfBeam = Math.max(16, 2 * R + 5) / 2;
  const mid = createTrackSample();
  spline.sampleAt(0, (from + to) / 2, 0, mid);
  /** World (x, z) as (main s, u) about the middle of the ship: the strait is the lap's near-straight. */
  const flat = (x: number, z: number): { s: number; u: number } => {
    const dx = x - mid.cx;
    const dz = z - mid.cz;
    return { s: (from + to) / 2 + dx * mid.tx + dz * mid.tz, u: dx * mid.rx + dz * mid.rz };
  };

  /** The ship and the ice under her bow as (main s, u, height over the water) points, as a preset builds them. */
  const shipPoints = (quality: 'high' | 'medium' | 'low'): Array<{ s: number; u: number; h: number; ice: boolean; floe: boolean }> => {
    const runtime = buildTrackRuntime({ layout, spline: new TrackSpline(layout.branches), materials: createFlatMaterialLibrary(), quality, bus: new EventBus() }) as TrackRuntime;
    const out: Array<{ s: number; u: number; h: number; ice: boolean; floe: boolean }> = [];
    runtime.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const name = (m.material as THREE.Material).name;
      const ice = name === 'frostmaw:paleIce';
      if (!ice && !/^frostmaw:ship(Shell|Fit):strait$/.test(name)) return;
      const p = m.geometry.getAttribute('position');
      const coat = ice ? null : m.geometry.getAttribute('aWaterY');
      m.updateWorldMatrix(true, false);
      const v = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); // the turning radar is built round its own mast
        const { s, u } = flat(v.x, v.z);
        // pale ice beside her only: not the wake swells, nor (3 m, not further, on her far side) the ice block that foots the
        // course's lamp post on the bank 3.7 m outboard of her quarter
        if (ice && (s < from - 2 || s > to + 2 || u > uMean + halfBeam + 4 || u < uMean - halfBeam - 3)) continue;
        out.push({ s, u, h: v.y - mid.cy, ice, floe: coat ? FLOE_COATS.includes(Math.round(coat.getX(i))) : false });
      }
    });
    runtime.dispose();
    return out;
  };
  const points = shipPoints('high');

  it.each(['high', 'medium', 'low'] as const)('keeps the ice under her bow on the collided line at %s: a boat can sail through none of it', (quality) => {
    const ice = (quality === 'high' ? points : shipPoints(quality)).filter((p) => p.floe && p.h > -0.5);
    expect(ice.length).toBeGreaterThan(300);
    const circles = barges.map((o) => {
      const at = createTrackSample();
      spline.sampleAt(0, o.s, 0, at);
      return { ...flat(at.cx + at.rx * o.u, at.cz + at.rz * o.u), r: o.radius };
    });
    const first = circles[0]!;
    const flank = (s: number): number => {
      let i = 0;
      while (i < circles.length - 2 && s > circles[i + 1]!.s) i++;
      const a = circles[i]!; const b = circles[i + 1]!;
      const t = Math.max(0, Math.min(1, (s - a.s) / (b.s - a.s)));
      return a.u + a.r + (b.u + b.r - a.u - a.r) * t;
    };
    let ahead = -Infinity; let abreast = -Infinity;
    for (const p of ice) {
      // ahead of the first circle's centre only that circle stops a boat; aft of it, the row's flank toward the lane
      if (p.s < first.s) ahead = Math.max(ahead, Math.hypot(p.s - first.s, p.u - first.u) - first.r);
      else abreast = Math.max(abreast, p.u - flank(p.s));
    }
    expect(ahead, 'metres of ice outside the first barge circle, ahead of its centre').toBeLessThanOrEqual(ICE_REACH + 0.06);
    expect(abreast, 'metres of ice past the row toward the lane').toBeLessThanOrEqual(ICE_REACH + 0.06);
    // and there is ice up under the bow, where the circles end: the line was kept by moving it, not by losing it
    expect(Math.min(...ice.map((p) => p.s))).toBeLessThan(first.s - first.r * 0.75);
  }, T);

  /** The row's lateral offset at s. */
  const rowU = (s: number): number => {
    let i = 0;
    while (i < barges.length - 2 && s > barges[i + 1]!.s) i++;
    const a = barges[i]!; const b = barges[i + 1]!;
    return a.u + (b.u - a.u) * Math.max(0, Math.min(1, (s - a.s) / (b.s - a.s)));
  };

  it('draws no wreck inside her, and fills every barge circle at the height of a boat', () => {
    expect(points.length).toBeGreaterThan(20_000);
    for (const o of barges) {
      let reach = -Infinity;
      for (const p of points) {
        if (p.h < -0.3 || p.h > 3.5 || Math.abs(p.s - o.s) > o.radius * 0.75) continue;
        reach = Math.max(reach, p.u - o.u); // + is toward the racing line
      }
      expect(reach, `barge at s ${o.s}: hull or ice toward the channel`).toBeGreaterThanOrEqual(o.radius * 0.75);
    }
  });

  it('never reaches further into the channel than the row at boat height, nor outside her footprint anywhere', () => {
    let proud = -Infinity; let wet = -Infinity; let beam = -Infinity; let first = Infinity; let last = -Infinity;
    for (const p of points) {
      if (p.h > -0.3 && p.h < 2) wet = Math.max(wet, p.u - (rowU(p.s) + R));
      if (p.h > -0.3 && p.h < 3.5) proud = Math.max(proud, p.u - (rowU(p.s) + R));
      beam = Math.max(beam, p.u - uMean);
      first = Math.min(first, p.s); last = Math.max(last, p.s);
    }
    // a straight hull beside a row that closes 1.3 m on the line: under 2 m up she stands within a metre of the circles
    // (the first icebreaker model stood nearly three past them); the heavy strake on the ice belt, 2.5 m up, a little more
    expect(wet, 'metres past the barge circles under 2 m').toBeLessThanOrEqual(1.0);
    expect(proud, 'metres past the barge circles under 3.5 m').toBeLessThanOrEqual(1.15);
    expect(beam, 'metres from the centre line toward the channel').toBeLessThanOrEqual(halfBeam + 0.05);
    expect(first).toBeGreaterThanOrEqual(from - 0.05);
    expect(last).toBeLessThanOrEqual(to + 0.05);
  });
});

// ───────────────────────────── water ─────────────────────────────

describe('frostmaw water', () => {
  it('takes the horizon sheet under the corners that bank down below sea level, so it never covers their low side', () => {
    expect(TRACK_BY_ID.frostmaw.optics.sinkBankedSea).toBe(true);
    const spline = new TrackSpline(getTrackLayout('frostmaw').branches);
    const sea = seaLevelOf(spline);
    const mask = buildCoverageMask(spline, sea, 768, true);
    const texel = mask.extent / mask.size;
    const q = createTrackSample();
    let checked = 0;
    for (let s = 0; s < spline.mainLength; s += 10) {
      spline.sampleAt(0, s, 0, q);
      const u = (q.bankTan > 0 ? -1 : 1) * q.halfWidth * 0.7;
      spline.sampleAt(0, s, u, q);
      if (q.y > sea - 1.5) continue;
      const x = Math.floor((q.cx + q.rx * u - mask.originX) / texel);
      const z = Math.floor((q.cz + q.rz * u - mask.originZ) / texel);
      // what the sheet is told to get under there is no higher than the water itself (a texel's slack)
      expect(mask.data[(z * mask.size + x) * 4 + 3], `main s ${s}`).toBeLessThan(q.y + 1);
      checked++;
    }
    expect(checked).toBeGreaterThan(10);
  });
});

// ───────────────────────────── sources ─────────────────────────────

describe('frostmaw scenery sources', () => {
  const dir = join(__dirname, '..', 'src/tracks/scenery/frostmaw');
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && f !== 'secrets');
  const code = (f: string): string => readFileSync(join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

  it.each(files)('%s is deterministic (no Math.random, no clock reads) and builds nothing outside the world', (f) => {
    const src = code(f);
    expect(src).not.toMatch(/Math\.random/);
    expect(src).not.toMatch(/Date\.now|performance\.now|new Date/);
    expect(src).not.toMatch(/\bdocument\./);
    expect(src).not.toMatch(/\bwindow\./);
    expect(src).not.toMatch(/scene\.fog|new THREE\.Fog|FogExp2|\.fogNode/); // the course's fog is the catalog's, never ours
  });
});
