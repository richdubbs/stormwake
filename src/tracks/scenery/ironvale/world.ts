/**
 * IRONVALE WORLD (runs first): storm-lashed industrial atmosphere. Amber sodium floodlight towers, crimson alarm
 * beacons, cyan turbine diagnostic strips, rim industry (pylons, masts, stacks, powerhouse, switchyard, roads, traffic,
 * the valve houses, davit cranes, tanks and gantries along the gorge lip)
 * and the lightning response of the lit windows and aircraft lamps. Shared toolbox: worldKit.ts.
 *
 * Draw calls: all static geometry goes into ONE kit chunk (7 materials: steel, concrete, dark concrete, crimson / amber /
 * cold emissive, lit windows), and every other element is a single mesh: lamp lenses (instanced), glare halos (one field,
 * vehicles included), flood beams (merged), beacon fans (instanced), cyan strips (merged), steam (merged), gondolas.
 * Budget: ~54k triangles at ultra, ~30k at medium (tests/tracks-ironvale-world.test.ts).
 */
import * as THREE from 'three/webgpu';
import type { BuildContext, SceneryModule } from '../kit/types';
import { buildBeacons, type BeaconStats } from './worldBeacons';
import {
  BeamBatch, CYAN, Course, HaloField, LensField, Own, StripSink, makeWorldMaterials, type Accum,
} from './worldKit';
import { buildPylonsAndMasts, type PylonStats } from './worldPylons';
import { buildRimWorks, type RimStats } from './worldRim';
import { buildRoads, type RoadStats } from './worldRoads';
import { buildSites, type SiteStats } from './worldSites';
import { STRIP_GAIN, buildCyanStrips, buildWallFloods, type StripStats, type WallFloodStats } from './worldStrips';
import { buildFloodlightTowers, type TowerStats } from './worldTowers';

export interface WorldStats {
  towers: TowerStats;
  beacons: BeaconStats;
  strips: StripStats;
  floods: WallFloodStats;
  pylons: PylonStats;
  sites: SiteStats;
  roads: RoadStats;
  rim: RimStats;
  lenses: number;
  halos: number;
  beamTriangles: number;
  /** Current lightning flash seen by the module's materials (0..1). */
  flash(): number;
}

/** The module, returning its build statistics (used by the tests). */
export function buildIronvaleWorldDetailed(ctx: BuildContext): WorldStats {
  const own = new Own();
  const mats = makeWorldMaterials(ctx);
  const course = new Course(ctx.spline);
  // ONE glare field: static lamps never rewrite their entries; vehicle and gondola glares rewrite theirs each frame
  const halos = new HaloField(720, mats.halo, true, 'ironvale:halos');
  const acc: Accum = {
    lenses: new LensField(), halos, flood: new BeamBatch(), strips: new StripSink(), taken: [],
  };

  const towers = buildFloodlightTowers(ctx, course, acc);
  const beacons = buildBeacons(ctx, course, acc, mats, own);
  const strips = buildCyanStrips(ctx, course, acc.strips);
  const floods = buildWallFloods(ctx, course, acc);
  const pylons = buildPylonsAndMasts(ctx, course, acc, own, halos);
  const sites = buildSites(ctx, course, acc, mats, own);
  const roads = buildRoads(ctx, course, acc, halos);
  // last: it fits itself in round the pylons, beacons, sites and roads
  const rim = buildRimWorks(ctx, course, acc, mats, roads.stats.samples);

  acc.lenses.build(mats.lens, own, ctx.root);
  acc.strips.build(own, ctx.root, ctx.fx.pulseStrip(CYAN, 0.42, STRIP_GAIN), 'ironvale:cyanStrips');
  own.geo(halos.geometry);
  own.add(halos.mesh, ctx.root);
  halos.flagAll();
  if (acc.flood.count > 0) {
    const beam = new THREE.Mesh(own.geo(acc.flood.build()), mats.floodBeam);
    beam.name = 'ironvale:floodBeams';
    beam.renderOrder = 4;
    beam.castShadow = false;
    beam.receiveShadow = false;
    own.add(beam, ctx.root);
  }

  let flash = 0;
  own.unsubs.push(ctx.bus.on('lightning', (e) => { flash = Math.max(flash, e.value); }));

  ctx.addDynamic({
    update(dt, time) {
      beacons.update(time);
      pylons.update(time);
      roads.update(dt);
      flash = Math.max(0, flash - dt * 4);
      mats.lightning.value = flash;
    },
    dispose() {
      own.dispose();
      mats.dispose();
    },
  });

  return {
    towers, beacons: beacons.stats, strips, floods, pylons: pylons.stats, sites, roads: roads.stats, rim,
    lenses: acc.lenses.count, halos: acc.halos.count, beamTriangles: acc.flood.triangles, flash: () => mats.lightning.value,
  };
}

export const buildIronvaleWorld: SceneryModule = (ctx) => { buildIronvaleWorldDetailed(ctx); };
