/**
 * SOLARIS WORLD: the archipelago, the horizon and the life around the whole track (runs FIRST among the Solaris
 * modules, after the generic terrain pass).
 *
 * The generic far-field already scatters bare limestone mounds 500 m - 3 km out. This module ADDS to it:
 *  - dresses every generic island big enough (found by scanning `ctx.ground`) with a terraced village, chapel,
 *    windmills, cypress rows, a lighthouse on a few, a harbour mole with moored caiques on the larger ones;
 *  - adds its own islands where the sightlines need them (north for the start / finish runway, east and south for the
 *    aqueduct crest, west for the lagoon): strata-terraced limestone islets with scrub terraces, a monastery on a
 *    mesa crag, sea stacks with cave mouths and long backbone ridges that the fog turns into pale-blue layers;
 *  - animates it: sailboats and a ferry on far paths with wakes, wheeling gull flocks, turning windmill sails,
 *    fluttering pennants (fx.clothBatch) and a few sun-glint facets.
 * All static pieces share the generic far-field's terrain buckets and one library material per kind (a fixed kit
 * chunk, no shadow casting): 9 new draws for the archipelago (terrain rock + sand, plaster, terracotta, limestone, foliage,
 * canvasCyan, darkConcrete, one emissive; the limestone / mossRock terrain joins the far-field's buckets) plus 6 for
 * the animated families (sailboats, ferry, wakes, gulls, rotors, pennants).
 */
import { SOLARIS_STRUCTURES } from '../../layouts/solaris';
import type { BuildContext, DynamicPart, SceneryModule } from '../kit/types';
import { makePalette, newStats, planDressing } from './worldDress';
import type { DressEnv, DressStats, WindmillRecord } from './worldDress';
import { CourseField, Owner } from './worldKit';
import type { GullAnchor, LifeInfo } from './worldLife';
import { buildLife } from './worldLife';
import { genericTargets, planWorld, scanGenericIslands } from './worldPlan';
import type { DressTarget, GenericIsland } from './worldPlan';
import { townPaint } from './worldPaint';
import { FLOOR, emitIsland, islandHeight, sampleIsland } from './worldTerrain';
import type { IslandGrid, IslandSpec } from './worldTerrain';

export interface WorldReport {
  islands: Array<{ id: string; kind: IslandSpec['kind']; x: number; z: number; radius: number; height: number; triangles: number; houses: number }>;
  dropped: string[];
  generics: GenericIsland[];
  dressedGenerics: number;
  stats: DressStats;
  life: LifeInfo;
  /** Triangles emitted by the static part (terrain + dressing). */
  staticTriangles: number;
  windmills: readonly WindmillRecord[];
}

const reports = new WeakMap<BuildContext, WorldReport>();

/** Build report of the last `buildSolarisWorld(ctx)` (tests, tooling). */
export function solarisWorldReport(ctx: BuildContext): WorldReport | undefined {
  return reports.get(ctx);
}

function targetOf(s: IslandSpec): DressTarget {
  return {
    id: s.id, x: s.x, z: s.z, radius: s.radius * 0.92, peak: s.height, seed: s.seed, own: true, village: s.village,
    chapels: s.chapels, windmills: s.windmills, lighthouse: s.lighthouse, monastery: s.monastery, mole: s.mole,
    cypress: s.cypress, caves: s.caves, cormorants: s.kind === 'stack' ? 4 : 0, cove: s.village > 0,
  };
}

/** Gull anchors: the sea-arches, cliffs, harbour, docks, plunge cauldron and a few island villages. */
function gullAnchors(ctx: BuildContext, hubs: DressStats['hubs']): GullAnchor[] {
  const out: GullAnchor[] = [];
  const st = (id: string): (typeof SOLARIS_STRUCTURES)[number] | undefined => SOLARIS_STRUCTURES.find((s) => s.id === id);
  // flocks wheel over the crown of each arch (structure height + 14 m), outside the rock mass
  const arch = (id: string, radius: number, weight: number): void => {
    const s = st(id);
    if (s) out.push({ id, x: s.x, y: s.y + s.height + 14, z: s.z, radius, weight });
  };
  arch('giantArch', 70, 3);
  arch('seaArchA', 66, 3);
  arch('seaArchB', 62, 2);
  arch('colossusArch', 52, 2);
  const at = (id: string, s: number, u: number, h: number, radius: number, weight: number): void => {
    const f = ctx.frame(0, s, u, h);
    out.push({ id, x: f.x, y: f.y, z: f.z, radius, weight });
  };
  at('villaCliffs', 230, -110, 80, 60, 3);
  at('marinaDocks', 170, 70, 16, 38, 2);
  at('dryDocks', 2560, 0, 22, 52, 2);
  at('plungePool', 3860, 0, 24, 58, 3);
  at('plungeSteps', 3680, -6, 22, 44, 2);
  at('plungeCrest', 3563, 0, 16, 40, 1);
  at('coveSprint', 3990, 40, 18, 46, 2);
  // distant flocks over the nearer island villages
  let far = 0;
  for (const h of hubs) {
    if (h.id === 'monastery' || h.id === 'lighthouse') continue;
    if (Math.hypot(h.x - -170, h.z - -75) > 1900 || far >= 4) continue;
    out.push({ id: `isle:${h.id}`, x: h.x, y: h.y + 16, z: h.z, radius: 70, weight: 1.5 });
    far++;
  }
  return out;
}

/**
 * Far terrain is drawn flat in one colour per kind. The shared defaults put pale limestone, dark rock and near-black moss rock
 * side by side, which turned the distant hills into a checkerboard; these warm, close tones keep them in one family.
 */
const FAR_TONES = { limestone: '#ccb98f', rock: '#ad9a78', mossRock: '#80875a' } as const;

export const buildSolarisWorld: SceneryModule = (ctx) => {
  for (const [kind, tone] of Object.entries(FAR_TONES) as Array<[keyof typeof FAR_TONES, string]>) {
    ctx.kit.setTerrainMaterial(kind, ctx.kit.terrainMaterial(kind), tone);
  }
  const owner = new Owner();
  const paint = townPaint(ctx, true); // this module runs first, so it keeps the course's paint set and disposes it
  const sea = Number.isFinite(ctx.terrain.seaLevel) ? ctx.terrain.seaLevel : 0;
  const course = new CourseField(ctx.spline);
  const toward = { x: course.centerX, z: course.centerZ };
  const scan = scanGenericIslands(ctx, course);
  const generics = scan.islands;
  const plan = planWorld(course, generics);
  const windmills: WindmillRecord[] = [];
  const flags: DressEnv['flags'] = [];
  const stats = newStats();
  const env: DressEnv = {
    ctx, pal: makePalette(ctx), rng: ctx.rng('world:dress'), H: ctx.ground.heightAt.bind(ctx.ground), toward, windmills, flags,
    stats, sea, density: ctx.q.density,
  };

  // ── own islands ──
  const grids: IslandGrid[] = [];
  const islandReport: WorldReport['islands'] = [];
  let staticTriangles = 0;
  for (const spec of plan.islands) {
    const height = islandHeight(spec, toward.x, toward.z);
    const grid = sampleIsland(ctx, spec, height, sea);
    grids.push(grid);
    const H = (x: number, z: number): number => grid.ground.heightAt(x, z);
    const target = targetOf(spec);
    const dressing = planDressing(target, env, H);
    const tris = emitIsland(ctx, grid, (x, z) => dressing.village.grid.nearest(x, z, 15) < 15);
    staticTriangles += tris;
    islandReport.push({ id: spec.id, kind: spec.kind, x: spec.x, z: spec.z, radius: spec.radius, height: spec.height, triangles: tris, houses: 0 });
    const housesBefore = stats.houses;
    dressing.emit(H);
    islandReport[islandReport.length - 1]!.houses = stats.houses - housesBefore;
  }

  // ── generic far-field islands ──
  const targets = genericTargets(generics, plan.islands.filter((i) => i.kind === 'ridge'), Math.max(3, Math.round(8 * ctx.q.density ** 0.7)));
  let dressedGenerics = 0;
  for (const t of targets) {
    const H = (x: number, z: number): number => ctx.ground.heightAt(x, z);
    const dressing = planDressing(t, env, H);
    dressing.emit(H);
    dressedGenerics++;
  }

  // pennants / flags (ONE draw)
  if (flags.length) {
    const cloth = ctx.fx.clothBatch(flags);
    cloth.name = 'world:pennants';
    owner.obj(cloth, ctx.root);
  }

  // ── life ──
  // own islands join the land raster (boats and their wakes keep clear of everything in it)
  const land = scan.land;
  for (const g of grids) {
    const half = (g.cols - 1) * g.step;
    for (let z = g.z0; z <= g.z0 + half; z += land.step) {
      for (let x = g.x0; x <= g.x0 + half; x += land.step) if (g.ground.heightAt(x, z) > FLOOR + 1) land.mark(x, z);
    }
  }
  const onLand = (x: number, z: number, margin: number): boolean => land.near(x, z, margin);
  const life = buildLife({ ctx, course, onLand, windmills, anchors: gullAnchors(ctx, stats.hubs), sea });
  ctx.addDynamic({
    update: (dt, time, camera, world) => life.part.update(dt, time, camera, world),
    dispose: () => { life.part.dispose(); owner.dispose(); paint.dispose(); },
  } satisfies DynamicPart);

  reports.set(ctx, {
    islands: islandReport, dropped: plan.dropped, generics, dressedGenerics, stats, life: life.info, staticTriangles, windmills,
  });
};
